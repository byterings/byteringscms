import { HttpStatus, Injectable } from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import {
  type CreateRecordRequest,
  type FieldType,
  pageMeta,
  type RecordGetQuery,
  type RecordItem,
  type RecordListQuery,
  type RecordRevision,
  type RecordWorkflow,
  roleAtLeast,
  type UpdateRecordRequest,
} from '@byterings-dev/contracts';
import { Prisma, type Field } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { actorId, type TenantContext } from '../common/request-context';
import { TenantDb, type Tx } from '../database/tenant-db.service';
import { type EntityWithFields } from '../metadata/metadata.mapper';
import { MetadataService } from '../metadata/metadata.service';
import { buildRecordQuery } from './record-query';
import {
  canRead,
  mergeData,
  type RecordData,
  serializeData,
  uniqueValueKey,
  validateRecordInput,
} from './record-validation';
import { PluginsService } from '../plugins/plugins.service';
import { UsageService } from '../usage/usage.service';
import { RelationsService } from './relations.service';

interface RawRecord {
  id: string;
  data: RecordData;
  version: number;
  created_at: Date;
  updated_at: Date;
  created_by: string | null;
  updated_by: string | null;
  deleted_at: Date | null;
  published_data: unknown;
  published_at: Date | null;
  published_version: number | null;
}

interface RecordRow {
  id: string;
  data: unknown;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  createdById: string | null;
  updatedById: string | null;
  deletedAt: Date | null;
  publishedData: unknown;
  publishedAt: Date | null;
  publishedVersion: number | null;
}

function fromRaw(raw: RawRecord): RecordRow {
  return {
    id: raw.id,
    data: raw.data,
    version: raw.version,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    createdById: raw.created_by,
    updatedById: raw.updated_by,
    deletedAt: raw.deleted_at,
    publishedData: raw.published_data,
    publishedAt: raw.published_at,
    publishedVersion: raw.published_version,
  };
}

/**
 * Generic record engine (Phase 3): CRUD and querying for any entity,
 * driven entirely by its metadata.
 */
@Injectable()
export class RecordsService {
  constructor(
    private readonly db: TenantDb,
    private readonly metadata: MetadataService,
    private readonly audit: AuditService,
    private readonly relations: RelationsService,
    private readonly plugins: PluginsService,
    private readonly usage: UsageService,
  ) {}

  list(ctx: TenantContext, entityKey: string, query: RecordListQuery) {
    return this.db.run(ctx.tenantId, async (tx) => {
      const entity = await this.loadEntity(tx, ctx, entityKey);
      const deleted = query.deleted === 'true';
      if (deleted && !roleAtLeast(ctx.role, 'admin')) {
        throw AppError.forbidden('Only admins can list deleted records');
      }
      const readable = entity.fields.filter((f) => canRead(f, ctx.role));
      const { where, orderBy } = buildRecordQuery({
        tenantId: ctx.tenantId,
        entityId: entity.id,
        fields: readable.map((f) => ({
          key: f.key,
          type: f.type as FieldType,
          config: f.config as Record<string, unknown>,
        })),
        filter: query.filter,
        sort: query.sort,
        search: query.search,
        deleted,
      });
      const offset = (query.page - 1) * query.pageSize;
      const rows = await tx.$queryRaw<RawRecord[]>`
        SELECT r.id, r.data, r.published_data, r.published_at, r.published_version, r.version, r.created_at, r.updated_at,
               r.created_by, r.updated_by, r.deleted_at
        FROM records r
        WHERE ${where}
        ORDER BY ${orderBy}
        LIMIT ${query.pageSize} OFFSET ${offset}`;
      const [count] = await tx.$queryRaw<{ total: number }[]>`
        SELECT count(*)::int AS total FROM records r WHERE ${where}`;
      const selection = this.selection(entity, query.fields, ctx);
      const items = rows.map((row) => this.toItem(entity, fromRaw(row), ctx, selection));
      await this.relations.expand(tx, ctx, entity, items, query.expand);
      return { data: items, meta: pageMeta(query, count?.total ?? 0) };
    });
  }

  get(ctx: TenantContext, entityKey: string, id: string, query: RecordGetQuery = {}) {
    return this.db.run(ctx.tenantId, async (tx) => {
      const entity = await this.loadEntity(tx, ctx, entityKey);
      const row = await this.findLive(tx, ctx, entity, id);
      const item = this.toItem(entity, row, ctx, this.selection(entity, query.fields, ctx));
      await this.relations.expand(tx, ctx, entity, [item], query.expand);
      return item;
    });
  }

