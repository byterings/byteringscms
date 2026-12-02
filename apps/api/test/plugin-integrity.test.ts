import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  pluginDirectorySha256,
  readPluginPins,
  verifyPluginPin,
} from '../src/plugins/plugin-integrity';

const roots: string[] = [];

async function fixture(): Promise<{ root: string; plugins: string; plugin: string }> {
  const root = await mkdtemp(join(tmpdir(), 'bytecontent-plugin-integrity-'));
  roots.push(root);
  const plugins = join(root, 'plugins');
  const plugin = join(plugins, 'example');
  await mkdir(plugin, { recursive: true });
  await writeFile(join(plugin, 'plugin.json'), JSON.stringify({ id: 'example-plugin' }));
  await writeFile(join(plugin, 'index.js'), 'exports.register = () => {};');
  return { root, plugins, plugin };
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('plugin lock integrity', () => {
  it('verifies a matching pinned version and content digest', async () => {
    const { plugin } = await fixture();
    const sha256 = await pluginDirectorySha256(plugin);
    expect(
      await verifyPluginPin(plugin, 'example-plugin', '1.0.0', {
        'example-plugin': { version: '1.0.0', sha256 },
      }),
    ).toBe(true);
  });

  it('rejects a modified plugin after its lock digest was recorded', async () => {
    const { plugin } = await fixture();
    const sha256 = await pluginDirectorySha256(plugin);
    await writeFile(join(plugin, 'index.js'), 'exports.register = () => "changed";');
    expect(
      await verifyPluginPin(plugin, 'example-plugin', '1.0.0', {
        'example-plugin': { version: '1.0.0', sha256 },
      }),
    ).toBe(false);
  });

  it('reads the CLI lock format and fails on malformed lock files', async () => {
    const { root, plugins } = await fixture();
    expect(await readPluginPins(plugins)).toEqual({});
    const plugin = join(plugins, 'example');
    const sha256 = await pluginDirectorySha256(plugin);
    const metadata = join(root, '.bytecontent');
    await mkdir(metadata);
    await writeFile(
      join(metadata, 'plugins.lock.json'),
      JSON.stringify({
        schemaVersion: 1,
        plugins: { 'example-plugin': { version: '1.0.0', sha256 } },
      }),
    );
    expect(await readPluginPins(plugins)).toEqual({
      'example-plugin': { version: '1.0.0', sha256 },
    });
    await writeFile(join(metadata, 'plugins.lock.json'), '{broken');
    await expect(readPluginPins(plugins)).rejects.toThrow();
  });
});
