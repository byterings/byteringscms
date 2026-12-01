import { describe, expect, it } from 'vitest';
import {
  formatPlugin,
  loadPluginRegistry,
  searchPlugins,
  verifyPluginPlatform,
} from './marketplace';

describe('static plugin marketplace catalog', () => {
  it('loads and searches the versioned catalog', async () => {
    const registry = await loadPluginRegistry();
    expect(registry.schemaVersion).toBe(1);
    expect(searchPlugins(registry, 'publishing').map((plugin) => plugin.id)).toEqual([
      'cms-publishing',
    ]);
  });

  it('does not claim compatibility for a listing without tested releases', async () => {
    const registry = await loadPluginRegistry();
    const plugin = registry.plugins[0]!;
    expect(verifyPluginPlatform(plugin, '1.0.0', '0.1.0')).toBe(false);
    expect(formatPlugin(plugin)).toContain('no tested compatibility claim');
  });
});