  async create(
    ctx: TenantContext,
    entityKey: string,
    body: CreateRecordRequest,
    outerTx?: Tx,
  ): Promise<RecordItem> {
    const run = <T>(fn: (tx: Tx) => Promise<T>) =>
      outerTx ? fn(outerTx) : this.db.run(ctx.tenantId, fn);
    const result = await run(async (tx) => {
      const entity = await this.loadEntity(tx, ctx, entityKey);
      this.assertWritable(entity);
      await this.usage.assertRecordQuota(tx, ctx.tenantId);
      const { values, changedKeys } = validateRecordInput(entity.fields, body.data, {
        mode: 'create',
        role: ctx.role,
      });
      const plugin = await this.applyPlugins(
        tx,
        ctx,
        entity,
        'record.beforeCreate',
        mergeData({}, values),
        null,
      );
      const data = plugin.data;
      await this.relations.validateTargets(tx, ctx, entity, { ...values, ...plugin.values });
      const row = await tx.record.create({
        data: {
          tenantId: ctx.tenantId,
          entityId: entity.id,
          data: data as Prisma.InputJsonObject,
          publishedData:
            !entity.approvalRequired && this.isPublished(entity, data)
              ? (data as Prisma.InputJsonObject)
              : Prisma.DbNull,
          publishedAt:
            !entity.approvalRequired && this.isPublished(entity, data) ? new Date() : null,
          publishedVersion: !entity.approvalRequired && this.isPublished(entity, data) ? 1 : null,
          createdById: actorId(ctx),
          updatedById: actorId(ctx),
        },
      });
      await this.createRevision(tx, ctx, row.id, row.version, data, 'created');
      await this.syncUnique(tx, ctx, entity.fields, row.id, data);
      await this.relations.syncLinks(tx, ctx, entity, row.id, data);
      await this.audit.record(tx, ctx, {
        action: 'record.created',
        targetType: entity.key,
        targetId: row.id,
        changedKeys: [...new Set([...changedKeys, ...plugin.keys])],
      });
      return { item: this.toItem(entity, row, ctx), data };
    });
    void this.plugins.runAfter(ctx.tenantId, 'record.afterCreate', {
      tenantId: ctx.tenantId,
      entity: entityKey,
      recordId: result.item.id,
      data: result.data,
    });
    return result.item;
  }

  async update(
    ctx: TenantContext,
    entityKey: string,
    id: string,
    body: UpdateRecordRequest,
  ): Promise<RecordItem> {
    const result = await this.db.run(ctx.tenantId, async (tx) => {
      const entity = await this.loadEntity(tx, ctx, entityKey);
      this.assertWritable(entity);
      const current = await this.findLive(tx, ctx, entity, id);
      if (body.version !== undefined && body.version !== current.version) {
        throw this.versionConflict(current.version);
      }
      const { values, changedKeys } = validateRecordInput(entity.fields, body.data, {
        mode: 'update',
        role: ctx.role,
      });
      const previous = current.data as RecordData;
      const plugin = await this.applyPlugins(
        tx,
        ctx,
        entity,
        'record.beforeUpdate',
        mergeData(previous, values),
        previous,
      );
      const data = plugin.data;
      const published = this.publicationAfterEdit(entity, previous, data, current);
      await this.relations.validateTargets(tx, ctx, entity, { ...values, ...plugin.values });
      const result = await tx.record.updateMany({
        where: { id, tenantId: ctx.tenantId, version: current.version, deletedAt: null },
        data: {
          data: data as Prisma.InputJsonObject,
          publishedData: published.data,
          publishedAt: published.at,
          publishedVersion: published.version,
          version: { increment: 1 },
          updatedById: actorId(ctx),
          updatedAt: new Date(),
        },
      });
      if (result.count === 0) throw this.versionConflict(current.version);
      await this.createRevision(tx, ctx, id, current.version + 1, data, 'updated');
      await tx.scheduledPublish.deleteMany({ where: { tenantId: ctx.tenantId, recordId: id } });
      await this.syncUnique(tx, ctx, entity.fields, id, data);
      await this.relations.syncLinks(tx, ctx, entity, id, data);
      await this.audit.record(tx, ctx, {
        action: 'record.updated',
        targetType: entity.key,
        targetId: id,
        changedKeys: [...new Set([...changedKeys, ...plugin.keys])],
      });
      return { item: this.toItem(entity, await this.findLive(tx, ctx, entity, id), ctx), data };
    });
    void this.plugins.runAfter(ctx.tenantId, 'record.afterUpdate', {
      tenantId: ctx.tenantId,
      entity: entityKey,
      recordId: id,
      data: result.data,
    });
    return result.item;
  }

