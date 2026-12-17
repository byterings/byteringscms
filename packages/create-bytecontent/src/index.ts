#!/usr/bin/env node
/* eslint-disable no-console */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { access, chmod, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { parseEnv } from 'node:util';
import { setupRequestSchema, type SetupRequest } from '@byterings-dev/contracts';
import { isValidDomain, makeEnvironment, supportsNodeMajor, type TenancyMode } from './config';

type DockerMode = 'local' | 'server';
type InstallMode = DockerMode | 'native';
type DeploymentMode = 'source-docker' | 'docker-local' | 'docker-server' | 'docker-compose';

function composeFiles(deployment: DeploymentMode): { envFile: string; composeFile: string } {
  if (deployment === 'source-docker')
    return { envFile: '.env', composeFile: 'docker-compose.source.yml' };
  return deployment === 'docker-local'
    ? { envFile: '.env', composeFile: 'docker-compose.local.yml' }
    : { envFile: '.env.production', composeFile: 'docker-compose.prod.yml' };
}

function deploymentMode(value: unknown): DeploymentMode {
  return value === 'docker-local' || value === 'local' ? 'docker-local' : 'docker-server';
}

function isLocalDeployment(deployment: DeploymentMode): boolean {
  return deployment === 'source-docker' || deployment === 'docker-local';
}

function localBaseUrl(portValue: string | undefined): string {
  const port = Number(portValue ?? '3000');
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error('ADMIN_PORT in .env must be a valid TCP port (1-65535).');
  return `http://localhost:${port}`;
}

const packageInfo = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')) as {
  version: string;
};
const releaseInfo = JSON.parse(
  readFileSync(join(__dirname, '..', 'release-support.json'), 'utf8'),
) as { platformVersion: string };

function ask(question: string, defaultValue = ''): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return rl
    .question(`${question}${defaultValue ? ` [${defaultValue}]` : ''}: `)
    .then((answer) => answer.trim() || defaultValue)
    .finally(() => rl.close());
}

async function askSecret(question: string): Promise<string> {
  if (!process.stdin.isTTY || !process.stdin.setRawMode) {
    throw new Error(`${question} must be entered in an interactive terminal.`);
  }
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.setEncoding('utf8');
  return await new Promise<string>((resolveValue, reject) => {
    let value = '';
    const cleanup = () => {
      process.stdin.off('data', onData);
      process.stdin.off('close', onClose);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdout.write('\n');
    };
    const onClose = () => {
      cleanup();
      reject(new Error('Input closed.'));
    };
    const onData = (chunk: string) => {
      for (const character of chunk) {
        if (character === '\u0003') {
          cleanup();
          reject(new Error('Cancelled.'));
          return;
        }
        if (character === '\r' || character === '\n') {
          cleanup();
          resolveValue(value);
          return;
        }
        if (character === '\u007f' || character === '\b') value = value.slice(0, -1);
        else value += character;
      }
    };
    process.stdin.on('data', onData);
    process.stdin.once('close', onClose);
    process.stdout.write(`${question}: `);
  });
}

async function confirm(question: string): Promise<boolean> {
  return /^(y|yes)$/i.test(await ask(`${question} [y/N]`));
}

async function askTenancyMode(): Promise<TenancyMode> {
  for (;;) {
    const value = (await ask('Tenant mode (single or multi)', 'single')).toLowerCase();
    if (value === 'single' || value === 'multi') return value;
    console.log('Choose "single" or "multi".');
  }
}

async function commandWorks(command: string, args: string[]): Promise<boolean> {
  return await new Promise((resolveResult) => {
    const child = spawn(command, args, { stdio: 'ignore', shell: process.platform === 'win32' });
    child.once('error', () => resolveResult(false));
    child.once('exit', (code) => resolveResult(code === 0));
  });
}

