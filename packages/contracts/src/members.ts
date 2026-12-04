import { z } from 'zod';
import { roleSchema } from './permissions';
import { emailSchema, passwordSchema } from './tenants';

export const memberSchema = z.object({
  id: z.uuid(),
  userId: z.uuid(),
  email: z.string(),
  name: z.string(),
  role: roleSchema,
  customRoleId: z.uuid().nullable().optional(),
  customRoleName: z.string().nullable().optional(),
  createdAt: z.string(),
});
export type Member = z.infer<typeof memberSchema>;

/**
 * Adds an existing user by email, or creates the user when `password` and
 * `name` are supplied and the email is not yet registered.
 */
export const addMemberRequestSchema = z.object({
  email: emailSchema,
  role: roleSchema,
  name: z.string().trim().min(1).max(120).optional(),
  password: passwordSchema.optional(),
});
export type AddMemberRequest = z.infer<typeof addMemberRequestSchema>;

export const updateMemberRequestSchema = z.object({ role: roleSchema });
export type UpdateMemberRequest = z.infer<typeof updateMemberRequestSchema>;

export const invitationRoleSchema = z.enum(['admin', 'editor', 'viewer']);
export const createMemberInvitationSchema = z.object({
  email: emailSchema,
  role: invitationRoleSchema,
});
export type CreateMemberInvitation = z.infer<typeof createMemberInvitationSchema>;
export const memberInvitationSchema = z.object({
  id: z.uuid(),
  email: emailSchema,
  role: invitationRoleSchema,
  expiresAt: z.string(),
  createdAt: z.string(),
});
export type MemberInvitation = z.infer<typeof memberInvitationSchema>;