  /** Publishes the current working version as the anonymous API snapshot. */
  async publish(ctx: TenantContext, entityKey: string, id: string): Promise<RecordItem> {
    return this.db.run(ctx.tenantId, async (tx) => {
      const entity = await this.loadEntity(tx, ctx, entityKey);
      this.assertWritable(entity);
      const current = await this.findLive(tx, ctx, entity, id);
      await this.assertApprovedForPublish(tx, ctx, entity, id, current.version);
      let data = current.data as RecordData;
      if (entity.publishField && entity.publishValue !== null) {
        const { values } = validateRecordInput(
          entity.fields,
          { [entity.publishField]: entity.publishValue },
          { mode: 'update', role: ctx.role },
        );
        data = mergeData(data, values);
      }
      const publishedAt = new Date();
      const result = await tx.record.updateMany({
        where: { id, tenantId: ctx.tenantId, version: current.version, deletedAt: null },
        data: {
          data: data as Prisma.InputJsonObject,
          publishedData: data as Prisma.InputJsonObject,
          publishedAt,
          publishedVersion: current.version + 1,
          version: { increment: 1 },
          updatedById: actorId(ctx),
          updatedAt: publishedAt,
        },
      });
      if (!result.count) throw this.versionConflict(current.version);
      await this.createRevision(tx, ctx, id, current.version + 1, data, 'published');
      await this.audit.record(tx, ctx, {
        action: 'record.published',
        targetType: entity.key,
        targetId: id,
      });
      return this.toItem(entity, await this.findLive(tx, ctx, entity, id), ctx);
    });
  }

  async workflow(ctx: TenantContext, entityKey: string, id: string): Promise<RecordWorkflow> {
    return this.db.run(ctx.tenantId, async (tx) => {
      const entity = await this.loadEntity(tx, ctx, entityKey);
      const record = await this.findLive(tx, ctx, entity, id);
      const [review, schedule] = await Promise.all([
        tx.recordReview.findFirst({
          where: { tenantId: ctx.tenantId, recordId: id, version: record.version },
          orderBy: { createdAt: 'desc' },
        }),
        tx.scheduledPublish.findUnique({ where: { recordId: id } }),
      ]);
      return {
        review: review
          ? {
              version: review.version,
              status: review.status as 'pending' | 'approved' | 'rejected',
              requestedBy: review.requestedBy,
              decidedBy: review.decidedBy,
              note: review.note,
              createdAt: review.createdAt.toISOString(),
              decidedAt: review.decidedAt?.toISOString() ?? null,
            }
          : null,
        scheduledPublishAt: schedule?.publishAt.toISOString() ?? null,
      };
    });
  }

  async requestReview(ctx: TenantContext, entityKey: string, id: string): Promise<RecordWorkflow> {
    const userId = this.requireActor(ctx);
    return this.db.run(ctx.tenantId, async (tx) => {
      const entity = await this.loadEntity(tx, ctx, entityKey);
      if (!entity.approvalRequired)
        throw AppError.badRequest('APPROVAL_NOT_REQUIRED', 'This entity does not require review');
      const record = await this.findLive(tx, ctx, entity, id);
      const prior = await tx.recordReview.findUnique({
        where: { recordId_version: { recordId: id, version: record.version } },
      });
      if (prior?.status === 'approved')
        throw AppError.conflict('ALREADY_APPROVED', 'This version is already approved');
      await tx.recordReview.upsert({
        where: { recordId_version: { recordId: id, version: record.version } },
        create: {
          tenantId: ctx.tenantId,
          recordId: id,
          version: record.version,
          requestedBy: userId,
        },
        update: {
          status: 'pending',
          requestedBy: userId,
          decidedBy: null,
          decidedAt: null,
          note: null,
          createdAt: new Date(),
        },
      });
      await tx.scheduledPublish.deleteMany({ where: { tenantId: ctx.tenantId, recordId: id } });
      await this.audit.record(tx, ctx, {
        action: 'record.review_requested',
        targetType: entity.key,
        targetId: id,
      });
      return this.workflowInTransaction(tx, ctx.tenantId, id, record.version);
    });
  }

