#!/usr/bin/env node
/* eslint-disable no-console */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { access, chmod, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseEnv } from 'node:util';
import { setupRequestSchema, type SetupRequest } from '@byterings-dev/contracts';
import { isValidDomain, makeEnvironment, supportsNodeMajor, type TenancyMode } from './config';

type InstallMode = 'local' | 'server';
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

async function waitReady(baseUrl: string, mode: InstallMode): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(new URL('/api/v1/health/ready', baseUrl), {
        signal: AbortSignal.timeout(3000),
      });
      if (response.ok) return;
    } catch {
      // DNS, certificate issuance, and the first migration can take a moment.
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 2000));
  }
  throw new Error(
    mode === 'local'
      ? `${baseUrl} did not become ready. Check Docker Compose logs, then rerun the installer to resume.`
      : `${baseUrl} did not become ready. Check DNS and ports 80/443, then rerun the installer to resume.`,
  );
}

function parseArgs(args: string[]): {
  directory: string;
  help: boolean;
  version: boolean;
  mode: InstallMode;
} {
  let directory = '';
  let help = false;
  let version = false;
  let mode: InstallMode = 'local';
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
      if (value !== 'local' && value !== 'server')
        throw new Error('--mode must be either "local" or "server".');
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
      'Usage: npx create-bytecontent [directory] [--mode local|server]\n\nCreates an editable ByteContent source project and runs it with Docker Compose at http://localhost:3000. Use --mode server for a prebuilt public-domain deployment.',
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
  if (!(await commandWorks('docker', ['compose', 'version'])))
    throw new Error('Docker Engine with Compose v2 is required.');
  if (!(await commandWorks('docker', ['info', '--format', '{{.ServerVersion}}'])))
    throw new Error('Docker daemon is unavailable or the current user lacks access.');

  const name = options.directory || (await ask('Installation directory', 'bytecontent'));
  const directory = resolve(process.cwd(), name);
  const projectName = slugify(basename(directory)) || 'bytecontent';
  const existing = await access(directory).then(
    () => true,
    () => false,
  );
  if (existing) {
    const contents = await readdir(directory);
    if (contents.length > 0) {
      const markerPath = join(directory, '.bytecontent-install.json');
      const marker = await readFile(markerPath, 'utf8')
        .then((raw) => JSON.parse(raw) as { deployment?: DeploymentMode })
        .catch(() => null);
      if (!marker) throw new Error(`${directory} is not an installation; no files were changed.`);
      let deployment: DeploymentMode =
        marker.deployment === 'source-docker' ? 'source-docker' : deploymentMode(marker.deployment);
      let migrated = false;
      if (marker.deployment === 'docker-compose' && options.mode === 'local') {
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
  }
  const domain =
    options.mode === 'server'
      ? (await ask('Public domain with DNS pointing to this server')).toLowerCase()
      : undefined;
  if (options.mode === 'server' && (!domain || !isValidDomain(domain)))
    throw new Error('Enter a valid domain name without a scheme or path.');
  const tenancyMode = await askTenancyMode();

  await mkdir(directory, { recursive: true });
  if (options.mode === 'local') await extractSourceProject(directory);
  else await copyTree(join(__dirname, '..', 'templates'), directory);
  const templates = join(__dirname, '..', 'templates');
  if (options.mode === 'local') {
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
    join(directory, options.mode === 'local' ? '.env' : '.env.production'),
    makeEnvironment(releaseInfo.platformVersion, options.mode, projectName, domain, tenancyMode),
    {
      encoding: 'utf8',
      flag: 'wx',
      mode: 0o600,
    },
  );
  const envPath = join(directory, options.mode === 'local' ? '.env' : '.env.production');
  await chmod(envPath, 0o600);
  if (options.mode === 'server')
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
    `${JSON.stringify({ deployment: options.mode === 'local' ? 'source-docker' : 'docker-server', version: releaseInfo.platformVersion }, null, 2)}\n`,
    { encoding: 'utf8', flag: 'wx' },
  );
  console.log(`Created ${directory}. Secret values were generated and not displayed.`);
  const deployment: DeploymentMode = options.mode === 'local' ? 'source-docker' : 'docker-server';
  const { envFile } = composeFiles(deployment);
  if (
    !(await confirm(
      options.mode === 'local'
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
  const baseUrl =
    options.mode === 'local' ? localBaseUrl(environment.ADMIN_PORT) : `https://${domain}`;
  console.log(
    `Waiting for ${options.mode === 'local' ? 'local' : 'HTTPS'} and database readiness.`,
  );
  await waitReady(baseUrl, options.mode);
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
