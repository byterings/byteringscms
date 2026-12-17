// Exercises the actual installer, CLI and SDK in a fresh consumer directory.
// No command here uses an existing installation or database.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseEnv } from 'node:util';

const root = resolve(import.meta.dirname, '../..');
const work = mkdtempSync(join(tmpdir(), 'bytecontent-release-smoke-'));
const release = JSON.parse(readFileSync(join(root, 'packages/cli/release-support.json')));
const version = release.platformVersion;
const previous = '0.1.7';
const packagesOnly = process.argv.includes('--packages-only');
const serverOnly = process.argv.includes('--server-only');
const nativeOnly = process.argv.includes('--native-only');
const packed = process.argv.includes('--packed');
const localRegistry = process.env.BYTECONTENT_SMOKE_REGISTRY;
const domain = 'localhost.localdomain';
const origin = `https://${domain}`;
const ca = join(work, 'tls', 'cert.pem');
const projectId = work.slice(-6).toLowerCase();
const owner = { email: 'owner@example.test', password: 'Release smoke password 123!' };
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const projects = [];
const packageVersions = {
  '@byterings-dev/contracts': release.contractsVersion,
  '@byterings-dev/sdk': release.sdkVersion,
  '@byterings-dev/cli': release.cliVersion,
  'create-bytecontent': version,
};

function command(program, args, cwd = work, options = {}) {
  return execFileSync(program, args, { cwd, timeout: 1_200_000, stdio: 'inherit', ...options });
}

function output(program, args, cwd = work) {
  return command(program, args, cwd, {
    stdio: ['ignore', 'pipe', 'inherit'],
    encoding: 'utf8',
  }).trim();
}

function consumer(name, specs) {
  const dir = join(work, name);
  mkdirSync(dir);
  writeFileSync(join(dir, 'package.json'), '{"private":true}\n');
  command(
    'npm',
    [
      'install',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--engine-strict',
      '--prefer-online',
      ...specs,
    ],
    dir,
  );
  return dir;
}

function binary(dir, name) {
  return join(dir, 'node_modules', '.bin', name);
}

function interactive(program, args, prompts, cwd = work, expected, extraEnv = {}) {
  const result = spawnSync(
    'python3',
    [join(import.meta.dirname, 'answer-prompts.py'), program, ...args],
    {
      cwd,
      timeout: 1_210_000,
      maxBuffer: 8 * 1024 * 1024,
      stdio: ['ignore', expected === undefined ? 'inherit' : 'pipe', 'inherit'],
      encoding: 'utf8',
      env: {
        ...process.env,
        COMPOSE_ANSI: 'never',
        ...(existsSync(ca) ? { NODE_EXTRA_CA_CERTS: ca } : {}),
        ...extraEnv,
        BYTECONTENT_SMOKE_PROMPTS: JSON.stringify(prompts),
      },
    },
  );
  process.stdout.write(result.stdout ?? '');
  if (result.error) throw result.error;
  assert.equal(result.status, expected ?? 0, `${program} exited with ${result.status}`);
  return result.stdout ?? '';
}

function composeArgs(project) {
  return ['compose', '--env-file', project.env, '-f', project.compose];
}

function compose(project, ...args) {
  command('docker', [...composeArgs(project), ...args], project.dir);
}

function composeOutput(project, ...args) {
  return output('docker', [...composeArgs(project), ...args], project.dir);
}

function assertApiVersion(project, expected) {
  assert.equal(
    composeOutput(project, 'exec', '-T', 'api', 'node', '-p', "require('./package.json').version"),
    expected,
  );
}

function project(type, name) {
  const dir = join(work, `beta-${projectId}-${name}`);
  const info = {
    dir,
    env: type === 'server' ? '.env.production' : '.env',
    compose: type === 'server' ? 'docker-compose.prod.yml' : 'docker-compose.source.yml',
    started: false,
  };
  projects.push(info);
  return info;
}

function scaffold(dir, install, mode) {
  const prompts =
    mode === 'server' ? [['Public domain with DNS pointing to this server', domain]] : [];
  prompts.push(
    ['Tenant mode (single or multi) [single]', 'multi'],
    [
      mode === 'server'
        ? 'Pull the release images, start the CMS, and apply database migrations? [y/N]'
        : 'Build the source code, start the CMS with Docker Compose, and apply database migrations? [y/N]',
      'n',
    ],
  );
  interactive(install, [dir, '--mode', mode], prompts);
}

