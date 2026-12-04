import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadReleaseSupport } from './lifecycle';
import { installLocalPlugin, listLockedPlugins, verifyLockedPlugins } from './plugins';

const roots: string[] = [];

async function tempDir(prefix: string): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), prefix));
  roots.push(path);
  return path;
}

async function createPlugin(
  path: string,
  version: string,
  message: string,
  extra: Record<string, unknown> = {},
): Promise<void> {
  await mkdir(path, { recursive: true });
  await writeFile(
    join(path, 'plugin.json'),
    JSON.stringify({
      id: 'my-plugin',
      name: 'My plugin',
      version,
      capabilities: ['records:observe'],
      ...extra,
    }),
  );
  await writeFile(join(path, 'index.js'), `exports.register = () => ${JSON.stringify(message)};\n`);
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

describe('trusted local plugin lifecycle', () => {
  it('requires explicit trust confirmation and records a digest pin', async () => {
    const root = await tempDir('bytecontent-plugin-root-');
    const source = await tempDir('bytecontent-plugin-source-');
    await mkdir(join(root, 'plugins'));
    await createPlugin(source, '1.0.0', 'first');
    const confirm = vi.fn().mockResolvedValue(true);

    await installLocalPlugin(root, source, false, confirm);

    expect(confirm).toHaveBeenCalledOnce();
    expect(await readFile(join(root, 'plugins', 'my-plugin', 'index.js'), 'utf8')).toContain(
      'first',
    );
    expect((await listLockedPlugins(root)).plugins['my-plugin']).toMatchObject({
      version: '1.0.0',
      sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect((await stat(join(root, '.bytecontent', 'plugins.lock.json'))).mode & 0o777).toBe(0o644);
  });

  it('atomically replaces an installed plugin when the reviewed version changes', async () => {
    const root = await tempDir('bytecontent-plugin-root-');
    const first = await tempDir('bytecontent-plugin-v1-');
    const second = await tempDir('bytecontent-plugin-v2-');
    await mkdir(join(root, 'plugins'));
    await createPlugin(first, '1.0.0', 'first');
    await createPlugin(second, '1.1.0', 'updated');
    await installLocalPlugin(root, first, false, async () => true);
    const before = (await listLockedPlugins(root)).plugins['my-plugin']!.sha256;

    await installLocalPlugin(root, second, true, async () => true);

    expect((await listLockedPlugins(root)).plugins['my-plugin']?.version).toBe('1.1.0');
    expect((await listLockedPlugins(root)).plugins['my-plugin']?.sha256).not.toBe(before);
    expect(await readFile(join(root, 'plugins', 'my-plugin', 'index.js'), 'utf8')).toContain(
      'updated',
    );
  });

  it('leaves files untouched when trust confirmation is declined', async () => {
    const root = await tempDir('bytecontent-plugin-root-');
    const source = await tempDir('bytecontent-plugin-source-');
    await mkdir(join(root, 'plugins'));
    await createPlugin(source, '1.0.0', 'first');

    await installLocalPlugin(root, source, false, async () => false);

    expect((await listLockedPlugins(root)).plugins).toEqual({});
  });

  it('detects local edits after installation', async () => {
    const root = await tempDir('bytecontent-plugin-root-');
    const source = await tempDir('bytecontent-plugin-source-');
    await mkdir(join(root, 'plugins'));
    await createPlugin(source, '1.0.0', 'first');
    await installLocalPlugin(root, source, false, async () => true);
    await writeFile(join(root, 'plugins', 'my-plugin', 'index.js'), 'exports.register = () => {};');

    expect(await verifyLockedPlugins(root)).toMatchObject([{ id: 'my-plugin', valid: false }]);
  });

  it('rejects incompatible platform ranges and dependencies the installer cannot resolve', async () => {
    const root = await tempDir('bytecontent-plugin-root-');
    const source = await tempDir('bytecontent-plugin-source-');
    await mkdir(join(root, 'plugins'));
    await createPlugin(source, '1.0.0', 'first', { platform: { minVersion: '0.2.0' } });
    const support = await loadReleaseSupport();
    await expect(installLocalPlugin(root, source, false, async () => true)).rejects.toThrow(
      `not ${support.platformVersion}`,
    );
    await rm(source, { recursive: true, force: true });
    await createPlugin(source, '1.0.0', 'first', { dependencies: { 'some-package': '1.0.0' } });
    await expect(installLocalPlugin(root, source, false, async () => true)).rejects.toThrow(
      'dependency installation is not supported',
    );
  });
});
