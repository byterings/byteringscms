import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pluginRegistrySchema, type PluginRegistry } from '@bytecontent/contracts';

const registryPath = join(__dirname, '..', 'plugin-registry.json');

export async function loadPluginRegistry(): Promise<PluginRegistry> {
  return pluginRegistrySchema.parse(JSON.parse(await readFile(registryPath, 'utf8')));
}

export function searchPlugins(registry: PluginRegistry, query = ''): PluginRegistry['plugins'] {
  const needle = query.trim().toLocaleLowerCase();
  return registry.plugins.filter((plugin) =>
    `${plugin.id} ${plugin.name} ${plugin.description} ${plugin.publisher}`
      .toLocaleLowerCase()
      .includes(needle),
  );
}

export function formatPlugin(plugin: PluginRegistry['plugins'][number]): string {
  const lines = [
    `${plugin.name} (${plugin.id})`,
    `Publisher: ${plugin.publisher}`,
    `Capabilities: ${plugin.capabilities.join(', ') || 'none'}`,
    plugin.description,
    `Repository: ${plugin.repository}`,
  ];
  if (plugin.releases.length === 0) {
    lines.push('Releases: none published; no tested compatibility claim is available.');
  } else {
    lines.push('Releases:');
    for (const release of plugin.releases) {
      lines.push(
        `  ${release.version} | SHA-256 ${release.sha256} | tested platform ${release.testedPlatformVersions.join(', ') || 'none'} | Node ${release.testedNodeMajors.join(', ') || 'none'}`,
      );
      if (release.compatibilityReportUrl)
        lines.push(`    Compatibility report: ${release.compatibilityReportUrl}`);
    }
  }
  return lines.join('\n');
}

export function verifyPluginPlatform(
  plugin: PluginRegistry['plugins'][number],
  releaseVersion: string,
  platformVersion: string,
): boolean {
  return Boolean(
    plugin.releases.find(
      (release) =>
        release.version === releaseVersion &&
        release.testedPlatformVersions.includes(platformVersion),
    ),
  );
}
