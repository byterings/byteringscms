import { readFile, writeFile } from 'node:fs/promises';

const manifest = JSON.parse(await readFile('packages/cli/release-support.json', 'utf8'));
const plugin = JSON.parse(await readFile('plugins/cms-publishing/plugin.json', 'utf8'));
const platformVersion = process.env.GITHUB_REF_NAME?.replace(/^v/, '');
const nodeMajor = Number(process.env.COMPAT_NODE_MAJOR);
const postgresMajor = Number(process.env.COMPAT_POSTGRES_MAJOR);
const deployment = process.env.COMPAT_DEPLOYMENT;

if (platformVersion !== manifest.platformVersion) {
  throw new Error(
    `Plugin evidence platform ${platformVersion} does not match ${manifest.platformVersion}`,
  );
}
if (plugin.id !== 'cms-publishing') throw new Error('Unexpected first-party plugin manifest.');

const evidence = {
  pluginId: plugin.id,
  pluginVersion: plugin.version,
  platformVersion,
  nodeMajor,
  postgresMajor,
  deployment,
  result: 'passed',
  runUrl: `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`,
  commit: process.env.GITHUB_SHA,
  testedAt: new Date().toISOString(),
};
const file = `plugin-compatibility-${deployment}-node${nodeMajor}-postgres${postgresMajor}.json`;
await writeFile(file, `${JSON.stringify(evidence, null, 2)}\n`, { flag: 'wx' });
console.log(`Wrote ${file} for ${plugin.id}@${plugin.version}`);