async function runDocker(
  directory: string,
  args: string[],
  deployment: DeploymentMode,
): Promise<void> {
  const { envFile, composeFile } = composeFiles(deployment);
  const env = { ...process.env };
  for (const key of [
    'DATABASE_URL',
    'DOMAIN',
    'BYTECONTENT_VERSION',
    'COMPOSE_PROJECT_NAME',
    'ADMIN_PORT',
    'POSTGRES_PASSWORD',
    'APP_DB_PASSWORD',
    'SETUP_TOKEN',
    'TENANCY_MODE',
    'COOKIE_SECURE',
    'APP_PUBLIC_URL',
    'SMTP_URL',
    'MAIL_FROM',
    'LOG_LEVEL',
    'STORAGE_DRIVER',
    'S3_BUCKET',
    'S3_REGION',
    'S3_ENDPOINT',
    'S3_ACCESS_KEY_ID',
    'S3_SECRET_ACCESS_KEY',
    'TENANT_MAX_RECORDS',
    'TENANT_MAX_MEDIA_BYTES',
  ])
    delete env[key];
  await new Promise<void>((resolveRun, reject) => {
    const child = spawn('docker', ['compose', '--env-file', envFile, '-f', composeFile, ...args], {
      cwd: directory,
      env,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });
    child.once('error', () => reject(new Error('Docker CLI could not be started.')));
    child.once('exit', (code) =>
      code === 0
        ? resolveRun()
        : reject(new Error(`Docker Compose exited with status ${code ?? 'unknown'}`)),
    );
  });
}

async function copyTree(source: string, target: string): Promise<void> {
  await mkdir(target, { recursive: true });
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const from = join(source, entry.name);
    const to = join(target, entry.name);
    if (entry.isDirectory()) await copyTree(from, to);
    else await writeFile(to, await readFile(from));
  }
}

async function extractSourceProject(target: string): Promise<void> {
  const archive = gunzipSync(
    readFileSync(join(__dirname, '..', 'templates', 'source-project.tar.gz')),
  );
  const root = resolve(target);
  let offset = 0;
  while (offset + 512 <= archive.length) {
    const header = archive.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const field = (start: number, length: number) =>
      header
        .subarray(start, start + length)
        .toString('utf8')
        .replace(/\0.*$/s, '');
    const name = field(0, 100);
    const prefix = field(345, 155);
    const relativePath = prefix ? `${prefix}/${name}` : name;
    const size = Number.parseInt(field(124, 12).trim() || '0', 8);
    const type = field(156, 1) || '0';
    const destination = resolve(root, relativePath);
    if (destination !== root && !destination.startsWith(`${root}${sep}`))
      throw new Error(`Source template contains an unsafe path: ${relativePath}`);
    offset += 512;
    if (type === '5') await mkdir(destination, { recursive: true });
    else if (type === '0') {
      await mkdir(dirname(destination), { recursive: true });
      await writeFile(destination, archive.subarray(offset, offset + size));
    } else throw new Error(`Source template contains an unsupported file type: ${relativePath}`);
    offset += Math.ceil(size / 512) * 512;
  }
}

async function convertLegacyScaffoldToLocal(directory: string): Promise<void> {
  const templateRoot = join(__dirname, '..', 'templates');
  const oldEnvironment = parseEnv(await readFile(join(directory, '.env.production'), 'utf8'));
  const localEnvironment = Object.fromEntries(
    Object.entries(oldEnvironment).filter(([, value]) => value !== undefined),
  ) as Record<string, string>;
  const version = oldEnvironment.BYTECONTENT_VERSION ?? releaseInfo.platformVersion;
  delete localEnvironment.DOMAIN;
  localEnvironment.BYTECONTENT_VERSION = version;
  localEnvironment.COMPOSE_PROJECT_NAME = oldEnvironment.COMPOSE_PROJECT_NAME ?? 'bytecontent';
  localEnvironment.ADMIN_PORT = oldEnvironment.ADMIN_PORT ?? '3000';
  localEnvironment.COOKIE_SECURE = 'false';

  for (const file of [
    '.env.local.example',
    'docker-compose.local.yml',
    'docker-compose.prod.yml',
  ]) {
    await writeFile(join(directory, file), await readFile(join(templateRoot, file)));
  }
  const readme = await readFile(join(templateRoot, 'README.md'), 'utf8');
  await writeFile(join(directory, 'README.md'), readme.replaceAll('{{VERSION}}', version));
  await writeFile(
    join(directory, '.env'),
    `${Object.entries(localEnvironment)
      .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
      .join('\n')}\n`,
    { encoding: 'utf8', mode: 0o600, flag: 'wx' },
  );
  await chmod(join(directory, '.env'), 0o600);
  await writeFile(
    join(directory, '.bytecontent-install.json'),
    `${JSON.stringify({ deployment: 'docker-local', version }, null, 2)}\n`,
  );
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63);
}

