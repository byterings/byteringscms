import { randomBytes } from 'node:crypto';
import { access, chmod, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { setupRequestSchema } from '@byterings-dev/contracts';

export type InstallMode = 'source' | 'docker';

export function makeSecret(): string {
  return randomBytes(32).toString('base64url');
}

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63);
}

export function serializeEnvironment(values: Record<string, string>): string {
  return `${Object.entries(values)
    .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
    .join('\n')}\n`;
}

export function maskDatabaseUrl(value: string): string {
  try {
    const url = new URL(value);
    if (!/^postgres(ql)?:$/.test(url.protocol)) return '(invalid PostgreSQL URL)';
    return `${url.protocol}//${url.username ? `${decodeURIComponent(url.username)}:` : ''}***@${url.host}${url.pathname}`;
  } catch {
    return '(invalid PostgreSQL URL)';
  }
}

export function isValidDomain(value: string): boolean {
  if (value.length > 253 || value.split('.').length < 2) return false;
  return value
    .split('.')
    .every((label) => /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(label));
}

export async function writePrivateConfig(path: string, contents: string): Promise<void> {
  try {
    await writeFile(path, contents, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'EEXIST') {
      throw new Error(
        `${path} already exists; it was left unchanged. Review it and use start or doctor.`,
      );
    }
    throw error;
  }
  await chmod(path, 0o600);
}

export function ask(question: string, defaultValue = ''): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return rl
    .question(`${question}${defaultValue ? ` [${defaultValue}]` : ''}: `)
    .then((answer) => answer.trim() || defaultValue)
    .finally(() => rl.close());
}

export async function askSecret(question: string): Promise<string> {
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

export async function confirm(question: string): Promise<boolean> {
  return /^(y|yes)$/i.test(await ask(`${question} [y/N]`));
}

export function run(
  command: string,
  args: string[],
  cwd: string,
  env = process.env,
  input?: string,
): Promise<void> {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: input === undefined ? 'inherit' : ['pipe', 'inherit', 'inherit'],
      shell: process.platform === 'win32',
    });
    child.once('error', () => reject(new Error(`Could not start ${command}. Is it installed?`)));
    child.once('exit', (code) =>
      code === 0
        ? resolveRun()
        : reject(new Error(`${command} exited with status ${code ?? 'unknown'}`)),
    );
    if (input !== undefined && child.stdin) {
      child.stdin.once('error', reject);
      child.stdin.end(input);
    }
  });
}

interface NativeInstallOptions {
  tenancyMode?: 'single' | 'multi';
  skipMigrations?: boolean;
  apiPort?: number;
  adminPort?: number;
  databaseDetails?: boolean;
}

async function askDatabaseUrl(details: boolean): Promise<string> {
  if (!details) return askSecret('PostgreSQL application-role connection URL (input hidden)');
  for (;;) {
    const method = (await ask('PostgreSQL connection (details or url)', 'details')).toLowerCase();
    if (method === 'url')
      return askSecret('PostgreSQL application-role connection URL (input hidden)');
    if (method !== 'details') {
      console.log('Choose details or url.');
      continue;
    }
    const host = await ask('Database host', 'localhost');
    const port = await ask('Database port', '5432');
    const database = await ask('Database name', 'bytecontent');
    const user = await ask('Database user', 'bytecontent');
    const password = await askSecret('Database password (input hidden)');
    const ssl = await confirm('Require TLS for PostgreSQL?');
    try {
      const url = new URL(
        `postgresql://${host.includes(':') && !host.startsWith('[') ? `[${host}]` : host}:${port}`,
      );
      if (
        !url.hostname ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        (url.pathname && url.pathname !== '/') ||
        !Number.isInteger(Number(port)) ||
        Number(port) < 1 ||
        Number(port) > 65535
      )
        throw new Error('Invalid database endpoint.');
      url.username = encodeURIComponent(user);
      url.password = encodeURIComponent(password);
      url.pathname = '/' + encodeURIComponent(database);
      if (ssl) url.searchParams.set('sslmode', 'require');
      return url.toString();
    } catch {
      console.log('Invalid PostgreSQL host or port. Enter the connection details again.');
    }
  }
}

