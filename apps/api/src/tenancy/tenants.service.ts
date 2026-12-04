import { Injectable } from '@nestjs/common';
import {
  type CreateTenantRequest,
  type ImportTenantMembers,
  type MoveMemberRequest,
  type Tenant,
  type TenantTheme,
  type UpdateTenantRequest,
} from '@byterings-dev/contracts';
import { type Tenant as TenantRow, type TenantStatus } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { PasswordService } from '../auth/password.service';
import { AppError } from '../common/app-error';
import { requireUser, type RequestContext, type TenantContext } from '../common/request-context';
import { PrismaService } from '../database/prisma.service';
import { TenantDb } from '../database/tenant-db.service';
import { TenancyService } from './tenancy.service';

export function toTenant(row: TenantRow): Tenant {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    themeColor: row.themeColor,
    locale: row.locale,
    timeZone: row.timeZone,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
  };
}

@Injectable()
export class TenantsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly db: TenantDb,
    private readonly passwords: PasswordService,
    private readonly audit: AuditService,
    private readonly tenancy: TenancyService,
  ) {}

  async current(ctx: TenantContext): Promise<Tenant> {
    return toTenant(await this.prisma.tenant.findUniqueOrThrow({ where: { id: ctx.tenantId } }));
  }

  async updateSettings(ctx: TenantContext, input: UpdateTenantRequest): Promise<Tenant> {
    const data: { name?: string; locale?: string; timeZone?: string } = {};
    if (input.name !== undefined) data.name = input.name;
    if (input.locale !== undefined) {
      try {
        data.locale = Intl.getCanonicalLocales(input.locale)[0];
      } catch {
        throw AppError.validation([{ path: 'locale', message: 'Enter a valid BCP 47 locale tag' }]);
      }
    }
    if (input.timeZone !== undefined) {
      try {
        new Intl.DateTimeFormat('en', {
          timeZone: input.timeZone,
        }).format(0);
        data.timeZone = input.timeZone;
      } catch {
        throw AppError.validation([
          { path: 'timeZone', message: 'Enter a valid IANA time-zone name' },
        ]);
      }
    }
    return this.db.run(ctx.tenantId, async (tx) => {
      const row = await tx.tenant.update({ where: { id: ctx.tenantId }, data });
      await this.audit.record(tx, ctx, {
        action: 'tenant.updated',
        targetType: 'tenant',
        targetId: ctx.tenantId,
        changedKeys: Object.keys(data),
      });
      return toTenant(row);
    });
  }

  async localization(ctx: TenantContext): Promise<{ locale: string; timeZone: string }> {
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: ctx.tenantId } });
    return { locale: tenant.locale, timeZone: tenant.timeZone };
  }

  async theme(ctx: TenantContext): Promise<TenantTheme> {
    return this.db.run(ctx.tenantId, async (tx) => {
      const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: ctx.tenantId } });
      return { themeColor: tenant.themeColor };
    });
  }

  async updateTheme(ctx: TenantContext, themeColor: string): Promise<TenantTheme> {
    return this.db.run(ctx.tenantId, async (tx) => {
      await tx.tenant.update({ where: { id: ctx.tenantId }, data: { themeColor } });
      await this.audit.record(tx, ctx, {
        action: 'tenant.theme_updated',
        targetType: 'tenant',
        targetId: ctx.tenantId,
        changedKeys: ['themeColor'],
      });
      return { themeColor };
    });
  }

  async ownedTenants(ctx: TenantContext): Promise<Tenant[]> {
    const actor = requireUser(ctx);
    return this.db.system(async (tx) => {
      const memberships = await tx.membership.findMany({
        where: { userId: actor.userId, role: 'owner', tenant: { status: 'active' } },
        select: { tenant: true },
        orderBy: { createdAt: 'asc' },
      });
      return memberships.map(({ tenant }) => toTenant(tenant));
    });
  }

  /** Grants the current member's access to another tenant they own, optionally removing source access. */
  async moveMember(
    ctx: TenantContext,
    membershipId: string,
    input: MoveMemberRequest,
  ): Promise<{ targetTenantId: string; sourceMembershipRemoved: boolean }> {
    const actor = requireUser(ctx);
    if (ctx.role !== 'owner') throw AppError.forbidden('Only tenant owners can move members');
    if (input.targetTenantId === ctx.tenantId) {
      throw AppError.badRequest('SAME_TENANT', 'Choose a different destination tenant');
    }

    return this.db.system(async (tx) => {
      const ownership = await tx.membership.findMany({
        where: {
          userId: actor.userId,
          role: 'owner',
          tenantId: { in: [ctx.tenantId, input.targetTenantId] },
          tenant: { status: 'active' },
        },
        select: { tenantId: true },
      });
      const owned = new Set(ownership.map((membership) => membership.tenantId));
      if (!owned.has(ctx.tenantId) || !owned.has(input.targetTenantId)) {
        throw AppError.forbidden('You must own both tenants to move member access');
      }

      const source = await tx.membership.findFirst({
        where: { id: membershipId, tenantId: ctx.tenantId },
      });
      if (!source) throw AppError.notFound('Member');
      if (source.userId === actor.userId) {
        throw AppError.badRequest('CANNOT_MOVE_SELF', 'You cannot move your own tenant access');
      }
      if (
        await tx.membership.findUnique({
          where: {
            tenantId_userId: { tenantId: input.targetTenantId, userId: source.userId },
          },
        })
      ) {
        throw AppError.conflict(
          'MEMBER_EXISTS',
          'This user already has access to the destination tenant',
        );
      }
      if (input.removeFromSource && source.role === 'owner') {
        const ownerCount = await tx.membership.count({
          where: { tenantId: ctx.tenantId, role: 'owner' },
        });
        if (ownerCount <= 1) {
          throw AppError.conflict('LAST_OWNER', 'A tenant must keep at least one owner');
        }
      }

      const created = await tx.membership.create({
        data: {
          tenantId: input.targetTenantId,
          userId: source.userId,
          role: source.role,
        },
      });
      if (input.removeFromSource) {
        await tx.membership.delete({ where: { id: source.id } });
      }
      await this.audit.record(
        tx,
        ctx,
        {
          action: 'member.access_moved',
          targetType: 'membership',
          targetId: source.id,
          metadata: { targetTenantId: input.targetTenantId, role: source.role },
        },
        ctx.tenantId,
      );
      await this.audit.record(
        tx,
        ctx,
        {
          action: 'member.access_received',
          targetType: 'membership',
          targetId: created.id,
          metadata: { sourceTenantId: ctx.tenantId, role: source.role },
        },
        input.targetTenantId,
      );
      return {
        targetTenantId: input.targetTenantId,
        sourceMembershipRemoved: input.removeFromSource,
      };
    });
  }

  async importMembers(
    ctx: TenantContext,
    request: ImportTenantMembers,
  ): Promise<{
    targets: Array<{ tenantId: string; tenantName: string; imported: number; skipped: number }>;
    imported: number;
    skipped: number;
  }> {
    const actor = requireUser(ctx);
    if (ctx.role !== 'owner') throw AppError.forbidden('Only tenant owners can import members');
    if (
      new Set(request.targetTenantIds).size !== request.targetTenantIds.length ||
      request.targetTenantIds.includes(ctx.tenantId) ||
      new Set(request.memberIds).size !== request.memberIds.length
    ) {
      throw AppError.badRequest(
        'INVALID_IMPORT_SELECTION',
        'Choose unique source members and destination tenants',
      );
    }

    return this.db.system(async (tx) => {
      const owners = await tx.membership.findMany({
        where: {
          userId: actor.userId,
          role: 'owner',
          tenantId: { in: request.targetTenantIds },
          tenant: { status: 'active' },
        },
        select: { tenant: { select: { id: true, name: true } } },
      });
      if (owners.length !== request.targetTenantIds.length) {
        throw AppError.forbidden('You must own every active destination tenant');
      }
      const targets = request.targetTenantIds.map(
        (id) => owners.find((item) => item.tenant.id === id)!.tenant,
      );
      const sourceMembers = await tx.membership.findMany({
        where: { tenantId: ctx.tenantId, id: { in: request.memberIds } },
      });
      if (sourceMembers.length !== request.memberIds.length) {
        throw AppError.notFound('Selected source member');
      }

      let imported = 0;
      let skipped = 0;
      const results = [];
      for (const tenant of targets) {
        let targetImported = 0;
        let targetSkipped = 0;
        for (const member of sourceMembers) {
          const existing = await tx.membership.findUnique({
            where: { tenantId_userId: { tenantId: tenant.id, userId: member.userId } },
            select: { id: true },
          });
          if (existing) {
            skipped++;
            targetSkipped++;
            continue;
          }
          const created = await tx.membership.create({
            data: { tenantId: tenant.id, userId: member.userId, role: member.role },
            select: { id: true },
          });
          await this.audit.record(
            tx,
            ctx,
            {
              action: 'member.access_imported',
              targetType: 'membership',
              targetId: created.id,
              metadata: { sourceTenantId: ctx.tenantId, role: member.role },
            },
            tenant.id,
          );
          imported++;
          targetImported++;
        }
        results.push({
          tenantId: tenant.id,
          tenantName: tenant.name,
          imported: targetImported,
          skipped: targetSkipped,
        });
      }
      return { targets: results, imported, skipped };
    });
  }

  // ----- platform administration (multi-tenant installations) -----

  async listAll(): Promise<Tenant[]> {
    return (await this.prisma.tenant.findMany({ orderBy: { createdAt: 'asc' } })).map(toTenant);
  }

  async create(ctx: RequestContext, input: CreateTenantRequest): Promise<Tenant> {
    this.assertMulti();
    const passwordHash = input.owner.password
      ? await this.passwords.hash(input.owner.password)
      : null;
    // System write: a platform administrator provisions a tenant and its owner.
    return this.db.system(async (tx) => {
      if (await tx.tenant.findUnique({ where: { slug: input.slug } })) {
        throw AppError.conflict('SLUG_TAKEN', 'A tenant with this slug already exists');
      }
      const tenant = await tx.tenant.create({ data: { name: input.name, slug: input.slug } });
      let owner = await tx.user.findUnique({ where: { email: input.owner.email } });
      if (!owner) {
        if (!passwordHash || !input.owner.name) {
          throw AppError.validation(
            [{ path: 'owner.password', message: 'name and password are required for a new user' }],
            'Owner does not exist yet',
          );
        }
        owner = await tx.user.create({
          data: { email: input.owner.email, name: input.owner.name, passwordHash },
        });
      }
      await tx.membership.create({
        data: { tenantId: tenant.id, userId: owner.id, role: 'owner' },
      });
      await this.audit.record(
        tx,
        ctx,
        { action: 'tenant.created', targetType: 'tenant', targetId: tenant.id },
        tenant.id,
      );
      return toTenant(tenant);
    });
  }

  async setStatus(ctx: RequestContext, id: string, status: TenantStatus): Promise<Tenant> {
    this.assertMulti();
    return this.db.system(async (tx) => {
      const existing = await tx.tenant.findUnique({ where: { id } });
      if (!existing) throw AppError.notFound('Tenant');
      const row = await tx.tenant.update({ where: { id }, data: { status } });
      await this.audit.record(
        tx,
        ctx,
        {
          action: 'tenant.status_changed',
          targetType: 'tenant',
          targetId: id,
          metadata: { status },
        },
        id,
      );
      return toTenant(row);
    });
  }

  private assertMulti(): void {
    if (this.tenancy.mode !== 'multi') {
      throw AppError.conflict('TENANCY_SINGLE', 'This installation runs in single-tenant mode');
    }
  }
}
