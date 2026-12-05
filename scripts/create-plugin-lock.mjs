#!/usr/bin/env node
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';

const id = process.argv[2];
if (!id || !/^[a-z][a-z0-9-]{1,62}$/.test(id)) {
  throw new Error('Usage: node scripts/create-plugin-lock.mjs <plugin-id>');
}

const root = resolve('plugins', id);
const details = await lstat(root);
if (!details.isDirectory() || details.isSymbolicLink()) {
  throw new Error(`Plugin ${id} must be a real directory.`);
}

async function walk(path) {
  const files = [];
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const full = join(path, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Plugin contains a symlink: ${full}`);
    if (entry.isDirectory()) files.push(...(await walk(full)));
    else if (entry.isFile()) files.push(full);
    else throw new Error(`Unsupported plugin file: ${full}`);
  }
  return files.sort();
}

const manifest = JSON.parse(await readFile(join(root, 'plugin.json'), 'utf8'));
if (manifest.id !== id || !/^\d+\.\d+\.\d+$/.test(manifest.version)) {
  throw new Error(`Plugin manifest does not match ${id} or has an invalid version.`);
}
const hash = createHash('sha256');
for (const file of await walk(root)) {
  hash.update(relative(root, file).split(sep).join('/'));
  hash.update('\0');
  hash.update(await readFile(file));
  hash.update('\0');
}

const lockPath = resolve('.bytecontent', 'plugins.lock.json');
await mkdir(dirname(lockPath), { recursive: true });
const directory = await lstat(dirname(lockPath));
if (!directory.isDirectory() || directory.isSymbolicLink()) {
  throw new Error('Plugin lock directory must be a real directory.');
}

let lock;
try {
  lock = JSON.parse(await readFile(lockPath, 'utf8'));
} catch (error) {
  if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
    lock = { schemaVersion: 1, plugins: {} };
  } else {
    throw error;
  }
}
if (
  !lock ||
  lock.schemaVersion !== 1 ||
  !lock.plugins ||
  typeof lock.plugins !== 'object' ||
  Array.isArray(lock.plugins)
) {
  throw new Error('Plugin lock file has an unsupported schema.');
}

const sha256 = hash.digest('hex');
const existing = lock.plugins[id];
if (existing?.version === manifest.version && existing.sha256 === sha256) {
  console.log(`Verified existing compatibility-test lock for ${id}@${manifest.version}.`);
} else {
  lock.plugins[id] = {
    version: manifest.version,
    sha256,
    installedAt: new Date().toISOString(),
  };
  const temporaryPath = `${lockPath}.tmp-${process.pid}-${randomUUID()}`;
  try {
    await writeFile(temporaryPath, `${JSON.stringify(lock, null, 2)}\n`, {
      encoding: 'utf8',
      flag: 'wx',
      mode: 0o644,
    });
    await rename(temporaryPath, lockPath);
  } catch (error) {
    await rm(temporaryPath, { force: true });
    throw error;
  }
  console.log(`Created compatibility-test lock for ${id}@${manifest.version}.`);
}