function resume(project, install, mode) {
  project.started = true;
  interactive(
    install,
    [project.dir, '--mode', mode],
    [
      [`Resume this ByteContent installation at ${project.dir}? [y/N]`, 'y'],
      ['Organization name', 'Beta'],
      ['Organization slug [beta]', 'beta'],
      ['Administrator name', 'Beta Owner'],
      ['Administrator email', owner.email],
      ['Administrator password (input hidden)', owner.password],
    ],
  );
}

function prepareServer(project, mail = false) {
  const path = join(project.dir, project.compose);
  let config = readFileSync(path, 'utf8')
    .replace("      - '80:80'\n      - '443:443'", "      - '127.0.0.1:443:443'")
    .replace(
      '      - caddy-data:/data',
      '      - ../tls:/release-smoke-tls:ro\n      - caddy-data:/data',
    )
    .replace('    healthcheck:\n', "    ports: ['127.0.0.1::5432']\n    healthcheck:\n");
  if (localRegistry) config = config.replaceAll('ghcr.io/byterings', localRegistry);
  if (mail) {
    config = config.replace(
      'services:\n',
      "services:\n  mailpit:\n    image: axllent/mailpit:v1.32.0\n    ports: ['127.0.0.1::8025']\n",
    );
    const envPath = join(project.dir, project.env);
    const env = readFileSync(envPath, 'utf8');
    writeFileSync(envPath, env + 'SMTP_URL=smtp://mailpit:1025\nMAIL_FROM=cms@example.test\n');
  }
  writeFileSync(path, config);
  const caddyPath = join(project.dir, 'infrastructure/docker/Caddyfile');
  const caddy = readFileSync(caddyPath, 'utf8');
  writeFileSync(
    caddyPath,
    caddy.replace(
      '{$DOMAIN} {',
      '{$DOMAIN} {\n\ttls /release-smoke-tls/cert.pem /release-smoke-tls/key.pem',
    ),
  );
}

async function waitFor(url) {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url, { signal: AbortSignal.timeout(3000) })).ok) return;
    } catch {
      // The service may still be starting.
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 1000));
  }
  throw new Error(`Service did not become ready at ${url}`);
}

async function api(
  path,
  { method = 'GET', body, headers = {}, status = 200, baseUrl = origin } = {},
) {
  const response = await fetch(new URL(`/api/v1${path}`, baseUrl), {
    method,
    headers:
      body && !(body instanceof FormData)
        ? { ...headers, 'content-type': 'application/json' }
        : headers,
    body: body && !(body instanceof FormData) ? JSON.stringify(body) : body,
    signal: AbortSignal.timeout(15000),
  });
  assert.equal(response.status, status, `${method} ${path}: ${await response.clone().text()}`);
  return response;
}

async function session(credentials = owner, baseUrl = origin) {
  const response = await api('/auth/login', { method: 'POST', body: credentials, baseUrl });
  const { data } = await response.json();
  const [cookie] = response.headers.getSetCookie();
  assert.ok(cookie, 'Login returned a session cookie');
  if (baseUrl.startsWith('https://')) assert.match(cookie, /;\s*Secure(?:;|$)/i);
  const headers = {
    cookie: cookie.split(';', 1)[0],
    'x-csrf-token': data.csrfToken,
  };
  return (path, options = {}) => api(path, { headers, baseUrl, ...options });
}

async function seed() {
  const authenticated = await session();
  const form = new FormData();
  form.set('file', new Blob([png], { type: 'image/png' }), 'beta.png');
  const { data: media } = await (
    await authenticated('/media', { method: 'POST', body: form, status: 201 })
  ).json();
  await authenticated('/admin/entities', {
    method: 'POST',
    status: 201,
    body: {
      key: 'article',
      name: 'Article',
      publicRead: true,
      publishField: 'status',
      publishValue: 'published',
      fields: [
        { key: 'title', label: 'Title', type: 'text', required: true, isPublic: true },
        { key: 'cover', label: 'Cover', type: 'media', isPublic: true },
        {
          key: 'status',
          label: 'Status',
          type: 'select',
          config: {
            options: [
              { value: 'draft', label: 'Draft' },
              { value: 'published', label: 'Published' },
            ],
          },
        },
      ],
    },
  });
  const { data: article } = await (
    await authenticated('/entities/article/records', {
      method: 'POST',
      status: 201,
      body: { data: { title: 'Beta article', cover: media.id, status: 'published' } },
    })
  ).json();
  return { mediaId: media.id, articleId: article.id };
}

