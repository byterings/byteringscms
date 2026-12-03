import { describe, expect, it } from 'vitest';
import { releaseSupportSchema } from '@byterings-dev/contracts';
import {
  installationTarget,
  postgresMajorFromVersionNumber,
  verifyPluginReleaseEvidence,
} from './marketplace-install';

const target = {
  platformVersion: '1.2.3',
  nodeMajor: 24,
  postgresMajor: 17,
  deployment: 'docker-compose' as const,
};

const report = releaseSupportSchema.parse({
  schemaVersion: 1,
  platformVersion: target.platformVersion,
  cliVersion: '1.2.3',
  sdkVersion: '1.2.3',
  contractsVersion: '1.2.3',
  support: {
    node: { minimumMajorVersion: 24, supportedMajorVersions: [24, 25] },
    postgres: { supportedMajorVersions: [17] },
    deployments: ['native', 'docker-compose'],
    api: 'v1',
  },
  compatibilityEvidence: { results: [] },
  pluginCompatibilityEvidence: {
    results: [
      {
        pluginId: 'cms-publishing',
        pluginVersion: '1.0.0',
        platformVersion: target.platformVersion,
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
});

describe('marketplace compatibility report gate', () => {
  it('accepts newer Node majors while using exact evidence for the target deployment', () => {
    expect(
      installationTarget(report, target.platformVersion, 'native', 'v26.0.0', 17).nodeMajor,
    ).toBe(26);
    expect(() =>
      installationTarget(report, target.platformVersion, 'native', 'v23.0.0', 17),
    ).toThrow(/requires 24\+/);
    expect(
      installationTarget(report, target.platformVersion, 'docker-compose', 'v26.0.0', 17).nodeMajor,
    ).toBe(24);
  });

  it('parses the server version number returned by PostgreSQL', () => {
    expect(postgresMajorFromVersionNumber('170004')).toBe(17);
    expect(() => postgresMajorFromVersionNumber('17.4')).toThrow();
  });

  it('requires exact plugin, platform, runtime, database, and deployment evidence', () => {
    expect(verifyPluginReleaseEvidence(report, 'cms-publishing', '1.0.0', target)).toBe(true);
    expect(verifyPluginReleaseEvidence(report, 'cms-publishing', '1.0.1', target)).toBe(false);
    expect(
      verifyPluginReleaseEvidence(report, 'cms-publishing', '1.0.0', {
        ...target,
        deployment: 'native',
      }),
    ).toBe(false);
  });
});
