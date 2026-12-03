import { z } from 'zod';
import { pluginCompatibilityResultSchema } from './plugins';

export const compatibilityResultSchema = z.object({
  nodeMajor: z.number().int().positive(),
  postgresMajor: z.number().int().positive(),
  deployment: z.enum(['native', 'docker-compose']),
  result: z.enum(['passed', 'failed']),
  runUrl: z.url(),
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  testedAt: z.iso.datetime(),
});

export const releaseSupportSchema = z.object({
  schemaVersion: z.literal(1),
  platformVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  cliVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  sdkVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  contractsVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  support: z.object({
    node: z.object({
      // minimumMajorVersion is the open-ended CLI/installer engine floor.
      // supportedMajorVersions lists platform runtime majors. testedMajorVersions
      // lists exact native/CLI majors tested. Older reports may omit both fields.
      minimumMajorVersion: z.number().int().positive().optional(),
      supportedMajorVersions: z.array(z.number().int().positive()).min(1),
      testedMajorVersions: z.array(z.number().int().positive()).min(1).optional(),
    }),
    postgres: z.object({ supportedMajorVersions: z.array(z.number().int().positive()).min(1) }),
    deployments: z.array(z.enum(['native', 'docker-compose'])).min(1),
    api: z.string().min(1),
  }),
  compatibilityEvidence: z.object({ results: z.array(compatibilityResultSchema) }),
  pluginCompatibilityEvidence: z.object({
    results: z.array(pluginCompatibilityResultSchema),
  }),
});

export type CompatibilityResult = z.infer<typeof compatibilityResultSchema>;
export type ReleaseSupport = z.infer<typeof releaseSupportSchema>;