async function setupOwner(baseUrl: string, setupToken: string | undefined): Promise<void> {
  const status = await fetch(new URL('/api/v1/setup/status', baseUrl), {
    signal: AbortSignal.timeout(5000),
  });
  if (!status.ok) throw new Error(`Could not check setup status (HTTP ${status.status}).`);
  const statusBody = (await status.json()) as { data?: { initialized?: boolean } };
  if (statusBody.data?.initialized) {
    console.log(`This instance is already initialized. Sign in at ${baseUrl}/login.`);
    return;
  }
  const tenantName = await ask('Organization name');
  const tenantSlug = await ask('Organization slug', slugify(tenantName));
  const name = await ask('Administrator name');
  const email = await ask('Administrator email');
  const details = { tenantName, tenantSlug, name, email };
  const detailsValidation = setupRequestSchema.omit({ password: true }).safeParse(details);
  if (!detailsValidation.success) {
    throw new Error(
      detailsValidation.error.issues
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join('\n'),
    );
  }
  let input: SetupRequest;
  for (;;) {
    const password = await askSecret('Administrator password (input hidden)');
    const result = setupRequestSchema.safeParse({ ...details, password });
    if (result.success) {
      input = result.data;
      break;
    }
    const passwordIssues = result.error.issues.filter((issue) => issue.path[0] === 'password');
    if (passwordIssues.length === 0) {
      throw new Error(
        result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('\n'),
      );
    }
    for (const issue of passwordIssues) console.log(issue.message);
    console.log('Please enter a valid administrator password.');
  }
  if (!setupToken) throw new Error('SETUP_TOKEN is missing from the installation env file.');
  const response = await fetch(new URL('/api/v1/setup', baseUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-setup-token': setupToken },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? `First-run setup failed (HTTP ${response.status}).`);
  }
}

async function waitReady(baseUrl: string, mode: InstallMode, signal?: AbortSignal): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    signal?.throwIfAborted();
    try {
      const timeout = AbortSignal.timeout(3000);
      const response = await fetch(new URL('/api/v1/health/ready', baseUrl), {
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (response.ok) return;
    } catch {
      // DNS, certificate issuance, and the first migration can take a moment.
    }
    await delay(2000, undefined, { signal });
  }
  throw new Error(
    mode === 'native'
      ? `${baseUrl} did not become ready. Check the service logs and rerun the installer to resume.`
      : mode === 'local'
        ? `${baseUrl} did not become ready. Check Docker Compose logs, then rerun the installer to resume.`
        : `${baseUrl} did not become ready. Check DNS and ports 80/443, then rerun the installer to resume.`,
  );
}

async function askInstallMode(): Promise<InstallMode> {
  console.log(
    'Installation modes: native (Node.js + PostgreSQL), local (Docker), server (Docker + HTTPS).',
  );
  for (;;) {
    const mode = (await ask('Installation mode (native, local or server)', 'local')).toLowerCase();
    if (mode === 'native' || mode === 'local' || mode === 'server') return mode;
    console.log('Choose native, local, or server.');
  }
}

function runNative(
  command: string,
  args: string[],
  directory: string,
  env = process.env,
): Promise<void> {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, {
      cwd: directory,
      env,
      stdio: 'inherit',
      shell: process.platform === 'win32' && (command === 'pnpm' || command === 'npm'),
    });
    child.once('error', reject);
    child.once('exit', (code) => {
      if (code === 0) resolveRun();
      else
        reject(
          new Error(
            `${command} exited with status ${code ?? 'unknown'}. Rerun the installer to resume.`,
          ),
        );
    });
  });
}

