import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { detectDeployment, loadReleaseSupport, nodeSupportCheck } from './lifecycle';

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((dir) => rm(dir, { recursive: true })));
});

describe('lifecycle support metadata', () => {
  it('loads the schema-validated release support document', async () => {
    const metadata = await loadReleaseSupport();
    expect(metadata.support.node.supportedMajorVersions).toContain(24);
    expect(metadata.support.node.minimumMajorVersion).toBe(24);
    expect(metadata.support.node.testedMajorVersions).toEqual([24, 25]);
    expect(metadata.compatibilityEvidence.results).toEqual([]);
  });

  it('accepts every Node.js major at or above the minimum', () => {
    const support = { minimumMajorVersion: 24, supportedMajorVersions: [24, 25] };
    expect(nodeSupportCheck('v24.5.0', support).status).toBe('pass');
    expect(nodeSupportCheck('v25.0.0', support).status).toBe('pass');
    expect(nodeSupportCheck('v26.0.0', support).status).toBe('pass');
    expect(nodeSupportCheck('v23.0.0', support).status).toBe('fail');
  });

  it('continues to read older reports that only declare exact Node majors', () => {
    const legacySupport = { supportedMajorVersions: [24] };
    expect(nodeSupportCheck('v24.5.0', legacySupport).status).toBe('pass');
    expect(nodeSupportCheck('v25.0.0', legacySupport).status).toBe('fail');
  });
});

describe('detectDeployment', () => {
  it('identifies the Docker deployment checkout', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bytecontent-doctor-'));
    temporaryDirectories.push(dir);
    await writeFile(join(dir, 'docker-compose.prod.yml'), 'services: {}');
    expect(await detectDeployment(dir)).toBe('docker-compose');
  });

  it('identifies a native source checkout', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bytecontent-doctor-'));
    temporaryDirectories.push(dir);
    await writeFile(join(dir, 'pnpm-workspace.yaml'), 'packages: []');
    await mkdir(join(dir, 'apps', 'api'), { recursive: true });
    expect(await detectDeployment(dir)).toBe('native');
  });

  it('reports unrelated directories as unknown', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bytecontent-doctor-'));
    temporaryDirectories.push(dir);
    expect(await detectDeployment(dir)).toBe('unknown');
  });
});