  async decideReview(
    ctx: TenantContext,
    entityKey: string,
    id: string,
    decision: 'approved' | 'rejected',
    note?: string,
  ): Promise<RecordWorkflow> {
    const userId = this.requireActor(ctx);
    return this.db.run(ctx.tenantId, async (tx) => {
      const entity = await this.loadEntity(tx, ctx, entityKey);
      const record = await this.findLive(tx, ctx, entity, id);
      const review = await tx.recordReview.findUnique({
        where: { recordId_version: { recordId: id, version: record.version } },
      });
      if (!review || review.status !== 'pending')
        throw AppError.conflict(
          'REVIEW_NOT_PENDING',
          'There is no pending review for this version',
        );
      if (review.requestedBy === userId)
        throw AppError.forbidden('Reviewers cannot approve or reject their own submission');
      const now = new Date();
      await tx.recordReview.update({
        where: { id: review.id },
        data: { status: decision, decidedBy: userId, decidedAt: now, note: note?.trim() || null },
      });
      await this.audit.record(tx, ctx, {
        action: decision === 'approved' ? 'record.review_approved' : 'record.review_rejected',
        targetType: entity.key,
        targetId: id,
      });
      return this.workflowInTransaction(tx, ctx.tenantId, id, record.version);
    });
  }

  async schedulePublish(ctx: TenantContext, entityKey: string, id: string, publishAt: Date) {
    const userId = this.requireActor(ctx);
    if (!Number.isFinite(publishAt.getTime()) || publishAt.getTime() <= Date.now()) {
      throw AppError.badRequest('INVALID_PUBLISH_TIME', 'Choose a publication time in the future');
    }
    return this.db.run(ctx.tenantId, async (tx) => {
      const entity = await this.loadEntity(tx, ctx, entityKey);
      this.assertWritable(entity);
      const record = await this.findLive(tx, ctx, entity, id);
      await this.assertApprovedForPublish(tx, ctx, entity, id, record.version);
      const scheduled = await tx.scheduledPublish.upsert({
        where: { recordId: id },
        create: {
          tenantId: ctx.tenantId,
          recordId: id,
          version: record.version,
          publishAt,
          createdBy: userId,
        },
        update: { version: record.version, publishAt, createdBy: userId, createdAt: new Date() },
      });
      await this.audit.record(tx, ctx, {
        action: 'record.publish_scheduled',
        targetType: entity.key,
        targetId: id,
      });
      return { publishAt: scheduled.publishAt.toISOString(), version: scheduled.version };
    });
  }

  async cancelScheduledPublish(ctx: TenantContext, entityKey: string, id: string): Promise<void> {
    await this.db.run(ctx.tenantId, async (tx) => {
      const entity = await this.loadEntity(tx, ctx, entityKey);
      await this.findLive(tx, ctx, entity, id);
      const removed = await tx.scheduledPublish.deleteMany({
        where: { tenantId: ctx.tenantId, recordId: id },
      });
      if (!removed.count) throw AppError.notFound('Scheduled publish');
      await this.audit.record(tx, ctx, {
        action: 'record.publish_schedule_cancelled',
        targetType: entity.key,
        targetId: id,
      });
    });
  }

  /** Called by the scheduled maintenance command. Each schedule runs in its tenant transaction. */
  async publishDueSchedules(now = new Date()): Promise<number> {
    const due = await this.db.system((tx) =>
      tx.scheduledPublish.findMany({
        where: { publishAt: { lte: now } },
        select: { id: true, tenantId: true },
        orderBy: { publishAt: 'asc' },
        take: 100,
      }),
    );
    let published = 0;
    for (const item of due) {
      const done = await this.db.run(item.tenantId, async (tx) => {
        const lockRows = await tx.$queryRaw<
          { locked: boolean }[]
        >`SELECT pg_try_advisory_xact_lock(hashtext(${item.id})) AS locked`;
        if (!lockRows[0]?.locked) return false;
        const schedule = await tx.scheduledPublish.findUnique({ where: { id: item.id } });
        if (!schedule || schedule.publishAt > now) return false;
        const record = await tx.record.findFirst({
          where: { id: schedule.recordId, tenantId: item.tenantId, deletedAt: null },
        });
        if (!record || record.version !== schedule.version) {
          await tx.scheduledPublish.delete({ where: { id: item.id } });
          return false;
        }
        const entity = await tx.entity.findFirst({
          where: { id: record.entityId, tenantId: item.tenantId },
          include: { fields: true },
        });
        if (!entity) {
          await tx.scheduledPublish.delete({ where: { id: item.id } });
          return false;
        }
        if (entity.status === 'archived') {
          await tx.scheduledPublish.delete({ where: { id: item.id } });
          return false;
        }
        const actor: TenantContext = {
          actor: { type: 'anonymous' },
          tenantId: item.tenantId,
          role: 'owner',
          permissions: new Set(),
          ip: null,
        };
        if (entity.approvalRequired) {
          const approval = await tx.recordReview.findUnique({
            where: { recordId_version: { recordId: record.id, version: record.version } },
          });
          if (approval?.status !== 'approved') {
            await tx.scheduledPublish.delete({ where: { id: item.id } });
            await this.audit.record(tx, actor, {
              action: 'record.publish_schedule_cancelled',
              targetType: entity.key,
              targetId: record.id,
              metadata: { reason: 'approval_missing' },
            });
            return false;
          }
        }
        let data = record.data as RecordData;
        if (entity.publishField && entity.publishValue !== null) {
          const { values } = validateRecordInput(
            entity.fields,
            { [entity.publishField]: entity.publishValue },
            { mode: 'update', role: 'owner' },
          );
          data = mergeData(data, values);
        }
        const result = await tx.record.updateMany({
          where: {
            id: record.id,
            tenantId: item.tenantId,
            version: record.version,
            deletedAt: null,
          },
          data: {
            data: data as Prisma.InputJsonObject,
            publishedData: data as Prisma.InputJsonObject,
            publishedAt: now,
            publishedVersion: record.version + 1,
            version: { increment: 1 },
            updatedAt: now,
          },
        });
        if (!result.count) return false;
        await this.createRevision(tx, actor, record.id, record.version + 1, data, 'published');
        await this.audit.record(tx, actor, {
          action: 'record.published',
          targetType: entity.key,
          targetId: record.id,
          metadata: { scheduled: true },
        });
        await tx.scheduledPublish.delete({ where: { id: item.id } });
        return true;
      });
      if (done) published++;
    }
    return published;
  }

