/**
 * Plugin contract (developmentPlan §12.4). Plugins are trusted code installed
 * on the server by an administrator and enabled per tenant. They declare
 * capabilities, and hooks only receive record data - never database access.
 */
import { z } from 'zod';
import { entityKeySchema } from './entities';

export const PLUGIN_CAPABILITIES = [
  /** May change record data in before-hooks. */
  'records:modify',
  /** May observe record changes in after-hooks. */
  'records:observe',
] as const;
export const pluginCapabilitySchema = z.enum(PLUGIN_CAPABILITIES);
export type PluginCapability = z.infer<typeof pluginCapabilitySchema>;

export const pluginManifestSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{1,62}$/),
  name: z.string().min(1).max(120),
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  description: z.string().max(2000).default(''),
  capabilities: z.array(pluginCapabilitySchema).min(1),
  /** Entity keys the plugin applies to; omit for all entities. */
  entities: z.array(entityKeySchema).optional(),
  /** CommonJS module (relative to the plugin directory) exporting register(). */
  main: z
    .string()
    .regex(/^[\w./-]+\.c?js$/)
    .default('index.js'),
  platform: z
    .object({
      minVersion: z
        .string()
        .regex(/^\d+\.\d+\.\d+$/)
        .optional(),
      maxVersion: z
        .string()
        .regex(/^\d+\.\d+\.\d+$/)
        .optional(),
    })
    .default({}),
  dependencies: z.record(z.string(), z.string().regex(/^\d+\.\d+\.\d+$/)).default({}),
});
export type PluginManifest = z.infer<typeof pluginManifestSchema>;
export type PluginManifestInput = z.input<typeof pluginManifestSchema>;

export const pluginArtifactSchema = z.object({
  schemaVersion: z.literal(1),
  manifest: pluginManifestSchema,
  files: z.record(z.string().min(1), z.string()),
});
export type PluginArtifact = z.infer<typeof pluginArtifactSchema>;

export const pluginReleaseSchema = z.object({
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  artifactUrl: z.url(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  testedPlatformVersions: z.array(z.string().regex(/^\d+\.\d+\.\d+$/)),
  testedNodeMajors: z.array(z.number().int().positive()),
  testedPostgresMajors: z.array(z.number().int().positive()),
  testedDeployments: z.array(z.enum(['native', 'docker-compose'])),
  compatibilityReportUrl: z.url().optional(),
});

export const pluginCompatibilityResultSchema = z.object({
  pluginId: z.string().regex(/^[a-z][a-z0-9-]{1,62}$/),
  pluginVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  platformVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  nodeMajor: z.number().int().positive(),
  postgresMajor: z.number().int().positive(),
  deployment: z.enum(['native', 'docker-compose']),
  result: z.enum(['passed', 'failed']),
  runUrl: z.url(),
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  testedAt: z.iso.datetime(),
});

export const pluginCompatibilityReportSchema = z.object({
  schemaVersion: z.literal(1),
  results: z.array(pluginCompatibilityResultSchema),
});

export const pluginRegistryEntrySchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{1,62}$/),
  name: z.string().min(1).max(120),
  description: z.string().max(2000),
  publisher: z.string().min(1).max(120),
  repository: z.url(),
  capabilities: z.array(pluginCapabilitySchema),
  releases: z.array(pluginReleaseSchema),
});
export const pluginRegistrySchema = z.object({
  schemaVersion: z.literal(1),
  updatedAt: z.iso.datetime(),
  plugins: z.array(pluginRegistryEntrySchema),
});
export type PluginRegistry = z.infer<typeof pluginRegistrySchema>;

export const pluginInfoSchema = z.object({
  id: z.string(),
  name: z.string(),
  version: z.string(),
  description: z.string(),
  capabilities: z.array(pluginCapabilitySchema),
  entities: z.array(z.string()).nullable(),
  enabled: z.boolean(),
});
export type PluginInfo = z.infer<typeof pluginInfoSchema>;

// ---------------------------------------------------------------------------
// Runtime API offered to plugin modules
// ---------------------------------------------------------------------------

export const BEFORE_HOOKS = ['record.beforeCreate', 'record.beforeUpdate'] as const;
export const AFTER_HOOKS = [
  'record.afterCreate',
  'record.afterUpdate',
  'record.afterDelete',
] as const;
export type BeforeHook = (typeof BEFORE_HOOKS)[number];
export type AfterHook = (typeof AFTER_HOOKS)[number];
export type PluginHook = BeforeHook | AfterHook;

export interface BeforeHookPayload {
  tenantId: string;
  entity: string;
  /** Keys of the entity's fields (empty values are absent from `data`). */
  fields: readonly string[];
  /** Record data after the requested changes. */
  data: Readonly<Record<string, unknown>>;
  /** Stored data before the change (updates only). */
  previous: Readonly<Record<string, unknown>> | null;
}

export interface AfterHookPayload {
  tenantId: string;
  entity: string;
  recordId: string;
  data: Readonly<Record<string, unknown>>;
}

/** Before-hooks may return field changes; they are validated like user input. */
export type BeforeHookHandler = (
  payload: BeforeHookPayload,
) => Record<string, unknown> | void | Promise<Record<string, unknown> | void>;
export type AfterHookHandler = (payload: AfterHookPayload) => void | Promise<void>;

export interface PluginApi {
  on(event: BeforeHook, handler: BeforeHookHandler): void;
  on(event: AfterHook, handler: AfterHookHandler): void;
  log(message: string): void;
}

/** Shape of a plugin module. */
export interface PluginModule {
  register(api: PluginApi): void;
}
