import { Injectable } from '@nestjs/common';
import {
  type CreateCustomRole,
  type CustomRole as CustomRoleContract,
  type UpdateCustomRole,
  type Permission,
} from '@byterings-dev/contracts';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { type TenantContext } from '../common/request-context';
import { TenantDb } from '../database/tenant-db.service';

@Injectable()
export class RolesService {
  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
  ) {}

  async list(ctx: TenantContext): Promise<CustomRoleContract[]> {
    return this.db.run(ctx.tenantId, async (tx) => {
      const rows = await tx.customRole.findMany({
        where: { tenantId: ctx.tenantId },
        include: { _count: { select: { memberships: true } } },
        orderBy: { name: 'asc' },
      });
      return rows.map((row) => this.map(row));
    });
  }

  async create(ctx: TenantContext, input: CreateCustomRole): Promise<CustomRoleContract> {
    return this.db.run(ctx.tenantId, async (tx) => {
      if (await tx.customRole.findFirst({ where: { tenantId: ctx.tenantId, key: input.key } })) {
        throw AppError.conflict(
          'ROLE_KEY_TAKEN',
          `A custom role with key "${input.key}" already exists`,
        );
      }
      const row = await tx.customRole.create({
        data: {
          tenantId: ctx.tenantId,
          key: input.key,
          name: input.name,
          baseRole: input.baseRole,
          permissions: input.permissions,
        },
        include: { _count: { select: { memberships: true } } },
      });
      await this.audit.record(tx, ctx, {
        action: 'role.created',
        targetType: 'custom_role',
        targetId: row.id,
        changedKeys: ['name', 'baseRole', 'permissions'],
      });
      return this.map(row);
    });
  }

  async update(
    ctx: TenantContext,
    id: string,
    input: UpdateCustomRole,
  ): Promise<CustomRoleContract> {
    return this.db.run(ctx.tenantId, async (tx) => {
      const current = await tx.customRole.findFirst({ where: { id, tenantId: ctx.tenantId } });
      if (!current) throw AppError.notFound('Custom role');
      const row = await tx.customRole.update({
        where: { id },
        data: input,
        include: { _count: { select: { memberships: true } } },
      });
      await this.audit.record(tx, ctx, {
        action: 'role.updated',
        targetType: 'custom_role',
        targetId: id,
        changedKeys: Object.keys(input),
      });
      return this.map(row);
    });
  }

  async remove(ctx: TenantContext, id: string): Promise<void> {
    await this.db.run(ctx.tenantId, async (tx) => {
      const current = await tx.customRole.findFirst({
        where: { id, tenantId: ctx.tenantId },
        include: { _count: { select: { memberships: true } } },
      });
      if (!current) throw AppError.notFound('Custom role');
      if (current._count.memberships)
        throw AppError.conflict('ROLE_IN_USE', 'Reassign members before deleting this role');
      await tx.customRole.delete({ where: { id } });
      await this.audit.record(tx, ctx, {
        action: 'role.deleted',
        targetType: 'custom_role',
        targetId: id,
      });
    });
  }

  private map(row: {
    id: string;
    key: string;
    name: string;
    baseRole: string;
    permissions: string[];
    createdAt: Date;
    updatedAt: Date;
    _count: { memberships: number };
  }): CustomRoleContract {
    return {
      id: row.id,
      key: row.key,
      name: row.name,
      baseRole: row.baseRole as CustomRoleContract['baseRole'],
      permissions: row.permissions as Permission[],
      membersCount: row._count.memberships,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