  /** Removes the anonymous snapshot but keeps the working version intact. */
  async unpublish(ctx: TenantContext, entityKey: string, id: string): Promise<RecordItem> {
    return this.db.run(ctx.tenantId, async (tx) => {
      const entity = await this.loadEntity(tx, ctx, entityKey);
      this.assertWritable(entity);
      const current = await this.findLive(tx, ctx, entity, id);
      const now = new Date();
      const result = await tx.record.updateMany({
        where: { id, tenantId: ctx.tenantId, version: current.version, deletedAt: null },
        data: {
          publishedData: Prisma.DbNull,
          publishedAt: null,
          publishedVersion: null,
          version: { increment: 1 },
          updatedById: actorId(ctx),
          updatedAt: now,
        },
      });
      if (!result.count) throw this.versionConflict(current.version);
      await this.createRevision(
        tx,
        ctx,
        id,
        current.version + 1,
        current.data as RecordData,
        'unpublished',
      );
      await this.audit.record(tx, ctx, {
        action: 'record.unpublished',
        targetType: entity.key,
        targetId: id,
      });
      return this.toItem(entity, await this.findLive(tx, ctx, entity, id), ctx);
    });
  }

  async listRevisions(
    ctx: TenantContext,
    entityKey: string,
    id: string,
    query: RecordListQuery,
  ): Promise<{ data: RecordRevision[]; meta: ReturnType<typeof pageMeta> }> {
    return this.db.run(ctx.tenantId, async (tx) => {
      const entity = await this.loadEntity(tx, ctx, entityKey);
      await this.findLive(tx, ctx, entity, id);
      const offset = (query.page - 1) * query.pageSize;
      const [rows, total] = await Promise.all([
        tx.recordRevision.findMany({
          where: { tenantId: ctx.tenantId, recordId: id },
          orderBy: { version: 'desc' },
          skip: offset,
          take: query.pageSize,
        }),
        tx.recordRevision.count({ where: { tenantId: ctx.tenantId, recordId: id } }),
      ]);
      const readable = new Set(
        entity.fields.filter((field) => canRead(field, ctx.role)).map((field) => field.key),
      );
      return {
        data: rows.map((row) => {
          const data = serializeData(entity.fields, row.data as RecordData, ctx.role);
          return {
            id: row.id,
            version: row.version,
            data: Object.fromEntries(Object.entries(data).filter(([key]) => readable.has(key))),
            action: row.action as RecordRevision['action'],
            createdBy: row.createdById,
            createdAt: row.createdAt.toISOString(),
          };
        }),
        meta: pageMeta(query, total),
      };
    });
  }

