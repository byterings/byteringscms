import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { parseEnv } from 'node:util';
import { releaseSupportSchema } from '@byterings-dev/contracts';

function captured(
  command: string,
  args: string[],
  cwd: string,
  env = process.env,
): Promise<Buffer> {
  return new Promise((resolveResult, reject) => {
    const child = spawn(command, args, { cwd, env, stdio: ['ignore', 'pipe', 'inherit'] });
    const chunks: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.once('error', () => reject(new Error(`Could not start ${command}. Is it installed?`)));
    child.once('close', (code) =>
      code === 0
        ? resolveResult(Buffer.concat(chunks))
        : reject(new Error(`${command} exited with status ${code ?? 'unknown'}`)),
    );
  });
}

export function hasDockerCompatibility(
  manifest: ReturnType<typeof releaseSupportSchema.parse>,
  version: string,
): boolean {
  return (
    manifest.platformVersion === version &&
    manifest.compatibilityEvidence.results.some(
      (result) =>
        result.deployment === 'docker-compose' &&
        result.result === 'passed' &&
        manifest.support.node.supportedMajorVersions.includes(result.nodeMajor) &&
        manifest.support.postgres.supportedMajorVersions.includes(result.postgresMajor),
    )
  );
}

export async function fetchReleaseManifest(
  version: string,
): Promise<ReturnType<typeof releaseSupportSchema.parse>> {
  const response = await fetch(
    `https://github.com/byterings/byteringscms/releases/download/v${version}/release-compatibility.json`,
    { signal: AbortSignal.timeout(15000) },
  );
  if (!response.ok)
    throw new Error(
      `No compatibility report found for release ${version} (HTTP ${response.status}).`,
    );
  const manifest = releaseSupportSchema.parse(await response.json());
  if (!hasDockerCompatibility(manifest, version)) {
    throw new Error(`Release ${version} has no passing Docker/PostgreSQL compatibility evidence.`);
  }
  return manifest;
}

function composeArgs(versionFile: string): string[] {
  return ['compose', '--env-file', versionFile, '-f', 'docker-compose.prod.yml'];
}

async function atomicWrite(path: string, contents: string): Promise<void> {
  const temporary = `${path}.tmp-${randomUUID()}`;
  try {
    await writeFile(temporary, contents, { mode: 0o600, flag: 'wx' });
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

async function archiveCommand(
  command: string,
  args: string[],
  cwd: string,
  outputPath: string,
  env: NodeJS.ProcessEnv,
): Promise<{ bytes: number; sha256: string }> {
  const child = spawn(command, args, { cwd, env, stdio: ['ignore', 'pipe', 'inherit'] });
  const stream = pipeline(
    child.stdout!,
    createWriteStream(outputPath, { mode: 0o600, flags: 'wx' }),
  );
  const result = new Promise<void>((resolveResult, reject) => {
    child.once('error', () => reject(new Error(`Could not start ${command}. Is it installed?`)));
    child.once('close', (code) =>
      code === 0
        ? resolveResult()
        : reject(new Error(`${command} exited with status ${code ?? 'unknown'}`)),
    );
  });
  await Promise.all([stream, result]);
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(outputPath)) digest.update(chunk as Buffer);
  return { bytes: (await stat(outputPath)).size, sha256: digest.digest('hex') };
}

async function waitUntilReady(domain: string): Promise<void> {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`https://${domain}/api/v1/health/ready`, {
        signal: AbortSignal.timeout(3000),
      });
      if (response.ok) return;
    } catch {
      // The proxy or API may still be starting.
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 3000));
  }
  throw new Error('Services did not become ready within two minutes.');
}

export async function updateDocker(
  rootPath: string,
  version: string,
  confirm: (question: string) => Promise<boolean>,
): Promise<void> {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Enter a release version such as 1.2.3.');
  const root = resolve(rootPath);
  const lockPath = join(root, '.bytecontent-update.lock');
  const lock = await open(lockPath, 'wx', 0o600).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'EEXIST') throw new Error(`An update is already locked at ${lockPath}.`);
    throw error;
  });
  try {
    await applyDockerUpdate(root, version, confirm);
  } finally {
    await lock.close();
    await rm(lockPath);
  }
}