async function ensurePortAvailable(port: number): Promise<void> {
  await new Promise<void>((resolvePort, reject) => {
    const server = createServer();
    server.once('error', () =>
      reject(
        new Error(
          `Port ${port} is unavailable. Stop the service using it, then resume the installation.`,
        ),
      ),
    );
    server.listen(port, () => server.close((error) => (error ? reject(error) : resolvePort())));
  });
}

async function askPort(label: string, fallback: number, otherPort?: number): Promise<number> {
  for (;;) {
    const port = Number(await ask(label, String(fallback)));
    if (!Number.isInteger(port) || port < 1 || port > 65535 || port === otherPort) {
      console.log(
        'Choose an available TCP port between 1 and 65535, distinct from the other service.',
      );
      continue;
    }
    try {
      await ensurePortAvailable(port);
      return port;
    } catch (error) {
      console.log(error instanceof Error ? error.message : String(error));
    }
  }
}

async function startNative(directory: string, environment: NodeJS.ProcessEnv): Promise<void> {
  const baseUrl = environment.ADMIN_URL ?? 'http://localhost:3000';
  const child = spawn(
    process.execPath,
    ['packages/cli/dist/index.js', 'start', '--mode', 'source'],
    {
      cwd: directory,
      env: environment,
      stdio: 'inherit',
      detached: process.platform !== 'win32',
    },
  );
  const controller = new AbortController();
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    controller.abort();
    if (child.pid === undefined) return;
    try {
      if (process.platform === 'win32') child.kill();
      else process.kill(-child.pid, 'SIGTERM');
    } catch {
      // The services may have already exited.
    }
  };
  const exited = new Promise<void>((resolveExit, reject) => {
    child.once('error', reject);
    child.once('exit', (code) => {
      controller.abort();
      if (stopping) resolveExit();
      else reject(new Error(`Native services stopped unexpectedly (${code ?? 'signal'}).`));
    });
  });
  // Attach a rejection handler before waiting for readiness or requesting input.
  void exited.catch(() => undefined);
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    console.log('Waiting for the local CMS and database readiness.');
    await Promise.race([waitReady(baseUrl, 'native', controller.signal), exited]);
    if (stopping) return;
    await setupOwner(baseUrl, environment.SETUP_TOKEN);
    console.log(`ByteContent is ready at ${baseUrl}. Sign in at ${baseUrl}/login.`);
    console.log(
      'Press Ctrl+C to stop the services. Run pnpm dev inside the project to start again.',
    );
    await exited;
  } catch (error) {
    if (!stopping) throw error;
  } finally {
    stop();
    await exited.catch(() => undefined);
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}