async function verifyContent(sdk, { mediaId, articleId }) {
  await session();
  const articles = sdk
    .createPublicClient({ baseUrl: origin, tenantSlug: 'beta' })
    .records('article');
  assert.equal((await articles.get(articleId)).data.title, 'Beta article');
  assert.equal((await articles.list({ filter: { title: 'Beta article' } })).meta.total, 1);
  const media = await api(`/public/beta/media/${mediaId}/file`);
  assert.deepEqual(Buffer.from(await media.arrayBuffer()), png);
  console.log('Verified owner login, public SDK reads, and published media.');
}

function stop(project) {
  if (!project.started) return;
  compose(project, 'down', '--volumes', '--remove-orphans');
  project.started = false;
}

function packedFiles() {
  const dir = join(work, 'tarballs');
  mkdirSync(dir);
  for (const name of Object.keys(packageVersions))
    command('pnpm', ['--filter', name, 'pack', '--pack-destination', dir], root);
  return readdirSync(dir).map((name) => join(dir, name));
}

async function verifyServerWorkflows(project, { articleId }) {
  const authenticated = await session();
  const invitee = { email: 'editor@example.test', password: 'Editor smoke password 123!' };
  const other = {
    email: 'other-owner@example.test',
    name: 'Other Owner',
    password: 'Other smoke password 123!',
  };
  const mailUrl = `http://${composeOutput(project, 'port', 'mailpit', '8025')}`;
  const lastMessage = async (path) => {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const { messages } = await (
        await fetch(`${mailUrl}/api/v1/messages`, { signal: AbortSignal.timeout(5000) })
      ).json();
      if (messages.length) {
        const { Text: body } = await (
          await fetch(`${mailUrl}/api/v1/message/${messages[0].ID}`, {
            signal: AbortSignal.timeout(5000),
          })
        ).json();
        const link = body
          .match(/https:\/\/[^\s<>]+/g)
          ?.find((value) => new URL(value).pathname === path);
        if (link) {
          const url = new URL(link);
          assert.equal(url.origin, origin, 'SMTP link uses the configured CMS domain');
          return url.searchParams.get('token');
        }
      }
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
    }
    throw new Error(`No message for ${path} reached the SMTP sink`);
  };
  await authenticated('/admin/members/invitations', {
    method: 'POST',
    status: 201,
    body: { email: invitee.email, role: 'editor' },
  });
  await api('/auth/invitations/accept', {
    method: 'POST',
    body: {
      token: await lastMessage('/invite/accept'),
      name: 'Editor',
      password: invitee.password,
    },
  });
  await session(invitee);
  await api('/auth/password/forgot', {
    method: 'POST',
    status: 202,
    body: { email: invitee.email },
  });
  const replacement = 'Replaced smoke password 456!';
  await api('/auth/password/reset', {
    method: 'POST',
    status: 204,
    body: { token: await lastMessage('/reset-password'), newPassword: replacement },
  });
  await session({ email: invitee.email, password: replacement });
  await authenticated('/platform/tenants', {
    method: 'POST',
    status: 201,
    body: { name: 'Other', slug: 'other', owner: other },
  });
  const otherSession = await session(other);
  await otherSession(`/entities/article/records/${articleId}`, { status: 404 });

  const { data: draft } = await (
    await authenticated('/entities/article/records', {
      method: 'POST',
      status: 201,
      body: { data: { title: 'Scheduled article', status: 'draft' } },
    })
  ).json();
  const publicPath = `/public/beta/entities/article/records/${draft.id}`;
  await api(publicPath, { status: 404 });
  const publishTime = Date.now() + 5000;
  await authenticated(`/entities/article/records/${draft.id}/publish-schedule`, {
    method: 'POST',
    status: 201,
    body: { publishAt: new Date(publishTime).toISOString() },
  });
  await new Promise((resolveDelay) =>
    setTimeout(resolveDelay, Math.max(0, publishTime - Date.now()) + 250),
  );
  compose(
    project,
    'run',
    '--rm',
    '-T',
    '--entrypoint',
    'node',
    'maintenance',
    'dist/cli/publish-due.js',
  );
  await api(publicPath);
  console.log(
    'Verified SMTP invitation and password reset, tenant isolation, and Docker scheduled publishing.',
  );
}