  async restoreRevision(
    ctx: TenantContext,
    entityKey: string,
    id: string,
    revisionVersion: number,
  ): Promise<RecordItem> {
    const result = await this.db.run(ctx.tenantId, async (tx) => {
      const entity = await this.loadEntity(tx, ctx, entityKey);
      this.assertWritable(entity);
      const current = await this.findLive(tx, ctx, entity, id);
      const revision = await tx.recordRevision.findFirst({
        where: { tenantId: ctx.tenantId, recordId: id, version: revisionVersion },
      });
      if (!revision) throw AppError.notFound('Record revision');
      const previous = current.data as RecordData;
      const target = revision.data as RecordData;
      const input: RecordData = {};
      for (const key of new Set([...Object.keys(previous), ...Object.keys(target)])) {
        if (JSON.stringify(previous[key] ?? null) !== JSON.stringify(target[key] ?? null)) {
          input[key] = target[key] ?? null;
        }
      }
      const { values } = validateRecordInput(entity.fields, input, {
        mode: 'update',
        role: ctx.role,
      });
      const plugin = await this.applyPlugins(
        tx,
        ctx,
        entity,
        'record.beforeUpdate',
        mergeData(previous, values),
        previous,
      );
      const data = plugin.data;
      await this.relations.validateTargets(tx, ctx, entity, { ...values, ...plugin.values });
      const publication = this.publicationAfterEdit(entity, previous, data, current);
      const now = new Date();
      const updated = await tx.record.updateMany({
        where: { id, tenantId: ctx.tenantId, version: current.version, deletedAt: null },
        data: {
          data: data as Prisma.InputJsonObject,
          publishedData: publication.data,
          publishedAt: publication.at,
          publishedVersion: publication.version,
          version: { increment: 1 },
          updatedById: actorId(ctx),
          updatedAt: now,
        },
      });
      if (!updated.count) throw this.versionConflict(current.version);
      await this.syncUnique(tx, ctx, entity.fields, id, data);
      await this.relations.syncLinks(tx, ctx, entity, id, data);
      await this.createRevision(tx, ctx, id, current.version + 1, data, 'restored');
      await this.audit.record(tx, ctx, {
        action: 'record.revision_restored',
        targetType: entity.key,
        targetId: id,
        metadata: { fromVersion: revision.version, toVersion: current.version + 1 },
      });
      return { item: this.toItem(entity, await this.findLive(tx, ctx, entity, id), ctx), data };
    });
    void this.plugins.runAfter(ctx.tenantId, 'record.afterUpdate', {
      tenantId: ctx.tenantId,
      entity: entityKey,
      recordId: id,
      data: result.data,
    });
    return result.item;
  }

  /** Soft delete (ADR-015). Releases unique values. */
  async remove(ctx: TenantContext, entityKey: string, id: string): Promise<void> {
    const data = await this.db.run(ctx.tenantId, async (tx) => {
      const entity = await this.loadEntity(tx, ctx, entityKey);
      this.assertWritable(entity);
      const current = await this.findLive(tx, ctx, entity, id);
      const result = await tx.record.updateMany({
        where: {
          id,
          tenantId: ctx.tenantId,
          entityId: entity.id,
          version: current.version,
          deletedAt: null,
        },
        data: {
          deletedAt: new Date(),
          updatedById: actorId(ctx),
          updatedAt: new Date(),
          version: { increment: 1 },
        },
      });
      if (result.count === 0) throw this.versionConflict(current.version);
      await this.createRevision(
        tx,
        ctx,
        id,
        current.version + 1,
        current.data as RecordData,
        'deleted',
      );
      await tx.recordUniqueValue.deleteMany({ where: { recordId: id } });
      await this.audit.record(tx, ctx, {
        action: 'record.deleted',
        targetType: entity.key,
        targetId: id,
      });
      const row = await tx.record.findUniqueOrThrow({ where: { id }, select: { data: true } });
      return row.data as RecordData;
    });
    void this.plugins.runAfter(ctx.tenantId, 'record.afterDelete', {
      tenantId: ctx.tenantId,
      entity: entityKey,
      recordId: id,
      data,
    });
  }

  restore(ctx: TenantContext, entityKey: string, id: string): Promise<RecordItem> {
    this.assertAdmin(ctx);
    return this.db.run(ctx.tenantId, async (tx) => {
      const entity = await this.loadEntity(tx, ctx, entityKey);
      this.assertWritable(entity);
      const row = await tx.record.findFirst({
        where: { id, tenantId: ctx.tenantId, entityId: entity.id, deletedAt: { not: null } },
      });
      if (!row) throw AppError.notFound('Deleted record');
      await this.syncUnique(tx, ctx, entity.fields, id, row.data as RecordData);
      const restored = await tx.record.update({
        where: { id },
        data: {
          deletedAt: null,
          updatedById: actorId(ctx),
          version: { increment: 1 },
        },
      });
      await this.createRevision(tx, ctx, id, row.version + 1, row.data as RecordData, 'restored');
      await this.audit.record(tx, ctx, {
        action: 'record.restored',
        targetType: entity.key,
        targetId: id,
      });
      return this.toItem(entity, restored, ctx);
    });
  }

