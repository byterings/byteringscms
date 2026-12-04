import { z } from 'zod';
import { configDocumentSchema } from './config';

export const distributeTenantConfigSchema = z.object({
  targetTenantIds: z.array(z.uuid()).min(1).max(100),
  document: configDocumentSchema,
});
export type DistributeTenantConfig = z.infer<typeof distributeTenantConfigSchema>;

export const applyTenantConfigDistributionSchema = distributeTenantConfigSchema.extend({
  confirm: z.literal(true),
});
export type ApplyTenantConfigDistribution = z.infer<typeof applyTenantConfigDistributionSchema>;

export const importTenantMembersSchema = z.object({
  targetTenantIds: z.array(z.uuid()).min(1).max(100),
  memberIds: z.array(z.uuid()).min(1).max(100),
});
export type ImportTenantMembers = z.infer<typeof importTenantMembersSchema>;