export async function installSource(
  rootPath: string,
  {
    tenancyMode = 'single',
    skipMigrations = false,
    apiPort = 4000,
    adminPort = 3000,
    databaseDetails = false,
  }: NativeInstallOptions = {},
): Promise<void> {
  const root = resolve(rootPath);
  await access(join(root, 'pnpm-workspace.yaml'));
  await access(join(root, 'apps', 'api', 'prisma', 'schema.prisma'));
  const envPath = join(root, '.env');
  const databaseUrl = await askDatabaseUrl(databaseDetails);
  let parsed: URL;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    throw new Error('Enter a valid postgresql:// connection URL.');
  }
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) {
    throw new Error('The database URL must use postgresql://.');
  }
  console.log(`Checking database connection: ${maskDatabaseUrl(databaseUrl)}`);
  const databaseEnv = { ...process.env, DATABASE_URL: databaseUrl };
  await run(
    'pnpm',
    [
      '--filter',
      '@byterings-dev/api',
      'exec',
      'prisma',
      'db',
      'execute',
      '--schema',
      'prisma/schema.prisma',
      '--stdin',
    ],
    root,
    databaseEnv,
    `DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)) THEN
        RAISE EXCEPTION 'Use a PostgreSQL application role without superuser or BYPASSRLS privileges.';
      END IF;
    END $$;
    `,
  );

  const config = serializeEnvironment({
    NODE_ENV: 'development',
    PORT: String(apiPort),
    LOG_FORMAT: 'pretty',
    DATABASE_URL: databaseUrl,
    TENANCY_MODE: tenancyMode,
    CORS_ORIGINS: `http://localhost:${adminPort}`,
    API_URL: `http://localhost:${apiPort}`,
    ADMIN_URL: `http://localhost:${adminPort}`,
    APP_PUBLIC_URL: `http://localhost:${adminPort}`,
    ADMIN_PORT: String(adminPort),
    SETUP_TOKEN: makeSecret(),
  });
  await writePrivateConfig(envPath, config);
  console.log('Wrote .env with mode 0600. Secret values are not printed.');
  if (skipMigrations) return;
  if (
    !(await confirm('Apply pending database migrations now? This changes the configured database.'))
  ) {
    console.log('No migrations were applied. Run `bytecontent migrate` after reviewing .env.');
    return;
  }
  await run('pnpm', ['db:deploy'], root, databaseEnv);
  console.log(
    'Installation files and database are ready. Run `bytecontent start`, then `bytecontent setup`.',
  );
}

export async function installDocker(rootPath: string): Promise<void> {
  const root = resolve(rootPath);
  const envPath = join(root, '.env.production');
  await access(join(root, 'docker-compose.prod.yml'));
  const domain = (await ask('Public domain with DNS pointing to this server')).toLowerCase();
  if (!isValidDomain(domain))
    throw new Error('Enter a valid domain name without a scheme or path.');
  const contents = serializeEnvironment({
    DOMAIN: domain,
    APP_PUBLIC_URL: `https://${domain}`,
    POSTGRES_PASSWORD: makeSecret(),
    APP_DB_PASSWORD: makeSecret(),
    SETUP_TOKEN: makeSecret(),
    TENANCY_MODE: 'single',
    COOKIE_SECURE: 'true',
    LOG_LEVEL: 'info',
  });
  await writePrivateConfig(envPath, contents);
  console.log(
    'Wrote .env.production with mode 0600. Keep this file out of Git and backups not encrypted.',
  );
  const compose = ['compose', '--env-file', '.env.production', '-f', 'docker-compose.prod.yml'];
  if (
    await access(join(root, 'docker-compose.build.yml')).then(
      () => true,
      () => false,
    )
  ) {
    compose.push('-f', 'docker-compose.build.yml');
  }
  await run('docker', [...compose, 'config', '-q'], root);
  if (
    !(await confirm(
      'Start the production services and apply pending database migrations? This changes the configured database.',
    ))
  ) {
    console.log(
      'Services were not started. Run `bytecontent start --mode docker` after reviewing .env.production.',
    );
    return;
  }
  await run('docker', [...compose, 'up', '-d', '--build'], root);
  process.loadEnvFile(envPath);
  console.log('Waiting for the HTTPS endpoint before creating the first administrator.');
  await waitForApi(`https://${domain}`);
  await setupOwner(`https://${domain}`);
}

export async function migrateSource(rootPath: string): Promise<void> {
  const root = resolve(rootPath);
  process.loadEnvFile(join(root, '.env'));
  if (!process.env.DATABASE_URL)
    throw new Error('DATABASE_URL is missing from .env. Run `bytecontent install` first.');
  if (
    !(await confirm(
      'Apply pending migrations to DATABASE_URL? This changes the configured database.',
    ))
  ) {
    console.log('Cancelled. No migrations were applied.');
    return;
  }
  await run('pnpm', ['db:deploy'], root);
}

