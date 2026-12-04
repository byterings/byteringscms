import { Injectable } from '@nestjs/common';
import {
  type AddMemberRequest,
  type CreateMemberInvitation,
  type Member,
  type MemberInvitation,
  type Role,
} from '@byterings-dev/contracts';
import { type MembershipRole } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { PasswordService } from '../auth/password.service';
import { AppError } from '../common/app-error';
import { type TenantContext } from '../common/request-context';
import { type Tx, TenantDb } from '../database/tenant-db.service';
import { EmailService } from '../auth/email.service';
import { randomToken, sha256 } from '../auth/crypto';

type MembershipWithUser = {
  id: string;
  userId: string;
  role: MembershipRole;
  customRoleId: string | null;
  customRole: { name: string } | null;
  createdAt: Date;
  user: { email: string; name: string };
};

function toMember(m: MembershipWithUser): Member {
  return {
    id: m.id,
    userId: m.userId,
    email: m.user.email,
    name: m.user.name,
    role: m.role,
    customRoleId: m.customRoleId,
    customRoleName: m.customRole?.name ?? null,
    createdAt: m.createdAt.toISOString(),
  };
}

const include = {
  user: { select: { email: true, name: true } },
  customRole: { select: { name: true } },
} as const;

@Injectable()
export class MembersService {
  constructor(
    private readonly db: TenantDb,
    private readonly passwords: PasswordService,
    private readonly audit: AuditService,
    private readonly email: EmailService,
  ) {}

  list(ctx: TenantContext): Promise<Member[]> {
    return this.db.run(ctx.tenantId, async (tx) =>
      (
        await tx.membership.findMany({
          where: { tenantId: ctx.tenantId },
          include,
          orderBy: { createdAt: 'asc' },
        })
      ).map(toMember),
    );
  }

  async add(ctx: TenantContext, input: AddMemberRequest): Promise<Member> {
    this.assertMayAssign(ctx, input.role);
    const passwordHash = input.password ? await this.passwords.hash(input.password) : null;
    return this.db.run(ctx.tenantId, async (tx) => {
      // Users are installation-wide (ADR-014); memberships are tenant-owned.
      let user = await tx.user.findUnique({ where: { email: input.email } });
      if (!user) {
        if (!passwordHash || !input.name) {
          throw AppError.validation(
            [{ path: 'password', message: 'name and password are required for a new user' }],
            'User does not exist yet',
          );
        }
        user = await tx.user.create({
          data: { email: input.email, name: input.name, passwordHash },
        });
      }
      const existing = await tx.membership.findUnique({
        where: { tenantId_userId: { tenantId: ctx.tenantId, userId: user.id } },
      });
      if (existing) throw AppError.conflict('MEMBER_EXISTS', 'User is already a member');
      const membership = await tx.membership.create({
        data: { tenantId: ctx.tenantId, userId: user.id, role: input.role },
        include,
      });
      await this.audit.record(tx, ctx, {
        action: 'member.added',
        targetType: 'membership',
        targetId: membership.id,
        metadata: { role: input.role },
      });
      return toMember(membership);
    });
  }

  async listInvitations(ctx: TenantContext): Promise<MemberInvitation[]> {
    return this.db.run(ctx.tenantId, async (tx) =>
      (
        await tx.membershipInvitation.findMany({
          where: { tenantId: ctx.tenantId, acceptedAt: null, expiresAt: { gt: new Date() } },
          orderBy: { createdAt: 'desc' },
        })
      ).map((invite) => ({
        id: invite.id,
        email: invite.email,
        role: invite.role as MemberInvitation['role'],
        expiresAt: invite.expiresAt.toISOString(),
        createdAt: invite.createdAt.toISOString(),
      })),
    );
  }

  async invite(ctx: TenantContext, input: CreateMemberInvitation): Promise<MemberInvitation> {
    if (ctx.actor.type !== 'user') throw AppError.forbidden();
    const invitedById = ctx.actor.userId;
    this.email.assertConfigured();
    const existing = await this.db.run(ctx.tenantId, async (tx) => {
      const user = await tx.user.findUnique({
        where: { email: input.email },
        select: { id: true },
      });
      if (
        user &&
        (await tx.membership.findUnique({
          where: { tenantId_userId: { tenantId: ctx.tenantId, userId: user.id } },
        }))
      ) {
        throw AppError.conflict('MEMBER_EXISTS', 'User is already a member');
      }
      return tx.membershipInvitation.findUnique({
        where: { tenantId_email: { tenantId: ctx.tenantId, email: input.email } },
      });
    });
    const token = randomToken();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const invitation = await this.db.run(ctx.tenantId, async (tx) => {
      const row = existing
        ? await tx.membershipInvitation.update({
            where: { id: existing.id },
            data: {
              role: input.role,
              tokenHash: sha256(token),
              invitedById,
              expiresAt,
              acceptedAt: null,
              createdAt: new Date(),
            },
          })
        : await tx.membershipInvitation.create({
            data: {
              tenantId: ctx.tenantId,
              email: input.email,
              role: input.role,
              tokenHash: sha256(token),
              invitedById,
              expiresAt,
            },
          });
      return row;
    });
    try {
      await this.email.send(
        invitation.email,
        'You are invited to ByteContent',
        `You have been invited to join a ByteContent tenant as ${invitation.role}.\n\nAccept the invitation within 7 days:\n${this.email.url('/invite/accept', token)}\n\nIf you did not expect this invitation, you can ignore this email.`,
      );
    } catch (error) {
      await this.db.run(ctx.tenantId, (tx) =>
        tx.membershipInvitation.delete({ where: { id: invitation.id } }),
      );
      throw error;
    }
    await this.db.run(ctx.tenantId, (tx) =>
      this.audit.record(tx, ctx, {
        action: 'member.invited',
        targetType: 'membership_invitation',
        targetId: invitation.id,
        metadata: { role: invitation.role, expiresAt: invitation.expiresAt.toISOString() },
      }),
    );
    return {
      id: invitation.id,
      email: invitation.email,
      role: invitation.role as MemberInvitation['role'],
      expiresAt: invitation.expiresAt.toISOString(),
      createdAt: invitation.createdAt.toISOString(),
    };
  }

