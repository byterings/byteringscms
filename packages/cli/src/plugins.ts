import { createHash } from 'node:crypto';
import { randomUUID } from 'node:crypto';
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { pluginManifestSchema, type PluginManifest } from '@bytecontent/contracts';
import { loadReleaseSupport } from './lifecycle';

interface PluginLock {
  schemaVersion: 1;
  plugins: Record<string, { version: string; sha256: string; installedAt: string }>;
}

async function sourceFiles(root: string, current = root): Promise<string[]> {
  const result: string[] = [];
  for (const entry of await readdir(current, { withFileTypes: true })) {
    const path = join(current, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Plugin source may not contain symlinks: ${path}`);
    if (entry.isDirectory()) result.push(...(await sourceFiles(root, path)));
    else if (entry.isFile()) result.push(path);
    else throw new Error(`Unsupported plugin source entry: ${path}`);
  }
  return result.sort();
}

async function inspectPlugin(sourcePath: string): Promise<{
  source: string;
  manifest: PluginManifest;
  files: string[];
  sha256: string;
}> {
  const source = resolve(sourcePath);
  const sourceDetails = await lstat(source);
  if (!sourceDetails.isDirectory() || sourceDetails.isSymbolicLink()) {
    throw new Error('Plugin source must be a real directory, not a symlink.');
  }
  const files = await sourceFiles(source);
  if (!files.includes(join(source, 'plugin.json')))
    throw new Error('Plugin source has no plugin.json.');
  const parsed = pluginManifestSchema.parse(
    JSON.parse(await readFile(join(source, 'plugin.json'), 'utf8')),
  );
  const platformVersion = (await loadReleaseSupport()).platformVersion;
  if (
    (parsed.platform.minVersion &&
      compareVersions(platformVersion, parsed.platform.minVersion) < 0) ||
    (parsed.platform.maxVersion && compareVersions(platformVersion, parsed.platform.maxVersion) > 0)
  ) {
    throw new Error(
      `${parsed.id} supports platform ${parsed.platform.minVersion ?? 'any'} through ${parsed.platform.maxVersion ?? 'any'}, not ${platformVersion}.`,
    );
  }
  if (Object.keys(parsed.dependencies).length > 0) {
    throw new Error(
      'Local plugin dependency installation is not supported yet; bundle dependencies with the plugin.',
    );
  }
  if (!files.includes(join(source, parsed.main)))
    throw new Error(`Plugin entry file ${parsed.main} is missing.`);
  const hash = createHash('sha256');
  for (const file of files) {
    hash.update(relative(source, file).split(sep).join('/'));
    hash.update('\0');
    hash.update(await readFile(file));
    hash.update('\0');
  }
  return { source, manifest: parsed, files, sha256: hash.digest('hex') };
}

async function ensureRealDirectory(path: string): Promise<void> {
  await mkdir(path, { recursive: true });
  const details = await lstat(path);
  if (!details.isDirectory() || details.isSymbolicLink()) {
    throw new Error(`Refusing to use a non-directory or symlink path: ${path}`);
  }
}

function compareVersions(left: string, right: string): number {
  const a = left.split('.').map(Number);
  const b = right.split('.').map(Number);
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return (a[index] ?? 0) - (b[index] ?? 0);
  }
  return 0;
}

async function readLock(root: string): Promise<PluginLock> {
  try {
    const lock = JSON.parse(
      await readFile(join(root, '.bytecontent', 'plugins.lock.json'), 'utf8'),
    ) as PluginLock;
    if (lock.schemaVersion !== 1 || typeof lock.plugins !== 'object')
      throw new Error('invalid lock schema');
    return lock;
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
      return { schemaVersion: 1, plugins: {} };
    }
    throw new Error(
      `Plugin lock file is invalid: ${error instanceof Error ? error.message : error}`,
    );
  }
}

export async function installLocalPlugin(
  rootPath: string,
  sourcePath: string,
  update: boolean,
  confirm: (question: string) => Promise<boolean>,
): Promise<void> {
  const root = resolve(rootPath);
  const plugin = await inspectPlugin(sourcePath);
  const target = join(root, 'plugins', plugin.manifest.id);
  const lock = await readLock(root);
  const current = lock.plugins[plugin.manifest.id];
  if (update && !current) throw new Error(`${plugin.manifest.id} is not recorded as installed.`);
  if (!update && current)
    throw new Error(`${plugin.manifest.id} is already installed; use plugin:update.`);
  if (
    !(await confirm(
      `${update ? 'Update' : 'Install'} trusted server-side code ${plugin.manifest.id}@${plugin.manifest.version}? Capabilities: ${plugin.manifest.capabilities.join(', ')}. SHA-256: ${plugin.sha256}`,
    ))
  ) {
    console.log('Cancelled; no plugin files were changed.');
    return;
  }

  const suffix = randomUUID();
  const staging = join(root, 'plugins', `.staging-${plugin.manifest.id}-${suffix}`);
  const previous = join(root, 'plugins', `.previous-${plugin.manifest.id}-${suffix}`);
  await ensureRealDirectory(join(root, 'plugins'));
  let temporaryLock: string | undefined;
  await mkdir(staging, { recursive: false });
  try {
    for (const file of plugin.files) {
      const relativePath = relative(plugin.source, file);
      const destination = join(staging, relativePath);
      await mkdir(dirname(destination), { recursive: true });
      await copyFile(file, destination);
    }
    lock.plugins[plugin.manifest.id] = {
      version: plugin.manifest.version,
      sha256: plugin.sha256,
      installedAt: new Date().toISOString(),
    };
    const lockPath = join(root, '.bytecontent', 'plugins.lock.json');
    await ensureRealDirectory(dirname(lockPath));
    temporaryLock = `${lockPath}.tmp-${suffix}`;
    await writeFile(temporaryLock, `${JSON.stringify(lock, null, 2)}\n`, {
      mode: 0o600,
      flag: 'wx',
    });
    await chmod(temporaryLock, 0o600);
    let installedNew = false;
    let movedPrevious = false;
    try {
      if (current) {
        await rename(target, previous);
        movedPrevious = true;
      }
      await rename(staging, target);
      installedNew = true;
      await rename(temporaryLock, lockPath);
    } catch (error) {
      if (installedNew) await rm(target, { recursive: true, force: true });
      if (movedPrevious) await rename(previous, target);
      await rm(temporaryLock, { force: true });
      throw error;
    }
    if (current) await rm(previous, { recursive: true, force: true });
    console.log(
      `${plugin.manifest.id}@${plugin.manifest.version} recorded. Restart the API to load it.`,
    );
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    if (temporaryLock) await rm(temporaryLock, { force: true });
    throw error;
  }
}

export async function listLockedPlugins(rootPath: string): Promise<PluginLock> {
  return readLock(resolve(rootPath));
}

export async function verifyLockedPlugins(
  rootPath: string,
): Promise<Array<{ id: string; expected: string; actual: string | null; valid: boolean }>> {
  const root = resolve(rootPath);
  const lock = await readLock(root);
  return await Promise.all(
    Object.entries(lock.plugins).map(async ([id, expected]) => {
      try {
        const installed = await inspectPlugin(join(root, 'plugins', id));
        return {
          id,
          expected: expected.sha256,
          actual: installed.sha256,
          valid:
            installed.sha256 === expected.sha256 && installed.manifest.version === expected.version,
        };
      } catch {
        return { id, expected: expected.sha256, actual: null, valid: false };
      }
    }),
  );
}