async function installNative(directory: string, resume: boolean): Promise<void> {
  if (!(await commandWorks('pnpm', ['--version']))) {
    if (!(await commandWorks('npm', ['--version'])))
      throw new Error('Native mode requires pnpm 10 or npm to run it.');
    console.log('pnpm was not found. Preparing pnpm 10 with npm.');
    await runNative(
      'npm',
      [
        'exec',
        '--yes',
        '--package=pnpm@10.34.9',
        '--',
        'node',
        __filename,
        directory,
        '--mode',
        'native',
      ],
      process.cwd(),
    );
    return;
  }
  if (resume && !(await confirm(`Resume this ByteContent installation at ${directory}?`))) return;

  if (!resume) {
    await mkdir(directory, { recursive: true });
    await extractSourceProject(directory);
    const manifestPath = join(directory, 'package.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
      name: string;
      version?: string;
      scripts: Record<string, string>;
    };
    manifest.name = slugify(basename(directory)) || 'bytecontent';
    manifest.version = releaseInfo.platformVersion;
    manifest.scripts.dev = 'node packages/cli/dist/index.js start --mode source';
    manifest.scripts.doctor = 'node packages/cli/dist/index.js doctor';
    manifest.scripts.migrate = 'node packages/cli/dist/index.js migrate';
    manifest.scripts.setup = 'node packages/cli/dist/index.js setup';
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    const template = await readFile(join(__dirname, '..', 'templates', 'README-native.md'), 'utf8');
    await writeFile(
      join(directory, 'README.md'),
      template.replaceAll('{{VERSION}}', releaseInfo.platformVersion),
    );
    await writeFile(
      join(directory, '.bytecontent-install.json'),
      `${JSON.stringify({ deployment: 'native', version: releaseInfo.platformVersion }, null, 2)}\n`,
      { flag: 'wx' },
    );
    console.log(`Created editable ByteContent project at ${directory}.`);
  }
  const envPath = join(directory, '.env');
  await runNative('pnpm', ['install', '--frozen-lockfile'], directory);
  await runNative('pnpm', ['build'], directory);
  if (
    !(await access(envPath).then(
      () => true,
      () => false,
    ))
  ) {
    const tenancyMode = await askTenancyMode();
    const adminPort = await askPort('Admin Studio port', 3000);
    const apiPort = await askPort('API port', 4000, adminPort);
    console.log(
      'Use a PostgreSQL 17 database and a dedicated login role. See the project README for database creation commands.',
    );
    await runNative(
      process.execPath,
      [
        'packages/cli/dist/index.js',
        'install',
        '--mode',
        'source',
        '--tenancy-mode',
        tenancyMode,
        '--admin-port',
        String(adminPort),
        '--api-port',
        String(apiPort),
        '--skip-migrations',
        '--database-details',
      ],
      directory,
    );
  }
  const config = parseEnv(await readFile(envPath, 'utf8'));
  if (!config.DATABASE_URL || !config.SETUP_TOKEN)
    throw new Error('DATABASE_URL and SETUP_TOKEN are required in the native project .env.');
  const environment = { ...process.env, ...config };
  if (!(await confirm('Apply pending database migrations and start the native CMS?')))
    return console.log('Setup paused. Rerun the same installer command to resume.');
  await ensurePortAvailable(Number(config.PORT ?? 4000));
  await ensurePortAvailable(Number(config.ADMIN_PORT ?? 3000));
  await runNative('pnpm', ['db:deploy'], directory, environment);
  await startNative(directory, environment);
}

