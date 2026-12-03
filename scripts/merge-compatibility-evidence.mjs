import { readdir, readFile, writeFile } from 'node:fs/promises';

const manifest = JSON.parse(await readFile('packages/cli/release-support.json', 'utf8'));
const files = (await readdir('release-evidence')).filter((name) => name.endsWith('.json'));
const documents = await Promise.all(
  files.map(async (name) => ({
    name,
    value: JSON.parse(await readFile(`release-evidence/${name}`, 'utf8')),
  })),
);
const results = documents
  .filter(({ name }) => name.startsWith('compatibility-'))
  .map(({ value }) => value);
const pluginResults = documents
  .filter(({ name }) => name.startsWith('plugin-compatibility-'))
  .map(({ value }) => value);

for (const deployment of manifest.support.deployments) {
  const nodeMajors =
    deployment === 'docker-compose'
      ? manifest.support.node.supportedMajorVersions
      : (manifest.support.node.testedMajorVersions ?? manifest.support.node.supportedMajorVersions);
  for (const nodeMajor of nodeMajors) {
    for (const postgresMajor of manifest.support.postgres.supportedMajorVersions) {
      const tested = results.some(
        (result) =>
          result.nodeMajor === nodeMajor &&
          result.postgresMajor === postgresMajor &&
          result.deployment === deployment &&
          result.result === 'passed',
      );
      if (!tested) {
        throw new Error(
          `Missing passing release test for Node.js ${nodeMajor}, PostgreSQL ${postgresMajor}, ${deployment}`,
        );
      }
    }
  }
}

for (const deployment of manifest.support.deployments) {
  const nodeMajors =
    deployment === 'docker-compose'
      ? manifest.support.node.supportedMajorVersions
      : (manifest.support.node.testedMajorVersions ?? manifest.support.node.supportedMajorVersions);
  for (const nodeMajor of nodeMajors) {
    for (const postgresMajor of manifest.support.postgres.supportedMajorVersions) {
      const tested = pluginResults.some(
        (result) =>
          result.pluginId === 'cms-publishing' &&
          result.platformVersion === manifest.platformVersion &&
          result.nodeMajor === nodeMajor &&
          result.postgresMajor === postgresMajor &&
          result.deployment === deployment &&
          result.result === 'passed',
      );
      if (!tested) {
        throw new Error(
          `Missing passing cms-publishing plugin test for Node.js ${nodeMajor}, PostgreSQL ${postgresMajor}, ${deployment}`,
        );
      }
    }
  }
}

const report = {
  ...manifest,
  compatibilityEvidence: { results },
  pluginCompatibilityEvidence: { results: pluginResults },
};
await writeFile('release-compatibility.json', `${JSON.stringify(report, null, 2)}\n`, {
  flag: 'wx',
});
console.log(
  `Wrote release-compatibility.json with ${results.length} platform and ${pluginResults.length} plugin results`,
);
