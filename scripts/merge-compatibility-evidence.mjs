import { readdir, readFile, writeFile } from 'node:fs/promises';

const manifest = JSON.parse(await readFile('packages/cli/release-support.json', 'utf8'));
const files = (await readdir('release-evidence')).filter((name) => name.endsWith('.json'));
const results = await Promise.all(
  files.map(async (name) => JSON.parse(await readFile(`release-evidence/${name}`, 'utf8'))),
);

for (const nodeMajor of manifest.support.node.supportedMajorVersions) {
  for (const postgresMajor of manifest.support.postgres.supportedMajorVersions) {
    for (const deployment of manifest.support.deployments) {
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

const report = {
  ...manifest,
  compatibilityEvidence: { results },
};
await writeFile('release-compatibility.json', `${JSON.stringify(report, null, 2)}\n`, {
  flag: 'wx',
});
console.log(`Wrote release-compatibility.json with ${results.length} tested combinations`);