export async function startServices(rootPath: string, mode: InstallMode): Promise<void> {
  const root = resolve(rootPath);
  if (mode === 'docker') {
    const envFile = access(join(root, '.env.production')).then(
      () => '.env.production',
      () => '.env',
    );
    const file = await envFile;
    const compose = ['compose', '--env-file', file, '-f', 'docker-compose.prod.yml'];
    const hasBuildOverride = await access(join(root, 'docker-compose.build.yml')).then(
      () => true,
      () => false,
    );
    if (hasBuildOverride) compose.push('-f', 'docker-compose.build.yml');
    await run('docker', [...compose, 'up', '-d', ...(hasBuildOverride ? ['--build'] : [])], root);
    console.log('Docker services are running.');
    return;
  }

  process.loadEnvFile(join(root, '.env'));
  const common = Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      ['PATH', 'HOME', 'USERPROFILE', 'SystemRoot', 'ComSpec', 'PNPM_HOME', 'TMP', 'TEMP'].includes(
        key,
      ),
    ),
  );
  const api = spawn('pnpm', ['--filter', '@byterings-dev/api', 'dev'], {
    cwd: root,
    env: process.env,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  const admin = spawn(
    'pnpm',
    [
      '--filter',
      '@byterings-dev/admin',
      'exec',
      'next',
      'dev',
      '--port',
      process.env.ADMIN_PORT ?? '3000',
    ],
    {
      cwd: root,
      env: {
        ...common,
        NODE_ENV: 'development',
        API_URL: process.env.API_URL ?? 'http://localhost:4000',
        PORT: process.env.ADMIN_PORT ?? '3000',
      },
      stdio: 'inherit',
      shell: process.platform === 'win32',
    },
  );
  await new Promise<void>((resolveStart, reject) => {
    let stopping = false;
    const stop = () => {
      if (stopping) return;
      stopping = true;
      api.kill('SIGTERM');
      admin.kill('SIGTERM');
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    let stopped = 0;
    const exited = (code: number | null) => {
      stopped += 1;
      if (!stopping) {
        stop();
        reject(new Error(`A ByteContent service stopped unexpectedly (${code ?? 'signal'}).`));
      } else if (stopped === 2) resolveStart();
    };
    api.once('exit', exited);
    admin.once('exit', exited);
    api.once('error', (error) => {
      stop();
      reject(error);
    });
    admin.once('error', (error) => {
      stop();
      reject(error);
    });
  });
}

export async function restartDockerApi(rootPath: string): Promise<void> {
  const env = { ...process.env };
  for (const key of [
    'DATABASE_URL',
    'POSTGRES_PASSWORD',
    'APP_DB_PASSWORD',
    'SETUP_TOKEN',
    'S3_SECRET_ACCESS_KEY',
  ]) {
    delete env[key];
  }
  await run(
    'docker',
    ['compose', '--env-file', '.env.production', '-f', 'docker-compose.prod.yml', 'restart', 'api'],
    resolve(rootPath),
    env,
  );
}

export async function setupOwner(
  baseUrl: string,
  adminUrl = process.env.ADMIN_URL ?? baseUrl,
): Promise<void> {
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
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token) headers['x-setup-token'] = token;
  const status = await fetch(new URL('/api/v1/setup/status', baseUrl), {
    signal: AbortSignal.timeout(5000),
  });
  if (!status.ok) throw new Error(`Could not check setup status (HTTP ${status.status}).`);
  const statusBody = (await status.json()) as { data?: { initialized?: boolean } };
  if (statusBody.data?.initialized)
    throw new Error('This installation is already set up. Sign in instead.');
  const response = await fetch(new URL('/api/v1/setup', baseUrl), {
    method: 'POST',
    headers,
    body: JSON.stringify(input.data),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? `First-run setup failed (HTTP ${response.status}).`);
  }
  console.log(`First administrator created. Sign in at ${adminUrl}/login.`);
}

async function waitForApi(baseUrl: string): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(new URL('/api/v1/health/ready', baseUrl), {
        signal: AbortSignal.timeout(3000),
      });
      if (response.ok) return;
    } catch {
      // Startup includes database migrations and first-time HTTPS provisioning.
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 2000));
  }
  throw new Error(
    `Services started, but ${baseUrl} is not ready. Check DNS and ports 80/443, then run "bytecontent setup --env-file .env.production --url ${baseUrl}".`,
  );
}

export function defaultEnvFile(mode: InstallMode): string {
  return mode === 'docker' ? '.env.production' : '.env';
}

export function resolveEnvPath(cwd: string, file: string): string {
  return resolve(cwd, file || defaultEnvFile('source'));
}
