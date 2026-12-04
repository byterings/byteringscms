import { z } from 'zod';
import { PERMISSIONS } from './permissions';

export const customRoleBaseSchema = z.enum(['viewer', 'editor', 'admin']);
const customPermissionsSchema = z
  .array(z.enum(PERMISSIONS))
  .max(PERMISSIONS.length)
  .refine(
    (permissions) =>
      !permissions.includes('tenant:manage') && !permissions.includes('roles:manage'),
    'Custom roles cannot manage tenant ownership or custom roles',
  );

export const customRoleSchema = z.object({
  id: z.uuid(),
  key: z.string().regex(/^[a-z][a-z0-9_-]{1,62}$/),
  name: z.string().trim().min(1).max(120),
  baseRole: customRoleBaseSchema,
  permissions: customPermissionsSchema,
  membersCount: z.number().int().nonnegative(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type CustomRole = z.infer<typeof customRoleSchema>;

export const createCustomRoleSchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_-]{1,62}$/),
  name: z.string().trim().min(1).max(120),
  baseRole: customRoleBaseSchema,
  permissions: customPermissionsSchema,
});
export type CreateCustomRole = z.infer<typeof createCustomRoleSchema>;

export const updateCustomRoleSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    permissions: customPermissionsSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0);
export type UpdateCustomRole = z.infer<typeof updateCustomRoleSchema>;

export const assignCustomRoleSchema = z.object({ customRoleId: z.uuid().nullable() });