async function verifyUpgrade(cli, project, sdk, content) {
  const configPath = join(project.dir, project.compose);
  const envPath = join(project.dir, project.env);
  const originalCompose = readFileSync(configPath, 'utf8');
  const originalEnv = readFileSync(envPath, 'utf8');
  const updateArgs = ['update', '--mode', 'docker', '--version', version];
  const prompts = [
    [
      `Update to ${version}? This will pause the API, back up data, and run database migrations. [y/N]`,
      'y',
    ],
  ];
  const fixtureEnv = {};
  if (packed) {
    // Before publishing, supply compatibility evidence only for the candidate
    // manifest request. All Compose, TLS, database and SDK operations stay real.
    const fixture = join(work, 'candidate-manifest.mjs');
    const support = JSON.parse(readFileSync(join(root, 'packages/cli/release-support.json')));
    support.compatibilityEvidence.results.push({
      nodeMajor: 24,
      postgresMajor: 17,
      deployment: 'docker-compose',
      result: 'passed',
      runUrl: 'https://github.com/byterings/byteringscms/actions',
      commit: '0'.repeat(40),
      testedAt: new Date().toISOString(),
    });
    writeFileSync(
      fixture,
      `
      const fetchImpl = globalThis.fetch;
      globalThis.fetch = (resource, init) => resource ===
        'https://github.com/byterings/byteringscms/releases/download/v${version}/release-compatibility.json'
        ? Promise.resolve(Response.json(${JSON.stringify(support)}))
        : fetchImpl(resource, init);
    `,
    );
    fixtureEnv.NODE_OPTIONS = `--import=${fixture}`;
  }

  // Make only the candidate API fail to start. The previous API uses its usual
  // migration and startup command during the automatic rollback.
  const brokenStart = `if node -e 'process.exit(require("./package.json").version === "${version}" ? 0 : 1)'; then exit 42; fi; npx prisma migrate deploy && exec node dist/main.js`;
  const brokenCandidate = originalCompose.replace(
    '  api:\n',
    `  api:\n    command: ${JSON.stringify(['sh', '-c', brokenStart])}\n`,
  );
  writeFileSync(configPath, brokenCandidate);
  const failure = interactive(cli, updateArgs, prompts, project.dir, 1, fixtureEnv);
  assert.match(failure, /Update failed\. The previous release is ready\./);
  assert.equal(readFileSync(envPath, 'utf8'), originalEnv);
  assertApiVersion(project, previous);
  await verifyContent(sdk, content);
  writeFileSync(configPath, originalCompose);

  const backups = join(project.dir, 'backups');
  const [backupName] = readdirSync(backups);
  assert.ok(backupName);
  const backup = join(backups, backupName);
  const manifest = JSON.parse(readFileSync(join(backup, 'manifest.json')));
  assert.equal(manifest.from, previous);
  assert.equal(manifest.to, version);

  const success = interactive(cli, updateArgs, prompts, project.dir, 0, fixtureEnv);
  assert.match(success, new RegExp(`ByteContent ${version.replaceAll('.', '\\.')} is ready`));
  const upgradedEnv = parseEnv(readFileSync(envPath, 'utf8'));
  assert.equal(upgradedEnv.BYTECONTENT_VERSION, version);
  assert.equal(upgradedEnv.APP_PUBLIC_URL, origin);
  assertApiVersion(project, version);
  await verifyContent(sdk, content);

  // Restore the real updater backup into a separate empty database and
  // directory, then point the previous API image at the recovered data.
  const storage = join(project.dir, 'restored-media');
  const address = composeOutput(project, 'port', 'postgres', '5432');
  const user = parseEnv(originalEnv);
  compose(project, 'stop', 'api');
  compose(
    project,
    'exec',
    '-T',
    'postgres',
    'sh',
    '-c',
    'PGPASSWORD="$POSTGRES_PASSWORD" createdb -U postgres -O byterings restored',
  );
  command(
    process.execPath,
    [join(root, 'scripts/restore.mjs'), '--from', backup, '--storage', storage, '--confirm'],
    project.dir,
    {
      env: {
        ...process.env,
        RESTORE_DATABASE_URL: `postgresql://postgres:${encodeURIComponent(user.POSTGRES_PASSWORD)}@${address}/restored`,
      },
    },
  );
  writeFileSync(envPath, originalEnv);
  writeFileSync(
    configPath,
    originalCompose
      .replace('postgres:5432/byterings', 'postgres:5432/restored')
      .replace('      - media:/data/storage', '      - ./restored-media:/data/storage'),
  );
  compose(project, 'up', '-d', '--pull', 'never');
  await waitFor(`${origin}/api/v1/health/ready`);
  await verifyContent(sdk, content);
  console.log(
    `Verified v${previous} upgrade, failed rollout rollback, and restore of the updater backup.`,
  );
}

