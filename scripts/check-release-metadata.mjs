import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  pluginRegistrySchema,
  releaseSupportSchema,
} = require('../packages/contracts/dist/index.js');
const [releasePath, registryPath] = process.argv.slice(2);
if (!releasePath || !registryPath) {
  throw new Error(
    'Usage: node scripts/check-release-metadata.mjs <release-report.json> <plugin-registry.json>',
  );
}
pluginRegistrySchema.parse(JSON.parse(await readFile(registryPath, 'utf8')));
releaseSupportSchema.parse(JSON.parse(await readFile(releasePath, 'utf8')));
console.log('Release report and plugin registry match the shared contracts.');
