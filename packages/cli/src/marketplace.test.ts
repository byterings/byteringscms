import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { pluginRegistrySchema } from '@byterings-dev/contracts';
import {
  decodePluginArtifact,
  formatPlugin,
  loadBundledPluginRegistry,
  materializePluginArtifact,
  selectCompatiblePluginRelease,
  searchPlugins,
  selectPluginRelease,
  verifyPluginPlatform,
} from './marketplace';

describe('static plugin marketplace catalog', () => {
  it('loads and searches the versioned catalog', async () => {
    const registry = await loadBundledPluginRegistry();
    expect(registry.schemaVersion).toBe(1);
    expect(searchPlugins(registry, 'publishing').map((plugin) => plugin.id)).toEqual([
      'cms-publishing',
    ]);
  });

  it('does not claim compatibility for a listing without tested releases', async () => {
    const registry = await loadBundledPluginRegistry();
    const plugin = registry.plugins[0]!;
    expect(verifyPluginPlatform(plugin, '1.0.0', '0.1.0')).toBe(false);
    expect(formatPlugin(plugin)).toContain('no tested compatibility claim');
  });

  it('selects the newest compatible release and honors explicit version pins', () => {
    const registry = pluginRegistrySchema.parse({
      schemaVersion: 1,
      updatedAt: '2026-12-01T00:00:00.000Z',
      plugins: [
        {
          id: 'sample-plugin',
          name: 'Sample',
          description: '',
          publisher: 'Example',
          repository: 'https://example.com/sample',
          capabilities: ['records:observe'],
          releases: [
            {
              version: '1.2.0',
              artifactUrl: 'https://example.com/1.2.0.json',
              sha256: 'a'.repeat(64),
              testedPlatformVersions: ['0.1.0'],
              testedNodeMajors: [24],
              testedPostgresMajors: [17],
              testedDeployments: ['native'],
            },
            {
              version: '1.10.0',
              artifactUrl: 'https://example.com/1.10.0.json',
              sha256: 'b'.repeat(64),
              testedPlatformVersions: ['0.1.0'],
              testedNodeMajors: [24],
              testedPostgresMajors: [17],
              testedDeployments: ['native'],
            },
          ],
        },
      ],
    });
    const plugin = registry.plugins[0]!;
    expect(selectPluginRelease(plugin).version).toBe('1.10.0');
    expect(selectPluginRelease(plugin, '1.2.0').version).toBe('1.2.0');
    expect(
      selectCompatiblePluginRelease(plugin, {
        platformVersion: '0.1.0',
        nodeMajor: 24,
        postgresMajor: 17,
        deployment: 'native',
      }).version,
    ).toBe('1.10.0');
    expect(() =>
      selectCompatiblePluginRelease(plugin, {
        platformVersion: '0.1.0',
        nodeMajor: 24,
        postgresMajor: 16,
        deployment: 'native',
      }),
    ).toThrow('No published');
  });

  it('verifies and materializes digest-pinned artifacts without unsafe paths', async () => {
    const pluginJson = JSON.stringify({
      id: 'sample-plugin',
      name: 'Sample',
      version: '1.0.0',
      capabilities: ['records:observe'],
    });
    const bytes = Buffer.from(
      JSON.stringify({
        schemaVersion: 1,
        manifest: JSON.parse(pluginJson),
        files: {
          'plugin.json': Buffer.from(pluginJson).toString('base64'),
          'index.js': Buffer.from('exports.register = () => {};').toString('base64'),
        },
      }),
    );
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const decoded = decodePluginArtifact(bytes, sha256, 'sample-plugin', '1.0.0');
    expect(decoded.files.map((file) => file.path).sort()).toEqual(['index.js', 'plugin.json']);
    const materialized = await materializePluginArtifact(bytes, sha256, 'sample-plugin', '1.0.0');
    expect(materialized.path).toBeTruthy();
    await materialized.cleanup();
    expect(() => decodePluginArtifact(bytes, '0'.repeat(64), 'sample-plugin', '1.0.0')).toThrow(
      'SHA-256 mismatch',
    );
    const unsafe = JSON.parse(bytes.toString());
    unsafe.files['../escape'] = Buffer.from('bad').toString('base64');
    const unsafeBytes = Buffer.from(JSON.stringify(unsafe));
    const unsafeHash = createHash('sha256').update(unsafeBytes).digest('hex');
    expect(() => decodePluginArtifact(unsafeBytes, unsafeHash, 'sample-plugin', '1.0.0')).toThrow(
      'Unsafe path',
    );
  });
});