  /** Permanently removes a soft-deleted record. */
  purge(ctx: TenantContext, entityKey: string, id: string): Promise<void> {
    this.assertAdmin(ctx);
    return this.db.run(ctx.tenantId, async (tx) => {
      const entity = await this.loadEntity(tx, ctx, entityKey);
      const row = await tx.record.findFirst({
        where: { id, tenantId: ctx.tenantId, entityId: entity.id, deletedAt: { not: null } },
        select: { id: true },
      });
      if (!row) throw AppError.notFound('Deleted record');
      await this.relations.detachTarget(tx, ctx, id);
      await tx.record.delete({ where: { id } });
      await this.audit.record(tx, ctx, {
        action: 'record.purged',
        targetType: entity.key,
        targetId: id,
      });
    });
  }

  // ---------------------------------------------------------------------------

  async loadEntity(tx: Tx, ctx: TenantContext, entityKey: string): Promise<EntityWithFields> {
    const entity = await this.metadata.findByKey(tx, ctx.tenantId, entityKey);
    if (!entity) throw AppError.notFound('Entity');
    return entity;
  }

  private async findLive(
    tx: Tx,
    ctx: TenantContext,
    entity: EntityWithFields,
    id: string,
  ): Promise<RecordRow> {
    const row = await tx.record.findFirst({
      where: { id, tenantId: ctx.tenantId, entityId: entity.id, deletedAt: null },
    });
    if (!row) throw AppError.notFound('Record');
    return row;
  }

  private requireActor(ctx: TenantContext): string {
    if (ctx.actor.type !== 'user')
      throw AppError.forbidden('This workflow requires a signed-in user');
    return ctx.actor.userId;
  }

  private async assertApprovedForPublish(
    tx: Tx,
    ctx: TenantContext,
    entity: EntityWithFields,
    recordId: string,
    version: number,
  ): Promise<void> {
    if (!entity.approvalRequired) return;
    const review = await tx.recordReview.findUnique({
      where: { recordId_version: { recordId, version } },
    });
    if (review?.status !== 'approved') {
      throw AppError.conflict(
        'APPROVAL_REQUIRED',
        'This content version must be approved before publishing',
      );
    }
    if (ctx.actor.type === 'user' && review.decidedBy === ctx.actor.userId) {
      throw AppError.forbidden('The reviewer who approved this version cannot publish it');
    }
  }

  private async workflowInTransaction(
    tx: Tx,
    tenantId: string,
    recordId: string,
    version: number,
  ): Promise<RecordWorkflow> {
    const [review, schedule] = await Promise.all([
      tx.recordReview.findUnique({ where: { recordId_version: { recordId, version } } }),
      tx.scheduledPublish.findUnique({ where: { recordId } }),
    ]);
    return {
      review: review
        ? {
            version: review.version,
            status: review.status as 'pending' | 'approved' | 'rejected',
            requestedBy: review.requestedBy,
            decidedBy: review.decidedBy,
            note: review.note,
            createdAt: review.createdAt.toISOString(),
            decidedAt: review.decidedAt?.toISOString() ?? null,
          }
        : null,
      scheduledPublishAt: schedule?.tenantId === tenantId ? schedule.publishAt.toISOString() : null,
    };
  }

  toItem(
    entity: EntityWithFields,
    row: RecordRow,
    ctx: TenantContext,
    selection?: Set<string>,
  ): RecordItem {
    return {
      id: row.id,
      entity: entity.key,
      data: serializeData(entity.fields, row.data as RecordData, ctx.role, selection),
      version: row.version,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      createdBy: row.createdById,
      updatedBy: row.updatedById,
      deletedAt: row.deletedAt?.toISOString() ?? null,
      publishedAt: row.publishedAt?.toISOString() ?? null,
      publishedVersion: row.publishedVersion,
      hasUnpublishedChanges:
        row.publishedData !== null &&
        !isDeepStrictEqual(row.data as RecordData, row.publishedData as RecordData),
    };
  }

  private isPublished(entity: EntityWithFields, data: RecordData): boolean {
    return (
      !entity.publishField ||
      (entity.publishValue !== null && data[entity.publishField] === entity.publishValue)
    );
  }

  private createRevision(
    tx: Tx,
    ctx: TenantContext,
    recordId: string,
    version: number,
    data: RecordData,
    action: 'created' | 'updated' | 'restored' | 'deleted' | 'published' | 'unpublished',
  ) {
    return tx.recordRevision.create({
      data: {
        tenantId: ctx.tenantId,
        recordId,
        version,
        data: data as Prisma.InputJsonObject,
        action,
        createdById: actorId(ctx),
      },
    });
  }