async function applyDockerUpdate(
  root: string,
  version: string,
  confirm: (question: string) => Promise<boolean>,
): Promise<void> {
  const envPath = join(root, '.env.production');
  const currentEnv = await readFile(envPath, 'utf8');
  const config = parseEnv(currentEnv);
  const domain = config.DOMAIN;
  if (!domain)
    throw new Error('DOMAIN is missing from .env.production. Run bytecontent doctor first.');
  if (config.STORAGE_DRIVER && config.STORAGE_DRIVER !== 'local') {
    throw new Error(
      'Automatic pre-update media backups currently cover the local Docker volume only. Back up the configured object store before updating.',
    );
  }

  const compose = composeArgs('.env.production');
  const env = { ...process.env };
  delete env.BYTECONTENT_VERSION;
  const docker = (args: string[], composeEnv = env) =>
    captured('docker', [...compose, ...args], root, composeEnv);
  const resolvedImages = (await docker(['config', '--images', 'api'])).toString().split(/\s+/);
  const currentVersion = resolvedImages
    .map((image) => /(?:^|\/)bytecontent-api:(\d+\.\d+\.\d+)$/.exec(image)?.[1])
    .find(Boolean);
  if (!currentVersion)
    throw new Error('Could not determine the current ByteContent API image version.');
  if (currentVersion === version) throw new Error(`This installation already uses ${version}.`);

  console.log(`Checking release ${version} compatibility evidence...`);
  await fetchReleaseManifest(version);
  if (
    !(await confirm(
      `Update to ${version}? This will pause the API, back up data, and run database migrations.`,
    ))
  ) {
    console.log('Cancelled. Services and data were left unchanged.');
    return;
  }

  // Fetch the candidate while the running deployment can still serve requests.
  await docker(['--profile', 'jobs', 'pull', 'api', 'admin', 'maintenance'], {
    ...env,
    BYTECONTENT_VERSION: version,
  });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupDir = join(root, 'backups', `pre-update-${stamp}-${randomUUID().slice(0, 8)}`);
  await mkdir(backupDir, { recursive: true, mode: 0o700 });
  let changedPin = false;
  try {
    await docker(['stop', 'api']);
    const database = await archiveCommand(
      'docker',
      [
        ...compose,
        'exec',
        '-T',
        'postgres',
        'sh',
        '-c',
        'PGPASSWORD="$POSTGRES_PASSWORD" pg_dump -U postgres -d byterings -Fc',
      ],
      root,
      join(backupDir, 'database.dump'),
      env,
    );
    const media = await archiveCommand(
      'docker',
      [
        ...compose,
        'run',
        '--rm',
        '--no-deps',
        '-T',
        '--entrypoint',
        'tar',
        'api',
        '--format=ustar',
        '-C',
        '/data/storage',
        '-cf',
        '-',
        '.',
      ],
      root,
      join(backupDir, 'media.tar'),
      env,
    );
    const manifest = {
      format: 1,
      createdAt: new Date().toISOString(),
      pgDumpVersion: (await docker(['exec', '-T', 'postgres', 'pg_dump', '--version']))
        .toString()
        .trim(),
      from: currentVersion,
      to: version,
      database: { file: 'database.dump', ...database },
      storage: { file: 'media.tar', ...media },
    };
    await writeFile(join(backupDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, {
      mode: 0o600,
      flag: 'wx',
    });
    console.log(`Database and media backups written to ${backupDir}.`);

    const replacement = `BYTECONTENT_VERSION="${version}"`;
    const pinLine = /^[ \t]*(?:export[ \t]+)?BYTECONTENT_VERSION[ \t]*=.*$/gm;
    let nextEnv = pinLine.test(currentEnv)
      ? currentEnv.replace(pinLine, replacement)
      : `${currentEnv.trimEnd()}\n${replacement}\n`;
    // Older server installs omitted this setting from their generated env file.
    if (!config.APP_PUBLIC_URL)
      nextEnv = `${nextEnv.trimEnd()}\nAPP_PUBLIC_URL=${JSON.stringify(`https://${domain}`)}\n`;
    await atomicWrite(envPath, nextEnv);
    changedPin = true;
    await docker(['up', '-d', '--pull', 'never']);
    await waitUntilReady(domain);
    console.log(`ByteContent ${version} is ready. Backup: ${backupDir}`);
  } catch (error) {
    if (changedPin) await atomicWrite(envPath, currentEnv);
    let restarted = false;
    try {
      await docker(['up', '-d', '--pull', 'never']);
      await waitUntilReady(domain);
      restarted = true;
    } catch {
      // The old image may need the pre-update database restored first.
    }
    const result = restarted
      ? 'The previous release is ready.'
      : 'The previous release did not recover.';
    const backupNote = changedPin
      ? ` Inspect and restore the pre-update backup at ${backupDir} if needed.`
      : ' The migration-bearing rollout did not start.';
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Update failed. ${result}${backupNote} ${reason}`, { cause: error });
  }
}
