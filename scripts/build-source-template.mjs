#!/usr/bin/env node
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createTar } from './lib/tar.mjs';

const root = resolve(import.meta.dirname, '..');
const output = join(root, 'packages/create-bytecontent/templates/source-project.tar.gz');
const includedRootFiles = new Set([
  '.dockerignore',
  '.editorconfig',
  '.prettierignore',
  '.prettierrc.json',
  'eslint.config.mjs',
  '.gitignore',
  '.npmrc',
  '.nvmrc',
  'LICENSE',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'turbo.json',
  'tsconfig.base.json',
  'docker-compose.source.yml',
]);
const includedDirectories = [
  'apps',
  'infrastructure',
  'packages',
  'plugins',
  'scripts',
  'templates',
];
const excludedDirectories = new Set([
  '.git',
  '.next',
  '.turbo',
  'build',
  'coverage',
  'dist',
  'node_modules',
  'out',
  'playwright-report',
  'test-results',
]);
const allowedEnvironmentFiles = new Set([
  '.env.example',
  '.env.local.example',
  '.env.production.example',
]);
const entries = [];
function collect(directory, relativeDirectory = '') {
  for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const relativePath = relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (!excludedDirectories.has(entry.name)) collect(join(directory, entry.name), relativePath);
      continue;
    }
    if (!entry.isFile()) continue;
    if (relativePath === 'packages/create-bytecontent/templates/source-project.tar.gz') continue;
    if (entry.name.startsWith('.env') && !allowedEnvironmentFiles.has(entry.name)) continue;
    if (entry.name.endsWith('.pem') || entry.name.endsWith('.key') || entry.name.endsWith('.log'))
      continue;
    const first = relativePath.split('/')[0];
    if (
      relativePath.includes('/')
        ? includedDirectories.includes(first)
        : includedRootFiles.has(relativePath)
    )
      entries.push(relativePath);
  }
}
for (const directory of includedDirectories) collect(join(root, directory), directory);
for (const path of includedRootFiles) {
  try {
    if (statSync(join(root, path)).isFile()) entries.push(path);
  } catch {
    // The template can be built in minimal source checkouts; required roots are validated below.
  }
}
if (!entries.includes('docker-compose.source.yml'))
  throw new Error('docker-compose.source.yml is missing from the editable source project.');

const stage = mkdtempSync(join(tmpdir(), 'bytecontent-source-'));
try {
  for (const path of entries.sort()) {
    const source = join(root, path);
    const destination = join(stage, path);
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(source, destination);
  }
  const tarPath = join(tmpdir(), `bytecontent-source-${process.pid}.tar`);
  try {
    createTar(stage, tarPath);
    writeFileSync(output, gzipSync(readFileSync(tarPath), { level: 9 }));
  } finally {
    rmSync(tarPath, { force: true });
  }
} finally {
  rmSync(stage, { recursive: true, force: true });
}

console.log(
  `Built ${output} (${(statSync(output).size / 1024 / 1024).toFixed(2)} MiB, ${entries.length} source files).`,
);
