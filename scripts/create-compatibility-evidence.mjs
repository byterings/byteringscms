import { readFile, writeFile } from 'node:fs/promises';

const manifest = JSON.parse(await readFile('packages/cli/release-support.json', 'utf8'));
const nodeMajor = Number(process.env.COMPAT_NODE_MAJOR);
const postgresMajor = Number(process.env.COMPAT_POSTGRES_MAJOR);
const deployment = process.env.COMPAT_DEPLOYMENT;
const tag = process.env.GITHUB_REF_NAME;

if (tag !== `v${manifest.platformVersion}`) {
  throw new Error(`Release tag ${tag} does not match platform version ${manifest.platformVersion}`);
}
const minimumNodeMajor =
  manifest.support.node.minimumMajorVersion ??
  Math.min(...manifest.support.node.supportedMajorVersions);
const testedNodeMajors =
  deployment === 'docker-compose'
    ? manifest.support.node.supportedMajorVersions
    : (manifest.support.node.testedMajorVersions ?? manifest.support.node.supportedMajorVersions);
if (nodeMajor < minimumNodeMajor || !testedNodeMajors.includes(nodeMajor)) {
  throw new Error(`Node.js ${nodeMajor} is not configured for ${deployment} compatibility testing`);
}
if (!manifest.support.postgres.supportedMajorVersions.includes(postgresMajor)) {
  throw new Error(`PostgreSQL ${postgresMajor} is not declared as supported`);
}
if (!manifest.support.deployments.includes(deployment)) {
  throw new Error(`Deployment ${deployment} is not declared as supported`);
}

const result = {
  nodeMajor,
  postgresMajor,
  deployment,
  result: 'passed',
  runUrl: `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`,
  commit: process.env.GITHUB_SHA,
  testedAt: new Date().toISOString(),
};
const file = `compatibility-${deployment}-node${nodeMajor}-postgres${postgresMajor}.json`;
await writeFile(file, `${JSON.stringify(result, null, 2)}\n`, { flag: 'wx' });
console.log(`Wrote ${file}`);
