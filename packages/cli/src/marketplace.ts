import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import {
  pluginArtifactSchema,
  pluginManifestSchema,
  pluginRegistrySchema,
  type PluginArtifact,
  type PluginRegistry,
} from '@byterings-dev/contracts';

const registryPath = join(__dirname, '..', 'plugin-registry.json');
export const LIVE_REGISTRY_URL =
  'https://github.com/byterings/byteringscms/releases/latest/download/plugin-registry.json';

export async function readLimitedResponse(
  response: Response,
  limit: number,
  label: string,
): Promise<Buffer> {
  const declaredSize = Number(response.headers.get('content-length') ?? '0');
  if (declaredSize > limit)
    throw new Error(`${label} exceeds the ${Math.floor(limit / 1024 / 1024)} MiB limit.`);
  if (!response.body) throw new Error(`${label} response has no body.`);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new Error(`${label} exceeds the ${Math.floor(limit / 1024 / 1024)} MiB limit.`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}

export async function loadBundledPluginRegistry(): Promise<PluginRegistry> {
  return pluginRegistrySchema.parse(JSON.parse(await readFile(registryPath, 'utf8')));
}

export async function loadPluginRegistry(): Promise<{ registry: PluginRegistry; source: string }> {
  try {
    const response = await fetch(LIVE_REGISTRY_URL, { signal: AbortSignal.timeout(6000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const bytes = await readLimitedResponse(response, 2 * 1024 * 1024, 'Plugin registry');
    return {
      registry: pluginRegistrySchema.parse(JSON.parse(bytes.toString('utf8'))),
      source: 'live ByteContent registry',
    };
  } catch {
    return { registry: await loadBundledPluginRegistry(), source: 'bundled offline catalog' };
  }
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
        `  ${release.version} | SHA-256 ${release.sha256} | platform ${release.testedPlatformVersions.join(', ') || 'none'} | Node ${release.testedNodeMajors.join(', ') || 'none'} | PostgreSQL ${release.testedPostgresMajors.join(', ') || 'none'} | deployments ${release.testedDeployments.join(', ') || 'none'}`,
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

function compareVersions(left: string, right: string): number {
  const a = left.split('.').map(Number);
  const b = right.split('.').map(Number);
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return (a[index] ?? 0) - (b[index] ?? 0);
  }
  return 0;
}

export function selectPluginRelease(
  plugin: PluginRegistry['plugins'][number],
  requestedVersion?: string,
): PluginRegistry['plugins'][number]['releases'][number] {
  const releases = plugin.releases
    .filter((release) => !requestedVersion || release.version === requestedVersion)
    .sort((left, right) => compareVersions(right.version, left.version));
  const release = releases[0];
  if (!release) {
    throw new Error(
      requestedVersion
        ? `No ${requestedVersion} release is published for ${plugin.id}.`
        : `No plugin releases are published for ${plugin.id}.`,
    );
  }
  return release;
}

export function selectCompatiblePluginRelease(
  plugin: PluginRegistry['plugins'][number],
  target: {
    platformVersion: string;
    nodeMajor: number;
    postgresMajor: number;
    deployment: 'native' | 'docker-compose';
  },
  requestedVersion?: string,
): PluginRegistry['plugins'][number]['releases'][number] {
  const release = plugin.releases
    .filter(
      (candidate) =>
        (!requestedVersion || candidate.version === requestedVersion) &&
        candidate.testedPlatformVersions.includes(target.platformVersion) &&
        candidate.testedNodeMajors.includes(target.nodeMajor) &&
        candidate.testedPostgresMajors.includes(target.postgresMajor) &&
        candidate.testedDeployments.includes(target.deployment),
    )
    .sort((left, right) => compareVersions(right.version, left.version))[0];
  if (!release) {
    throw new Error(
      requestedVersion
        ? `${plugin.id}@${requestedVersion} has not been tested for this installation.`
        : `No published ${plugin.id} release has been tested for this installation.`,
    );
  }
  return release;
}

export function decodePluginArtifact(
  bytes: Uint8Array,
  expectedSha256: string,
  pluginId: string,
  version: string,
): { artifact: PluginArtifact; files: Array<{ path: string; data: Buffer }> } {
  if (bytes.byteLength > 25 * 1024 * 1024)
    throw new Error('Plugin artifact exceeds the 25 MiB limit.');
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (actual !== expectedSha256) throw new Error(`Plugin artifact SHA-256 mismatch (${actual}).`);
  const artifact = pluginArtifactSchema.parse(JSON.parse(Buffer.from(bytes).toString('utf8')));
  if (artifact.manifest.id !== pluginId || artifact.manifest.version !== version) {
    throw new Error(
      'Plugin artifact identity/version does not match the selected catalog release.',
    );
  }
  const names = Object.keys(artifact.files);
  if (names.length === 0 || names.length > 1000)
    throw new Error('Plugin artifact must contain 1 to 1000 files.');
  let totalBytes = 0;
  const files = names.map((path) => {
    if (
      path.startsWith('/') ||
      path.includes('\\') ||
      path.split('/').some((part) => part === '' || part === '.' || part === '..')
    ) {
      throw new Error(`Unsafe path in plugin artifact: ${path}`);
    }
    const encoded = artifact.files[path]!;
    const data = Buffer.from(encoded, 'base64');
    if (data.toString('base64') !== encoded) throw new Error(`Invalid base64 content for ${path}.`);
    totalBytes += data.byteLength;
    return { path, data };
  });
  if (totalBytes > 25 * 1024 * 1024)
    throw new Error('Decoded plugin files exceed the 25 MiB limit.');
  const manifestFile = files.find((file) => file.path === 'plugin.json');
  if (!manifestFile) throw new Error('Plugin artifact is missing plugin.json.');
  const embeddedManifest = pluginManifestSchema.parse(
    JSON.parse(manifestFile.data.toString('utf8')),
  );
  if (
    embeddedManifest.id !== artifact.manifest.id ||
    embeddedManifest.version !== artifact.manifest.version ||
    embeddedManifest.name !== artifact.manifest.name ||
    !files.some((file) => file.path === artifact.manifest.main)
  ) {
    throw new Error('Plugin artifact files do not match its manifest or entry point.');
  }
  return { artifact, files };
}

export async function materializePluginArtifact(
  artifactBytes: Uint8Array,
  expectedSha256: string,
  pluginId: string,
  version: string,
): Promise<{ path: string; cleanup: () => Promise<void> }> {
  const decoded = decodePluginArtifact(artifactBytes, expectedSha256, pluginId, version);
  return materializeDecodedPluginArtifact(decoded);
}

export async function materializeDecodedPluginArtifact(
  decoded: ReturnType<typeof decodePluginArtifact>,
): Promise<{ path: string; cleanup: () => Promise<void> }> {
  const path = await mkdtemp(join(tmpdir(), 'bytecontent-marketplace-plugin-'));
  try {
    for (const file of decoded.files) {
      const destination = resolve(path, ...file.path.split('/'));
      if (!destination.startsWith(path + sep))
        throw new Error(`Unsafe plugin artifact path ${file.path}.`);
      await mkdir(dirname(destination), { recursive: true });
      await writeFile(destination, file.data, { flag: 'wx', mode: 0o644 });
    }
  } catch (error) {
    await rm(path, { recursive: true, force: true });
    throw error;
  }
  return { path, cleanup: () => rm(path, { recursive: true, force: true }) };
}

export async function fetchPluginArtifact(url: string): Promise<Buffer> {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:') throw new Error('Plugin artifact URLs must use HTTPS.');
  const response = await fetch(parsed, { signal: AbortSignal.timeout(30000) });
  if (!response.ok)
    throw new Error(`Could not download plugin artifact (HTTP ${response.status}).`);
  return readLimitedResponse(response, 25 * 1024 * 1024, 'Plugin artifact');
}