  async revokeInvitation(ctx: TenantContext, id: string): Promise<void> {
    await this.db.run(ctx.tenantId, async (tx) => {
      const invite = await tx.membershipInvitation.findFirst({
        where: { id, tenantId: ctx.tenantId, acceptedAt: null },
      });
      if (!invite) throw AppError.notFound('Invitation');
      await tx.membershipInvitation.delete({ where: { id } });
      await this.audit.record(tx, ctx, {
        action: 'member.invitation_revoked',
        targetType: 'membership_invitation',
        targetId: id,
      });
    });
  }

  async updateRole(ctx: TenantContext, id: string, role: Role): Promise<Member> {
    return this.db.run(ctx.tenantId, async (tx) => {
      const current = await this.find(tx, ctx, id);
      this.assertMayAssign(ctx, current.role);
      this.assertMayAssign(ctx, role);
      if (current.role === 'owner' && role !== 'owner') await this.assertNotLastOwner(tx, ctx);
      const updated = await tx.membership.update({
        where: { id },
        data: { role, customRoleId: null },
        include,
      });
      await this.audit.record(tx, ctx, {
        action: 'member.role_changed',
        targetType: 'membership',
        targetId: id,
        changedKeys: ['role'],
        metadata: { from: current.role, to: role },
      });
      return toMember(updated);
    });
  }

  async assignCustomRole(
    ctx: TenantContext,
    id: string,
    customRoleId: string | null,
  ): Promise<Member> {
    if (ctx.role !== 'owner')
      throw AppError.forbidden('Only tenant owners can assign custom roles');
    const actorId = ctx.actor.type === 'user' ? ctx.actor.userId : null;
    return this.db.run(ctx.tenantId, async (tx) => {
      const current = await tx.membership.findFirst({
        where: { id, tenantId: ctx.tenantId },
        include: { user: { select: { email: true, name: true } } },
      });
      if (!current) throw AppError.notFound('Member');
      if (current.userId === actorId)
        throw AppError.badRequest(
          'CANNOT_ASSIGN_SELF',
          'You cannot assign a custom role to your own owner access',
        );
      const customRole = customRoleId
        ? await tx.customRole.findFirst({ where: { id: customRoleId, tenantId: ctx.tenantId } })
        : null;
      if (customRoleId && !customRole) throw AppError.notFound('Custom role');
      if (current.role === 'owner' && customRole) {
        throw AppError.forbidden('Owner memberships must keep the built-in owner role');
      }
      const updated = await tx.membership.update({
        where: { id },
        data: customRole
          ? { customRoleId: customRole.id, role: customRole.baseRole }
          : { customRoleId: null },
        include,
      });
      await this.audit.record(tx, ctx, {
        action: 'member.custom_role_changed',
        targetType: 'membership',
        targetId: id,
        changedKeys: ['customRoleId'],
        metadata: { from: current.customRoleId, to: customRoleId },
      });
      return toMember(updated);
    });
  }

  async remove(ctx: TenantContext, id: string): Promise<void> {
    await this.db.run(ctx.tenantId, async (tx) => {
      const current = await this.find(tx, ctx, id);
      this.assertMayAssign(ctx, current.role);
      if (current.role === 'owner') await this.assertNotLastOwner(tx, ctx);
      await tx.membership.delete({ where: { id } });
      await this.audit.record(tx, ctx, {
        action: 'member.removed',
        targetType: 'membership',
        targetId: id,
      });
    });
  }

  private async find(tx: Tx, ctx: TenantContext, id: string) {
    const membership = await tx.membership.findFirst({ where: { id, tenantId: ctx.tenantId } });
    if (!membership) throw AppError.notFound('Member');
    return membership;
  }

  /** Only owners may grant, change or remove the owner role. */
  private assertMayAssign(ctx: TenantContext, role: Role): void {
    if (role === 'owner' && ctx.role !== 'owner') {
      throw AppError.forbidden('Only owners can manage owners');
    }
  }

  private async assertNotLastOwner(tx: Tx, ctx: TenantContext): Promise<void> {
    const owners = await tx.membership.count({ where: { tenantId: ctx.tenantId, role: 'owner' } });
    if (owners <= 1) throw AppError.conflict('LAST_OWNER', 'A tenant must keep at least one owner');
  }
}