async function verifyNativeInstaller(install) {
  const database = `bytecontent-native-smoke-${projectId}`;
  const dir = join(work, 'native-project');
  const password = 'native-smoke-app-password';
  const adminPort = '33181';
  const apiPort = '34181';
  const stopEnv = { BYTECONTENT_SMOKE_STOP_AFTER: 'Press Ctrl+C to stop the services.' };
  command('docker', [
    'run',
    '--detach',
    '--rm',
    '--name',
    database,
    '-e',
    'POSTGRES_PASSWORD=native-smoke-admin-password',
    '-p',
    '127.0.0.1::5432',
    'postgres:17',
  ]);
  try {
    const deadline = Date.now() + 60000;
    for (;;) {
      const result = spawnSync('docker', ['exec', database, 'pg_isready', '-h', '127.0.0.1'], {
        stdio: 'ignore',
      });
      if (result.status === 0) break;
      if (Date.now() >= deadline) throw new Error('Native smoke PostgreSQL did not become ready.');
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 1000));
    }
    command('docker', [
      'exec',
      database,
      'psql',
      '-U',
      'postgres',
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      `CREATE ROLE native_app LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS`,
    ]);
    command('docker', [
      'exec',
      database,
      'psql',
      '-U',
      'postgres',
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      'CREATE DATABASE native_cms OWNER native_app',
    ]);
    const address = output('docker', ['port', database, '5432/tcp']);
    interactive(
      install,
      [dir],
      [
        ['Installation mode (native, local or server) [local]', 'native'],
        ['Tenant mode (single or multi) [single]', 'multi'],
        ['Admin Studio port [3000]', adminPort],
        ['API port [4000]', apiPort],
        ['PostgreSQL connection (details or url) [details]', 'details'],
        ['Database host [localhost]', '127.0.0.1'],
        ['Database port [5432]', address.split(':').at(-1)],
        ['Database name [bytecontent]', 'native_cms'],
        ['Database user [bytecontent]', 'native_app'],
        ['Database password (input hidden)', password],
        ['Require TLS for PostgreSQL? [y/N]', 'n'],
        ['Apply pending database migrations and start the native CMS? [y/N]', 'y'],
        ['Organization name', 'Beta'],
        ['Organization slug [beta]', 'beta'],
        ['Administrator name', 'Beta Owner'],
        ['Administrator email', owner.email],
        ['Administrator password (input hidden)', owner.password],
      ],
      work,
      undefined,
      stopEnv,
    );
    const envPath = join(dir, '.env');
    const originalEnv = readFileSync(envPath, 'utf8');
    assert.equal(parseEnv(originalEnv).TENANCY_MODE, 'multi');
    assert.equal(parseEnv(originalEnv).ADMIN_PORT, adminPort);
    assert.equal(parseEnv(originalEnv).PORT, apiPort);
    assert.equal(
      JSON.parse(readFileSync(join(dir, '.bytecontent-install.json'), 'utf8')).deployment,
      'native',
    );
    assert.equal(existsSync(join(dir, '.git')), false);
    assert.match(
      JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).scripts.dev,
      /start --mode source/,
    );
    interactive(
      install,
      [dir],
      [
        [`Resume this ByteContent installation at ${dir}? [y/N]`, 'y'],
        ['Apply pending database migrations and start the native CMS? [y/N]', 'y'],
      ],
      work,
      undefined,
      stopEnv,
    );
    assert.equal(readFileSync(envPath, 'utf8'), originalEnv);
    const pnpmAvailable = spawnSync('pnpm', ['--version'], { stdio: 'ignore' }).status === 0;
    const developer = pnpmAvailable
      ? spawn('pnpm', ['dev'], { cwd: dir, stdio: 'ignore', detached: true })
      : spawn('npm', ['exec', '--yes', '--package=pnpm@10.34.9', '--', 'pnpm', 'dev'], {
          cwd: dir,
          stdio: 'ignore',
          detached: true,
        });
    const stopped = new Promise((resolveStop, reject) => {
      developer.once('error', reject);
      developer.once('exit', resolveStop);
    });
    try {
      const studio = `http://localhost:${adminPort}`;
      await waitFor(`${studio}/api/v1/health/ready`);
      await session(owner, studio);
    } finally {
      if (developer.pid && developer.exitCode === null) process.kill(-developer.pid, 'SIGTERM');
      await stopped;
    }
    console.log(
      'Verified native project creation, migrations, first-admin setup, resume, and login after pnpm dev.',
    );
  } finally {
    command('docker', ['stop', database]);
  }
}

