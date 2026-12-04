import { randomUUID, createHash } from 'node:crypto';
import { type Readable } from 'node:stream';
import sharp from 'sharp';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  MEDIA_TYPES,
  pageMeta,
  type MediaItem,
  type MediaKind,
  type MediaFolder,
  type MediaListQuery,
  type UpdateMediaRequest,
} from '@byterings-dev/contracts';
import { Prisma, type Media, type MediaVariant } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { actorId, type TenantContext } from '../common/request-context';
import { TenantDb } from '../database/tenant-db.service';
import { contentMatches, imageDimensions, sniffMimeType } from './file-sniffer';
import { UsageService } from '../usage/usage.service';
import { STORAGE_DRIVER, type StorageDriver } from './storage';

const EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/ogg': 'ogg',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'text/csv': 'csv',
};

export interface UploadedFile {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
  size: number;
}

/** Keeps a safe, readable file name: no paths, no control characters. */
export function safeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? 'file';
  const cleaned = [...base]
    .filter((ch) => {
      const code = ch.codePointAt(0)!;
      return code >= 0x20 && code !== 0x7f && !'"<>|:*?'.includes(ch);
    })
    .join('')
    .trim()
    .slice(0, 200);
  return cleaned || 'file';
}

export function toMediaItem(
  row: Media,
  variants: MediaVariant[] = [],
  urlBase = '/api/v1/media',
): MediaItem {
  return {
    id: row.id,
    filename: row.filename,
    mimeType: row.mimeType,
    kind: row.kind as MediaKind,
    size: row.size,
    width: row.width,
    height: row.height,
    alt: row.alt,
    folderId: row.folderId,
    tags: row.tags,
    variants: variants.map((variant) => ({
      width: variant.width,
      height: variant.height,
      size: variant.size,
      url: `${urlBase}/${row.id}/variants/${variant.width}/file`,
    })),
    url: `${urlBase}/${row.id}/file`,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Media library (Phase 7, ADR-023). */
@Injectable()
export class MediaService {
  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
    @Inject(STORAGE_DRIVER) private readonly storage: StorageDriver,
    private readonly usage: UsageService,
  ) {}

  async upload(
    ctx: TenantContext,
    file: UploadedFile | undefined,
    alt?: string,
  ): Promise<MediaItem> {
    if (!file || file.size === 0) {
      throw AppError.validation([{ path: 'file', message: 'A non-empty file is required' }]);
    }
    const declared = file.mimetype.toLowerCase().split(';')[0]!.trim();
    const kind = MEDIA_TYPES[declared];
    if (!kind) {
      throw new AppError(
        'UNSUPPORTED_MEDIA_TYPE',
        `File type ${declared} is not allowed`,
        HttpStatus.UNSUPPORTED_MEDIA_TYPE,
      );
    }
    if (!contentMatches(declared, sniffMimeType(file.buffer))) {
      throw new AppError(
        'MEDIA_CONTENT_MISMATCH',
        'The file content does not match its declared type',
        HttpStatus.UNSUPPORTED_MEDIA_TYPE,
      );
    }
    const now = new Date();
    const id = randomUUID();
    const stem = `${ctx.tenantId}/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${id}`;
    const key = `${stem}.${EXTENSIONS[declared]}`;
    const dims = kind === 'image' ? imageDimensions(file.buffer, declared) : null;
    let generated: Awaited<ReturnType<MediaService['generateVariants']>> = [];
    if (kind === 'image' && declared !== 'image/gif') {
      try {
        generated = await this.generateVariants(file.buffer);
      } catch {
        throw AppError.validation([{ path: 'file', message: 'The image could not be processed' }]);
      }
    }
    const totalBytes = file.size + generated.reduce((sum, item) => sum + item.buffer.length, 0);
    await this.usage.assertMediaQuota(ctx.tenantId, totalBytes);
    const storedKeys: string[] = [];
    try {
      await this.storage.put(key, file.buffer, declared);
      storedKeys.push(key);
      for (const item of generated) {
        const variantKey = `${stem}-w${item.width}.webp`;
        await this.storage.put(variantKey, item.buffer, 'image/webp');
        storedKeys.push(variantKey);
      }
      return await this.db.run(ctx.tenantId, async (tx) => {
        const row = await tx.media.create({
          data: {
            id,
            tenantId: ctx.tenantId,
            storageKey: key,
            filename: safeFilename(file.originalname),
            mimeType: declared,
            kind,
            size: file.size,
            width: dims?.width ?? null,
            height: dims?.height ?? null,
            alt: alt?.trim() ? alt.trim().slice(0, 500) : null,
            checksum: createHash('sha256').update(file.buffer).digest('hex'),
            createdById: actorId(ctx),
          },
        });
        const variants = await Promise.all(
          generated.map((item) =>
            tx.mediaVariant.create({
              data: {
                tenantId: ctx.tenantId,
                mediaId: id,
                width: item.width,
                height: item.height,
                size: item.buffer.length,
                mimeType: 'image/webp',
                storageKey: `${stem}-w${item.width}.webp`,
              },
            }),
          ),
        );
        await this.audit.record(tx, ctx, {
          action: 'media.uploaded',
          targetType: 'media',
          targetId: row.id,
        });
        return toMediaItem(row, variants);
      });
    } catch (error) {
      await Promise.all(
        storedKeys.map((storedKey) => this.storage.delete(storedKey).catch(() => undefined)),
      );
      throw error;
    }
  }

  async list(ctx: TenantContext, query: MediaListQuery) {
    const where: Prisma.MediaWhereInput = {
      tenantId: ctx.tenantId,
      deletedAt: null,
      ...(query.kind ? { kind: query.kind } : {}),
      ...(query.folderId ? { folderId: query.folderId === 'unfiled' ? null : query.folderId } : {}),
      ...(query.tag ? { tags: { has: query.tag.trim().toLocaleLowerCase('en') } } : {}),
      ...(query.search ? { filename: { contains: query.search, mode: 'insensitive' } } : {}),
    };
    const [rows, total] = await this.db.run(ctx.tenantId, (tx) =>
      Promise.all([
        tx.media.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          include: { variants: { orderBy: { width: 'asc' } } },
        }),
        tx.media.count({ where }),
      ]),
    );
    return {
      data: rows.map((row) => toMediaItem(row, row.variants)),
      meta: pageMeta(query, total),
    };
  }

  async get(ctx: TenantContext, id: string): Promise<MediaItem> {
    const row = await this.db.run(ctx.tenantId, (tx) =>
      tx.media.findFirst({
        where: { id, tenantId: ctx.tenantId, deletedAt: null },
        include: { variants: { orderBy: { width: 'asc' } } },
      }),
    );
    if (!row) throw AppError.notFound('Media');
    return toMediaItem(row, row.variants);
  }

  async update(ctx: TenantContext, id: string, input: UpdateMediaRequest): Promise<MediaItem> {
    return this.db.run(ctx.tenantId, async (tx) => {
      if (
        input.folderId &&
        !(await tx.mediaFolder.findFirst({
          where: { id: input.folderId, tenantId: ctx.tenantId },
        }))
      )
        throw AppError.notFound('Media folder');
      const result = await tx.media.updateMany({
        where: { id, tenantId: ctx.tenantId, deletedAt: null },
        data: {
          ...(input.alt !== undefined ? { alt: input.alt } : {}),
          ...(input.filename !== undefined ? { filename: safeFilename(input.filename) } : {}),
          ...(input.folderId !== undefined ? { folderId: input.folderId } : {}),
          ...(input.tags !== undefined
            ? { tags: [...new Set(input.tags.map((tag) => tag.trim().toLocaleLowerCase('en')))] }
            : {}),
        },
      });
      if (result.count === 0) throw AppError.notFound('Media');
      await this.audit.record(tx, ctx, {
        action: 'media.updated',
        targetType: 'media',
        targetId: id,
        changedKeys: Object.keys(input),
      });
      const row = await tx.media.findUniqueOrThrow({
        where: { id },
        include: { variants: { orderBy: { width: 'asc' } } },
      });
      return toMediaItem(row, row.variants);
    });
  }

  async remove(ctx: TenantContext, id: string): Promise<void> {
    await this.db.run(ctx.tenantId, async (tx) => {
      const entities = await tx.entity.findMany({
        where: { tenantId: ctx.tenantId },
        include: { fields: { where: { type: 'media' }, select: { key: true } } },
      });
      let referenced = false;
      for (const entity of entities) {
        for (const field of entity.fields) {
          const [result] = await tx.$queryRaw<{ present: boolean }[]>(Prisma.sql`
            SELECT EXISTS (
              SELECT 1 FROM records r
              WHERE r.tenant_id = ${ctx.tenantId}::uuid
                AND r.entity_id = ${entity.id}::uuid
                AND (
                  r.data -> ${field.key} = to_jsonb(${id}::text)
                  OR (r.data -> ${field.key}) @> to_jsonb(ARRAY[${id}::text])
                  OR r.published_data -> ${field.key} = to_jsonb(${id}::text)
                  OR (r.published_data -> ${field.key}) @> to_jsonb(ARRAY[${id}::text])
                )
            ) AS present`);
          if (result?.present) {
            referenced = true;
            break;
          }
        }
        if (referenced) break;
      }
      if (referenced) {
        throw AppError.conflict(
          'MEDIA_IN_USE',
          'Remove this media from all records, including drafts and trash, before deleting it',
        );
      }
      const result = await tx.media.updateMany({
        where: { id, tenantId: ctx.tenantId, deletedAt: null },
        data: { deletedAt: new Date() },
      });
      if (result.count === 0) throw AppError.notFound('Media');
      await this.audit.record(tx, ctx, {
        action: 'media.deleted',
        targetType: 'media',
        targetId: id,
      });
    });
  }

  async open(ctx: TenantContext, id: string): Promise<{ media: Media; stream: Readable }> {
    const media = await this.find(ctx, id);
    return { media, stream: await this.storage.get(media.storageKey) };
  }

  async openVariant(
    ctx: TenantContext,
    id: string,
    width: number,
  ): Promise<{ variant: MediaVariant; stream: Readable }> {
    const variant = await this.db.run(ctx.tenantId, (tx) =>
      tx.mediaVariant.findFirst({
        where: { mediaId: id, tenantId: ctx.tenantId, width, media: { deletedAt: null } },
      }),
    );
    if (!variant) throw AppError.notFound('Media variant');
    return { variant, stream: await this.storage.get(variant.storageKey) };
  }

  async listFolders(ctx: TenantContext): Promise<MediaFolder[]> {
    return this.db.run(ctx.tenantId, async (tx) => {
      const folders = await tx.mediaFolder.findMany({
        where: { tenantId: ctx.tenantId },
        include: { _count: { select: { media: { where: { deletedAt: null } } } } },
        orderBy: { name: 'asc' },
      });
      return folders.map((folder) => ({
        id: folder.id,
        name: folder.name,
        mediaCount: folder._count.media,
        createdAt: folder.createdAt.toISOString(),
      }));
    });
  }

  async createFolder(ctx: TenantContext, name: string): Promise<MediaFolder> {
    return this.db.run(ctx.tenantId, async (tx) => {
      const normalized = name.trim();
      if (await tx.mediaFolder.findFirst({ where: { tenantId: ctx.tenantId, name: normalized } })) {
        throw AppError.conflict('FOLDER_EXISTS', 'A folder with this name already exists');
      }
      const folder = await tx.mediaFolder.create({
        data: { tenantId: ctx.tenantId, name: normalized },
      });
      await this.audit.record(tx, ctx, {
        action: 'media_folder.created',
        targetType: 'media_folder',
        targetId: folder.id,
      });
      return {
        id: folder.id,
        name: folder.name,
        mediaCount: 0,
        createdAt: folder.createdAt.toISOString(),
      };
    });
  }

  async removeFolder(ctx: TenantContext, id: string): Promise<void> {
    await this.db.run(ctx.tenantId, async (tx) => {
      const folder = await tx.mediaFolder.findFirst({
        where: { id, tenantId: ctx.tenantId },
        include: { _count: { select: { media: true } } },
      });
      if (!folder) throw AppError.notFound('Media folder');
      const activeCount = await tx.media.count({
        where: { folderId: id, tenantId: ctx.tenantId, deletedAt: null },
      });
      if (activeCount) {
        throw AppError.conflict('FOLDER_NOT_EMPTY', 'Move media out before deleting this folder');
      }
      if (folder._count.media) {
        await tx.media.updateMany({
          where: { folderId: id, tenantId: ctx.tenantId },
          data: { folderId: null },
        });
      }
      await tx.mediaFolder.delete({ where: { id } });
      await this.audit.record(tx, ctx, {
        action: 'media_folder.deleted',
        targetType: 'media_folder',
        targetId: id,
      });
    });
  }

  private async generateVariants(buffer: Buffer) {
    const metadata = await sharp(buffer).metadata();
    if (!metadata.width || !metadata.height) return [];
    const widths = [320, 640, 1280].filter((width) => width < metadata.width!);
    return Promise.all(
      widths.map(async (width) => {
        const result = await sharp(buffer)
          .rotate()
          .resize({ width, withoutEnlargement: true })
          .webp({ quality: 82 })
          .toBuffer({ resolveWithObject: true });
        return { width: result.info.width, height: result.info.height, buffer: result.data };
      }),
    );
  }

  /** Opens a media file by id for a tenant without a user context (public API). */
  async openForTenant(tenantId: string, id: string): Promise<{ media: Media; stream: Readable }> {
    const media = await this.db.run(tenantId, (tx) =>
      tx.media.findFirst({ where: { id, tenantId, deletedAt: null } }),
    );
    if (!media) throw AppError.notFound('Media');
    return { media, stream: await this.storage.get(media.storageKey) };
  }

  private async find(ctx: TenantContext, id: string): Promise<Media> {
    const media = await this.db.run(ctx.tenantId, (tx) =>
      tx.media.findFirst({ where: { id, tenantId: ctx.tenantId, deletedAt: null } }),
    );
    if (!media) throw AppError.notFound('Media');
    return media;
  }
}
