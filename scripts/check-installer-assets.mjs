import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const files = [
  ['docker-compose.prod.yml', 'packages/create-bytecontent/templates/docker-compose.prod.yml'],
  ['docker-compose.local.yml', 'packages/create-bytecontent/templates/docker-compose.local.yml'],
  ['.env.production.example', 'packages/create-bytecontent/templates/.env.production.example'],
  ['.env.local.example', 'packages/create-bytecontent/templates/.env.local.example'],
  [
    'infrastructure/docker/Caddyfile',
    'packages/create-bytecontent/templates/infrastructure/docker/Caddyfile',
  ],
  [
    'infrastructure/docker/postgres/init-prod/01-app-role.sh',
    'packages/create-bytecontent/templates/infrastructure/docker/postgres/init-prod/01-app-role.sh',
  ],
  [
    'plugins/cms-publishing/plugin.json',
    'packages/create-bytecontent/templates/plugins/cms-publishing/plugin.json',
  ],
  [
    'plugins/cms-publishing/index.js',
    'packages/create-bytecontent/templates/plugins/cms-publishing/index.js',
  ],
];

for (const [source, template] of files) {
  assert.equal(
    await readFile(template, 'utf8'),
    await readFile(source, 'utf8'),
    `${template} is stale`,
  );
}
console.log(`Verified ${files.length} standalone installer assets.`);