async function main() {
  const current = consumer(
    'current',
    packed ? packedFiles() : Object.entries(packageVersions).map(([name, pin]) => `${name}@${pin}`),
  );
  const install = binary(current, 'create-bytecontent');
  const cli = binary(current, 'bytecontent');
  const sdk = createRequire(join(current, 'package.json'))('@byterings-dev/sdk');
  assert.equal(output(install, ['--version']), version);
  assert.equal(JSON.parse(output(cli, ['version', '--json'])).platformVersion, version);
  assert.equal(typeof sdk.createPublicClient, 'function');

  if (!serverOnly) await verifyNativeInstaller(install);
  if (nativeOnly) return;

  if (!serverOnly) {
    const editable = project('local', 'source');
    scaffold(editable.dir, install, 'local');
    assert.match(readFileSync(join(editable.dir, '.dockerignore'), 'utf8'), /^\*\*\/\.env$/m);
    compose(editable, 'config', '-q');
    if (!packagesOnly) {
      // Use a separate loopback port from other local installations.
      const localEnvPath = join(editable.dir, editable.env);
      writeFileSync(
        localEnvPath,
        readFileSync(localEnvPath, 'utf8').replace('ADMIN_PORT="3000"', 'ADMIN_PORT="33179"'),
      );
      resume(editable, install, 'local');
      await session(owner, 'http://localhost:33179');
      stop(editable);
      console.log('Verified the editable Docker installation and first-admin login.');
    }
  }

  if (packagesOnly) return;

  mkdirSync(join(work, 'tls'));
  command(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-subj',
      `/CN=${domain}`,
      '-addext',
      `subjectAltName=DNS:${domain}`,
      '-keyout',
      join(work, 'tls', 'key.pem'),
      '-out',
      ca,
    ],
    work,
    { stdio: ['ignore', 'ignore', 'ignore'] },
  );
  // Node 24+ can extend its existing trust store inside this process.
  const tls = await import('node:tls');
  tls.setDefaultCACertificates([...tls.getCACertificates('default'), readFileSync(ca, 'utf8')]);

  const fresh = project('server', 'fresh');
  scaffold(fresh.dir, install, 'server');
  prepareServer(fresh, true);
  resume(fresh, install, 'server');
  assertApiVersion(fresh, version);
  const content = await seed();
  await verifyContent(sdk, content);
  await verifyServerWorkflows(fresh, content);
  stop(fresh);

  const previousConsumer = consumer('previous', [`create-bytecontent@${previous}`]);
  const previousInstall = binary(previousConsumer, 'create-bytecontent');
  const upgrade = project('server', 'upgrade');
  scaffold(upgrade.dir, previousInstall, 'server');
  prepareServer(upgrade);
  resume(upgrade, previousInstall, 'server');
  assertApiVersion(upgrade, previous);
  const priorContent = await seed();
  await verifyContent(sdk, priorContent);
  await verifyUpgrade(cli, upgrade, sdk, priorContent);
}

try {
  await main();
} catch (error) {
  for (const project of projects) {
    if (project.started) {
      try {
        compose(project, 'logs', '--tail', '35');
      } catch {
        /* Preserve the primary failure. */
      }
    }
  }
  throw error;
} finally {
  try {
    for (const project of projects.reverse()) stop(project);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
