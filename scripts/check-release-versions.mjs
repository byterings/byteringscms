import { readFile } from 'node:fs/promises';

const support = JSON.parse(await readFile('packages/cli/release-support.json', 'utf8'));
const packages = [
  ['packages/contracts/package.json', support.contractsVersion],
  ['packages/sdk/package.json', support.sdkVersion],
  ['packages/cli/package.json', support.cliVersion],
  ['packages/create-bytecontent/package.json', support.platformVersion],
];

for (const [path, expected] of packages) {
  const info = JSON.parse(await readFile(path, 'utf8'));
  if (info.version !== expected) {
    throw new Error(`${path} is ${info.version}; expected version ${expected}`);
  }
  if (info.private === true) {
    throw new Error(`${path} is marked private and cannot be published.`);
  }
  if (info.publishConfig?.access !== 'public') {
    throw new Error(`${path} must declare public npm access.`);
  }
}
for (const path of [
  'docker-compose.local.yml',
  'docker-compose.prod.yml',
  '.env.local.example',
  '.env.production.example',
]) {
  const contents = await readFile(path, 'utf8');
  if (!contents.includes(support.platformVersion)) {
    throw new Error(`${path} does not reference platform version ${support.platformVersion}.`);
  }
}
console.log(`All published package versions match ByteContent ${support.platformVersion}.`);