function parseArgs(args: string[]): {
  directory: string;
  help: boolean;
  version: boolean;
  mode: InstallMode | undefined;
} {
  let directory = '';
  let help = false;
  let version = false;
  let mode: InstallMode | undefined;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === undefined) continue;
    if (arg === '--help' || arg === '-h') help = true;
    else if (arg === '--version' || arg === '-v') version = true;
    else if (arg === '--directory' || arg === '-d') {
      const value = args[++i];
      if (!value || value.startsWith('-')) throw new Error(`${arg} requires a directory path.`);
      directory = value;
    } else if (arg === '--mode') {
      const value = args[++i];
      if (value !== 'local' && value !== 'server' && value !== 'native')
        throw new Error('--mode must be "local", "server", or "native".');
      mode = value;
    } else if (arg.startsWith('-')) throw new Error(`Unknown option: ${arg}`);
    else if (!directory) directory = arg;
    else throw new Error('Only one destination directory can be provided.');
  }
  return { directory, help, version, mode };
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(
      'Usage: npx create-bytecontent [directory] [--mode native|local|server]\n\nNative uses Node.js and PostgreSQL; local uses Docker Compose with editable source; server uses prebuilt images and a public domain.',
    );
    return;
  }
  if (options.version) {
    console.log(packageInfo.version);
    return;
  }
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  if (!supportsNodeMajor(nodeMajor))
    throw new Error(`Node.js 24 or later is required; current version is ${process.version}.`);
  const name = options.directory || (await ask('Installation directory', 'bytecontent'));
  const directory = resolve(process.cwd(), name);
  const projectName = slugify(basename(directory)) || 'bytecontent';
  const existing = await access(directory).then(
    () => true,
    () => false,
  );
  const hasContents = existing && (await readdir(directory)).length > 0;
  const marker = hasContents
    ? await readFile(join(directory, '.bytecontent-install.json'), 'utf8')
        .then(
          (raw) => JSON.parse(raw) as { deployment?: DeploymentMode | 'native'; version?: string },
        )
        .catch(() => null)
    : null;
  if (hasContents && !marker)
    throw new Error(`${directory} is not an installation; no files were changed.`);
  if (marker?.deployment === 'native' && options.mode && options.mode !== 'native')
    throw new Error('This directory contains a native installation. Use --mode native.');
  if (marker && marker.deployment !== 'native' && options.mode === 'native')
    throw new Error(
      'This directory contains a Docker installation. Choose a new directory for native mode.',
    );
  const mode =
    marker?.deployment === 'native'
      ? 'native'
      : (options.mode ?? (marker ? 'local' : await askInstallMode()));
  if (mode === 'native') {
    if (marker && marker.version !== releaseInfo.platformVersion)
      throw new Error(`Use create-bytecontent@${marker.version} to resume this native project.`);
    await installNative(directory, Boolean(marker));
    return;
  }
  if (!(await commandWorks('docker', ['compose', 'version'])))
    throw new Error('Docker Engine with Compose v2 is required.');
  if (!(await commandWorks('docker', ['info', '--format', '{{.ServerVersion}}'])))
    throw new Error('Docker daemon is unavailable or the current user lacks access.');
  if (marker) {
    let deployment: DeploymentMode =
      marker.deployment === 'source-docker' ? 'source-docker' : deploymentMode(marker.deployment);
    let migrated = false;
    if (marker.deployment === 'docker-compose' && mode === 'local') {
      const oldEnv = parseEnv(await readFile(join(directory, '.env.production'), 'utf8'));
      const oldDomain = oldEnv.DOMAIN ?? 'the saved domain';
      const answer = await confirm(
        `This folder uses the older server install (${oldDomain}). Stop the server containers and switch this install to localhost mode? Credentials, image version, database, and media volumes will be kept.`,
      );
      if (!answer) {
        console.log('No changes were made. Use --mode server to resume the saved server setup.');
        return;
      }
      const hasLocalEnv = await access(join(directory, '.env')).then(
        () => true,
        () => false,
      );
      if (hasLocalEnv)
        throw new Error('A local .env already exists; review this folder before converting it.');
      await runDocker(directory, ['down'], 'docker-compose');
      await convertLegacyScaffoldToLocal(directory);
      deployment = 'docker-local';
      migrated = true;
    }
    const { envFile } = composeFiles(deployment);
    const environment = await readFile(join(directory, envFile), 'utf8')
      .then(parseEnv)
      .catch(() => null);
    if (!environment) throw new Error(`${envFile} is missing or invalid; no files were changed.`);
    const domain = environment.DOMAIN;
    if (!isLocalDeployment(deployment) && (!domain || !isValidDomain(domain)))
      throw new Error('Existing server installation has an invalid DOMAIN.');
    const baseUrl = isLocalDeployment(deployment)
      ? localBaseUrl(environment.ADMIN_PORT)
      : `https://${domain}`;
    if (!migrated && !(await confirm(`Resume this ByteContent installation at ${directory}?`)))
      return;
    if (deployment === 'source-docker')
      await runDocker(directory, ['up', '--build', '-d'], deployment);
    else {
      await runDocker(directory, ['pull'], deployment);
      await runDocker(directory, ['up', '-d'], deployment);
    }
    await waitReady(baseUrl, isLocalDeployment(deployment) ? 'local' : 'server');
    await setupOwner(baseUrl, environment.SETUP_TOKEN);
    return;
  }
  const domain =
    mode === 'server'
      ? (await ask('Public domain with DNS pointing to this server')).toLowerCase()
      : undefined;
  if (mode === 'server' && (!domain || !isValidDomain(domain)))
    throw new Error('Enter a valid domain name without a scheme or path.');
  const tenancyMode = await askTenancyMode();

  await mkdir(directory, { recursive: true });
  if (mode === 'local') await extractSourceProject(directory);
  else await copyTree(join(__dirname, '..', 'templates'), directory);
  const templates = join(__dirname, '..', 'templates');
  if (mode === 'local') {
    await writeFile(
      join(directory, 'README.md'),
      (await readFile(join(templates, 'README-source.md'), 'utf8')).replaceAll(
        '{{VERSION}}',
        releaseInfo.platformVersion,
      ),
    );
  }
  const readmePath = join(directory, 'README.md');
  const readme = await readFile(readmePath, 'utf8');
  await writeFile(
    readmePath,
    readme.replaceAll('{{VERSION}}', releaseInfo.platformVersion),
    'utf8',
  );
  await writeFile(
    join(directory, mode === 'local' ? '.env' : '.env.production'),
    makeEnvironment(releaseInfo.platformVersion, mode, projectName, domain, tenancyMode),
    {
      encoding: 'utf8',
      flag: 'wx',
      mode: 0o600,
    },
  );
  const envPath = join(directory, mode === 'local' ? '.env' : '.env.production');
  await chmod(envPath, 0o600);
  if (mode === 'server')
    await writeFile(
      join(directory, '.gitignore'),
      '.env\n.env.production\n.bytecontent-update.lock\nbackups/\nstorage/\n',
      {
        encoding: 'utf8',
        flag: 'wx',
      },
    );
  await writeFile(
    join(directory, '.bytecontent-install.json'),
    `${JSON.stringify({ deployment: mode === 'local' ? 'source-docker' : 'docker-server', version: releaseInfo.platformVersion }, null, 2)}\n`,
    { encoding: 'utf8', flag: 'wx' },
  );
  console.log(`Created ${directory}. Secret values were generated and not displayed.`);
  const deployment: DeploymentMode = mode === 'local' ? 'source-docker' : 'docker-server';
  const { envFile } = composeFiles(deployment);
  if (
    !(await confirm(
      mode === 'local'
        ? 'Build the source code, start the CMS with Docker Compose, and apply database migrations?'
        : 'Pull the release images, start the CMS, and apply database migrations?',
    ))
  ) {
    console.log(`No services were started. Review ${envFile}, then rerun this command to resume.`);
    return;
  }
  if (deployment === 'source-docker')
    await runDocker(directory, ['up', '--build', '-d'], deployment);
  else {
    await runDocker(directory, ['pull'], deployment);
    await runDocker(directory, ['up', '-d'], deployment);
  }
  const environment = parseEnv(await readFile(join(directory, envFile), 'utf8'));
  const baseUrl = mode === 'local' ? localBaseUrl(environment.ADMIN_PORT) : `https://${domain}`;
  console.log(`Waiting for ${mode === 'local' ? 'local' : 'HTTPS'} and database readiness.`);
  await waitReady(baseUrl, mode);
  await setupOwner(baseUrl, environment.SETUP_TOKEN);
  console.log(`ByteContent is ready at ${baseUrl}. Sign in at ${baseUrl}/login.`);
  if (deployment === 'source-docker')
    console.log(
      'The source is in this folder. After editing code, run docker compose --env-file .env -f docker-compose.source.yml up --build -d to rebuild.',
    );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
