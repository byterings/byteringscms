import { describe, expect, it } from 'vitest';
import { releaseSupportSchema } from '@byterings-dev/contracts';
import { hasDockerCompatibility } from './updater';

const manifest = releaseSupportSchema.parse({
  schemaVersion: 1,
  platformVersion: '1.2.3',
  cliVersion: '1.2.3',
  sdkVersion: '1.2.3',
  contractsVersion: '1.2.3',
  support: {
    node: { supportedMajorVersions: [24] },
    postgres: { supportedMajorVersions: [17] },
    deployments: ['docker-compose'],
    api: 'v1',
  },
  compatibilityEvidence: {
    results: [
      {
        nodeMajor: 24,
        postgresMajor: 17,
        deployment: 'docker-compose',
        result: 'passed',
        runUrl: 'https://github.com/byterings/byteringscms/actions/runs/1',
        commit: 'a'.repeat(40),
        testedAt: '2026-12-01T00:00:00.000Z',
      },
    ],
  },
  pluginCompatibilityEvidence: { results: [] },
});

describe('Docker release gating', () => {
  it('requires a matching platform version and passing supported Docker evidence', () => {
    expect(hasDockerCompatibility(manifest, '1.2.3')).toBe(true);
    expect(hasDockerCompatibility(manifest, '1.2.4')).toBe(false);
    const unsupported = releaseSupportSchema.parse({
      ...manifest,
      support: { ...manifest.support, postgres: { supportedMajorVersions: [16] } },
    });
    expect(hasDockerCompatibility(unsupported, '1.2.3')).toBe(false);
  });
});
