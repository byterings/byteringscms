#!/usr/bin/env node
/* eslint-disable no-console */
import { readFileSync } from 'node:fs';
import { access, chmod, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { setupRequestSchema } from '@byterings-dev/contracts';
import { isValidDomain, makeEnvironment, supportsNodeMajor } from './config';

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
  process.stdout.write(`${question}: `);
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
  });
}

async function confirm(question: string): Promise<boolean> {
  return /^(y|yes)$/i.test(await ask(`${question} [y/N]`));
}

async function commandWorks(command: string, args: string[]): Promise<boolean> {
  return await new Promise((resolveResult) => {
    const child = spawn(command, args, { stdio: 'ignore', shell: process.platform === 'win32' });
    child.once('error', () => resolveResult(false));
    child.once('exit', (code) => resolveResult(code === 0));
  });
}

async function runDocker(directory: string, args: string[]): Promise<void> {
  const env = { ...process.env };
  for (const key of [
    'DATABASE_URL',
    'POSTGRES_PASSWORD',
    'APP_DB_PASSWORD',
    'SETUP_TOKEN',
    'S3_SECRET_ACCESS_KEY',
  ])
    delete env[key];
  await new Promise<void>((resolveRun, reject) => {
    const child = spawn(
      'docker',
      ['compose', '--env-file', '.env.production', '-f', 'docker-compose.prod.yml', ...args],
      { cwd: directory, env, stdio: 'inherit', shell: process.platform === 'win32' },
    );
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

function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63);
}

async function setupOwner(baseUrl: string): Promise<void> {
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
  const password = await askSecret('Administrator password (input hidden)');
  const input = setupRequestSchema.safeParse({ tenantName, tenantSlug, name, email, password });
  if (!input.success) {
    throw new Error(
      input.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('\n'),
    );
  }
  const token = process.env.SETUP_TOKEN;
  if (!token) throw new Error('SETUP_TOKEN is missing from .env.production.');
  const response = await fetch(new URL('/api/v1/setup', baseUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-setup-token': token },
    body: JSON.stringify(input.data),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? `First-run setup failed (HTTP ${response.status}).`);
  }
}

async function waitReady(baseUrl: string): Promise<void> {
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
    `${baseUrl} did not become ready. Check DNS and ports 80/443, then rerun setup after the endpoint is reachable.`,
  );
}

function parseArgs(args: string[]): { directory: string; help: boolean; version: boolean } {
  let directory = '';
  let help = false;
  let version = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === undefined) continue;
    if (arg === '--help' || arg === '-h') help = true;
    else if (arg === '--version' || arg === '-v') version = true;
    else if (arg === '--directory' || arg === '-d') {
      const value = args[++i];
      if (!value || value.startsWith('-')) throw new Error(`${arg} requires a directory path.`);
      directory = value;
    } else if (arg.startsWith('-')) throw new Error(`Unknown option: ${arg}`);
    else if (!directory) directory = arg;
    else throw new Error('Only one destination directory can be provided.');
  }
  return { directory, help, version };
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(
      'Usage: npx create-bytecontent [directory]\n\nCreates a versioned Docker Compose installation.',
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
  const existing = await access(directory).then(
    () => true,
    () => false,
  );
  if (existing) {
    const contents = await readdir(directory);
    if (contents.length > 0) {
      const marker = await access(join(directory, '.bytecontent-install.json')).then(
        () => true,
        () => false,
      );
      const envFile = await access(join(directory, '.env.production')).then(
        () => true,
        () => false,
      );
      if (!marker || !envFile) throw new Error(`${directory} is not empty; no files were changed.`);
      process.loadEnvFile(join(directory, '.env.production'));
      const domain = process.env.DOMAIN;
      if (!domain || !isValidDomain(domain))
        throw new Error('Existing .env.production has an invalid DOMAIN.');
      const baseUrl = `https://${domain}`;
      if (!(await confirm(`Resume this ByteContent installation at ${directory}?`))) return;
      await runDocker(directory, ['pull']);
      await runDocker(directory, ['up', '-d']);
      await waitReady(baseUrl);
      await setupOwner(baseUrl);
      return;
    }
  }
  const domain = (await ask('Public domain with DNS pointing to this server')).toLowerCase();
  if (!isValidDomain(domain))
    throw new Error('Enter a valid domain name without a scheme or path.');

  await mkdir(directory, { recursive: true });
  await copyTree(join(__dirname, '..', 'templates'), directory);
  const readmePath = join(directory, 'README.md');
  const readme = await readFile(readmePath, 'utf8');
  await writeFile(
    readmePath,
    readme.replaceAll('{{VERSION}}', releaseInfo.platformVersion),
    'utf8',
  );
  await writeFile(
    join(directory, '.env.production'),
    makeEnvironment(domain, releaseInfo.platformVersion),
    {
      encoding: 'utf8',
      flag: 'wx',
      mode: 0o600,
    },
  );
  await chmod(join(directory, '.env.production'), 0o600);
  await writeFile(join(directory, '.gitignore'), '.env.production\nbackups/\nstorage/\n', {
    encoding: 'utf8',
    flag: 'wx',
  });
  await writeFile(
    join(directory, '.bytecontent-install.json'),
    `${JSON.stringify({ deployment: 'docker-compose', version: releaseInfo.platformVersion }, null, 2)}\n`,
    { encoding: 'utf8', flag: 'wx' },
  );
  console.log(`Created ${directory}. Secret values were generated and not displayed.`);
  if (
    !(await confirm(
      'Pull the release images, start services, and apply migrations to this new database?',
    ))
  ) {
    console.log(
      'No services were started. Review .env.production, then run docker compose pull and up.',
    );
    return;
  }
  await runDocker(directory, ['pull']);
  await runDocker(directory, ['up', '-d']);
  process.loadEnvFile(join(directory, '.env.production'));
  const baseUrl = `https://${domain}`;
  console.log('Waiting for HTTPS and database readiness.');
  await waitReady(baseUrl);
  await setupOwner(baseUrl);
  console.log(`ByteContent is ready at ${baseUrl}. Sign in at ${baseUrl}/login.`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
