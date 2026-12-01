import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';

const packages = [
  ['@bytecontent/contracts', 'packages/contracts/package.json'],
  ['@bytecontent/sdk', 'packages/sdk/package.json'],
  ['@bytecontent/cli', 'packages/cli/package.json'],
  ['create-bytecontent', 'packages/create-bytecontent/package.json'],
];

for (const [name, path] of packages) {
  const { version } = JSON.parse(await readFile(path, 'utf8'));
  const existing = spawnSync('npm', ['view', `${name}@${version}`, 'version'], {
    encoding: 'utf8',
  });
  if (existing.status === 0 && existing.stdout.trim() === version) {
    console.log(`${name}@${version} already published; skipping.`);
    continue;
  }
  if (existing.status !== 0 && !/E404|404 Not Found/i.test(existing.stderr)) {
    throw new Error(`Could not check npm for ${name}@${version}: ${existing.stderr.trim()}`);
  }
  const published = spawnSync(
    'pnpm',
    ['--filter', name, 'publish', '--access', 'public', '--no-git-checks'],
    { stdio: 'inherit' },
  );
  if (published.status !== 0) throw new Error(`Failed to publish ${name}@${version}.`);
}
