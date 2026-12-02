import { createHash } from 'node:crypto';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';

export interface PluginPin {
  version: string;
  sha256: string;
}

interface PluginLockFile {
  schemaVersion: 1;
  plugins: Record<string, PluginPin & { installedAt?: string }>;
}

async function filesBelow(root: string, current = root): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(current, { withFileTypes: true })) {
    const path = join(current, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`plugin contains a symlink: ${path}`);
    if (entry.isDirectory()) files.push(...(await filesBelow(root, path)));
    else if (entry.isFile()) files.push(path);
    else throw new Error(`plugin contains an unsupported filesystem entry: ${path}`);
  }
  return files.sort();
}

export async function pluginDirectorySha256(pluginDir: string): Promise<string> {
  const root = resolve(pluginDir);
  const details = await lstat(root);
  if (!details.isDirectory() || details.isSymbolicLink()) {
    throw new Error('plugin directory is not a regular directory');
  }
  const hash = createHash('sha256');
  for (const file of await filesBelow(root)) {
    hash.update(relative(root, file).split(sep).join('/'));
    hash.update('\0');
    hash.update(await readFile(file));
    hash.update('\0');
  }
  return hash.digest('hex');
}

export async function readPluginPins(pluginsDir: string): Promise<Record<string, PluginPin>> {
  const lockPath = join(dirname(pluginsDir), '.bytecontent', 'plugins.lock.json');
  try {
    const value = JSON.parse(await readFile(lockPath, 'utf8')) as PluginLockFile;
    if (value.schemaVersion !== 1 || typeof value.plugins !== 'object' || value.plugins === null) {
      throw new Error('lock file has an unsupported schema');
    }
    for (const [id, pin] of Object.entries(value.plugins)) {
      if (
        !/^[a-z][a-z0-9-]{1,62}$/.test(id) ||
        !/^\d+\.\d+\.\d+$/.test(pin.version) ||
        !/^[a-f0-9]{64}$/.test(pin.sha256)
      ) {
        throw new Error(`invalid lock entry for ${id}`);
      }
    }
    return value.plugins;
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
      return {};
    }
    throw error;
  }
}

export async function verifyPluginPin(
  pluginDir: string,
  id: string,
  version: string,
  pins: Record<string, PluginPin>,
): Promise<boolean> {
  const pin = pins[id];
  if (!pin) return true;
  return pin.version === version && pin.sha256 === (await pluginDirectorySha256(pluginDir));
}
