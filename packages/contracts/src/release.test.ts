import { describe, expect, it } from 'vitest';
import { releaseSupportSchema } from './release';

describe('releaseSupportSchema', () => {
  it('accepts support ranges and explicit test evidence', () => {
    const parsed = releaseSupportSchema.parse({
      schemaVersion: 1,
      platformVersion: '1.2.3',
      cliVersion: '1.2.3',
      sdkVersion: '1.2.3',
      contractsVersion: '1.2.3',
      support: {
        node: {
          minimumMajorVersion: 24,
          supportedMajorVersions: [24],
          testedMajorVersions: [24, 25],
        },
        postgres: { supportedMajorVersions: [17] },
        deployments: ['native', 'docker-compose'],
        api: 'v1',
      },
      compatibilityEvidence: {
        results: [
          {
            nodeMajor: 24,
            postgresMajor: 17,
            deployment: 'native',
            result: 'passed',
            runUrl: 'https://github.com/example/bytecontent/actions/runs/1',
            commit: 'a'.repeat(40),
            testedAt: '2026-12-01T00:00:00.000Z',
          },
        ],
      },
      pluginCompatibilityEvidence: { results: [] },
    });
    expect(parsed.support.node.minimumMajorVersion).toBe(24);
    expect(parsed.support.node.supportedMajorVersions).toEqual([24]);
    expect(parsed.support.node.testedMajorVersions).toEqual([24, 25]);
  });

  it('rejects evidence without a commit and test run URL', () => {
    const result = releaseSupportSchema.safeParse({
      schemaVersion: 1,
      platformVersion: '1.2.3',
      cliVersion: '1.2.3',
      sdkVersion: '1.2.3',
      contractsVersion: '1.2.3',
      support: {
        node: { supportedMajorVersions: [24] },
        postgres: { supportedMajorVersions: [17] },
        deployments: ['native'],
        api: 'v1',
      },
      compatibilityEvidence: {
        results: [{ nodeMajor: 24, postgresMajor: 17, deployment: 'native', result: 'passed' }],
      },
      pluginCompatibilityEvidence: { results: [] },
    });
    expect(result.success).toBe(false);
  });

  it('accepts legacy Node support metadata without a minimum version', () => {
    const parsed = releaseSupportSchema.safeParse({
      schemaVersion: 1,
      platformVersion: '1.2.3',
      cliVersion: '1.2.3',
      sdkVersion: '1.2.3',
      contractsVersion: '1.2.3',
      support: {
        node: { supportedMajorVersions: [24] },
        postgres: { supportedMajorVersions: [17] },
        deployments: ['native'],
        api: 'v1',
      },
      compatibilityEvidence: { results: [] },
      pluginCompatibilityEvidence: { results: [] },
    });
    expect(parsed.success).toBe(true);
  });
});
