import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, lstat, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';

const report = JSON.parse(await readFile('release-compatibility.json', 'utf8'));
const manifestPath = 'plugins/cms-publishing/plugin.json';
const plugin = JSON.parse(await readFile(manifestPath, 'utf8'));
const tag = process.env.GITHUB_REF_NAME;
const repository = process.env.GITHUB_REPOSITORY;
if (!tag || !repository || tag !== `v${report.platformVersion}`) {
  throw new Error('Release tag/repository does not match the compatibility report.');
}

async function walk(root, current = root) {
  const files = [];
  for (const entry of await readdir(current, { withFileTypes: true })) {
    const path = join(current, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Plugin release may not include symlinks: ${path}`);
    if (entry.isDirectory()) files.push(...(await walk(root, path)));
    else if (entry.isFile()) files.push(path);
  }
  return files.sort();
}

const pluginRoot = resolve('plugins/cms-publishing');
const directoryInfo = await lstat(pluginRoot);
if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink()) {
  throw new Error('First-party plugin must be a real directory.');
}
const files = {};
for (const path of await walk(pluginRoot)) {
  files[relative(pluginRoot, path).split('\\').join('/')] = (await readFile(path)).toString(
    'base64',
  );
}
const artifactBytes = Buffer.from(
  `${JSON.stringify({ schemaVersion: 1, manifest: plugin, files }, null, 2)}\n`,
);
const sha256 = createHash('sha256').update(artifactBytes).digest('hex');

const evidence = report.pluginCompatibilityEvidence.results.filter(
  (result) =>
    result.pluginId === plugin.id &&
    result.pluginVersion === plugin.version &&
    result.platformVersion === report.platformVersion &&
    result.result === 'passed',
);
if (evidence.length === 0) throw new Error(`No passing compatibility evidence for ${plugin.id}.`);
const artifactName = `${plugin.id}.json`;
const releaseUrl = `https://github.com/${repository}/releases/download/${tag}`;
const registryPath = 'packages/cli/plugin-registry.json';
let registry = JSON.parse(await readFile(registryPath, 'utf8'));
try {
  const latest = await fetch(
    'https://github.com/byterings/byteringscms/releases/latest/download/plugin-registry.json',
    { signal: AbortSignal.timeout(8000) },
  );
  if (latest.ok) registry = await latest.json();
} catch {
  // A first release has no prior published catalog; use the checked-in catalog.
}

const entry = registry.plugins.find((candidate) => candidate.id === plugin.id);
if (!entry) throw new Error(`Plugin ${plugin.id} is missing from the catalog.`);
const prior = entry.releases.find((candidate) => candidate.version === plugin.version);
if (prior && prior.sha256 !== sha256) {
  throw new Error(`${plugin.id}@${plugin.version} changed bytes without a version bump.`);
}
const tested = {
  version: plugin.version,
  artifactUrl: `${releaseUrl}/${artifactName}`,
  sha256,
  testedPlatformVersions: [...new Set(evidence.map((result) => result.platformVersion))],
  testedNodeMajors: [...new Set(evidence.map((result) => result.nodeMajor))],
  testedPostgresMajors: [...new Set(evidence.map((result) => result.postgresMajor))],
  testedDeployments: [...new Set(evidence.map((result) => result.deployment))],
  compatibilityReportUrl: `${releaseUrl}/release-compatibility.json`,
};
entry.releases = [
  ...entry.releases.filter((candidate) => candidate.version !== plugin.version),
  tested,
].sort((left, right) => right.version.localeCompare(left.version, undefined, { numeric: true }));
registry.updatedAt = new Date().toISOString();

await mkdir('release-assets', { recursive: true });
await writeFile(`release-assets/${artifactName}`, artifactBytes, { flag: 'wx' });
await writeFile('release-assets/plugin-registry.json', `${JSON.stringify(registry, null, 2)}\n`, {
  flag: 'wx',
});
await writeFile(
  'release-assets/release-compatibility.json',
  `${JSON.stringify(report, null, 2)}\n`,
  {
    flag: 'wx',
  },
);
console.log(
  `Built ${artifactName} with SHA-256 ${sha256} and ${evidence.length} passing test result(s).`,
);