  private updatedPublication(
    entity: EntityWithFields,
    previous: RecordData,
    next: RecordData,
    current: RecordRow,
  ): {
    data: Prisma.InputJsonObject | typeof Prisma.DbNull;
    at: Date | null;
    version: number | null;
  } {
    if (!this.isPublished(entity, next)) return { data: Prisma.DbNull, at: null, version: null };
    // Entities without a status field retain their existing live-update behavior.
    if (!entity.publishField) {
      return {
        data: next as Prisma.InputJsonObject,
        at: new Date(),
        version: current.version + 1,
      };
    }
    // A draft becoming published is immediately visible, preserving the existing
    // status-field workflow. Subsequent edits remain drafts until republished.
    if (!this.isPublished(entity, previous)) {
      return { data: next as Prisma.InputJsonObject, at: new Date(), version: current.version + 1 };
    }
    return {
      data:
        current.publishedData === null
          ? Prisma.DbNull
          : (current.publishedData as Prisma.InputJsonObject),
      at: current.publishedData === null ? null : current.publishedAt,
      version: current.publishedData === null ? null : current.publishedVersion,
    };
  }

  private publicationAfterEdit(
    entity: EntityWithFields,
    previous: RecordData,
    data: RecordData,
    current: RecordRow,
  ) {
    if (entity.approvalRequired) {
      return {
        data:
          current.publishedData === null
            ? Prisma.DbNull
            : (current.publishedData as Prisma.InputJsonObject),
        at: current.publishedData === null ? null : current.publishedAt,
        version: current.publishedData === null ? null : current.publishedVersion,
      };
    }
    return this.updatedPublication(entity, previous, data, current);
  }

  private selection(
    entity: EntityWithFields,
    fields: string | undefined,
    ctx: TenantContext,
  ): Set<string> | undefined {
    if (!fields) return undefined;
    const keys = fields
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);
    const readable = new Set(entity.fields.filter((f) => canRead(f, ctx.role)).map((f) => f.key));
    const unknown = keys.filter((k) => !readable.has(k));
    if (unknown.length) {
      throw AppError.badRequest(
        'INVALID_FIELDS',
        `Unknown or unreadable fields: ${unknown.join(', ')}`,
      );
    }
    return new Set(keys);
  }

  private async syncUnique(
    tx: Tx,
    ctx: TenantContext,
    fields: Field[],
    recordId: string,
    data: RecordData,
  ): Promise<void> {
    const uniqueFields = fields.filter((f) => f.unique);
    await tx.recordUniqueValue.deleteMany({ where: { recordId } });
    for (const field of uniqueFields) {
      const value = data[field.key];
      if (value === null || value === undefined) continue;
      const key = uniqueValueKey(field.type, value);
      const clash = await tx.recordUniqueValue.findUnique({
        where: { fieldId_value: { fieldId: field.id, value: key } },
      });
      if (clash && clash.recordId !== recordId) {
        throw AppError.conflict('UNIQUE_VIOLATION', `"${field.label}" must be unique`, [
          { path: `data.${field.key}`, message: 'Another record already uses this value' },
        ]);
      }
      await tx.recordUniqueValue.create({
        data: { tenantId: ctx.tenantId, fieldId: field.id, value: key, recordId },
      });
    }
  }

  /**
   * Runs plugin before-hooks and validates their changes like user input.
   * Plugins are trusted server code, so field write roles do not apply.
   */
  private async applyPlugins(
    tx: Tx,
    ctx: TenantContext,
    entity: EntityWithFields,
    event: 'record.beforeCreate' | 'record.beforeUpdate',
    data: RecordData,
    previous: RecordData | null,
  ): Promise<{ data: RecordData; values: RecordData; keys: string[] }> {
    const changes = await this.plugins.runBefore(
      tx,
      ctx.tenantId,
      event,
      entity.key,
      entity.fields.map((f) => f.key),
      data,
      previous,
    );
    if (Object.keys(changes).length === 0) return { data, values: {}, keys: [] };
    const { values, changedKeys } = validateRecordInput(entity.fields, changes, {
      mode: 'update',
      role: 'owner',
    });
    return { data: mergeData(data, values), values, keys: changedKeys };
  }

  private assertWritable(entity: EntityWithFields): void {
    if (entity.status === 'archived') {
      throw AppError.conflict('ENTITY_ARCHIVED', 'Records of archived entities are read-only');
    }
  }

  private assertAdmin(ctx: TenantContext): void {
    if (!roleAtLeast(ctx.role, 'admin')) throw AppError.forbidden('Admin role required');
  }

  private versionConflict(currentVersion: number): AppError {
    return new AppError(
      'RECORD_VERSION_CONFLICT',
      'The record was changed by someone else. Reload and try again.',
      HttpStatus.CONFLICT,
      { currentVersion },
    );
  }
}
