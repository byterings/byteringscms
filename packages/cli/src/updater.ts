import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import { chmod, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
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
    child.once('exit', (code) =>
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
    await chmod(temporary, 0o600);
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
): Promise<{ bytes: number; sha256: string }> {
  const child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'inherit'] });
  const stream = pipeline(
    child.stdout!,
    createWriteStream(outputPath, { mode: 0o600, flags: 'wx' }),
  );
  const result = new Promise<void>((resolveResult, reject) => {
    child.once('error', () => reject(new Error(`Could not start ${command}. Is it installed?`)));
    child.once('exit', (code) =>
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

export async function updateDocker(
  rootPath: string,
  version: string,
  confirm: (question: string) => Promise<boolean>,
): Promise<void> {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Enter a release version such as 1.2.3.');
  const root = resolve(rootPath);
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
  const currentVersion = config.BYTECONTENT_VERSION ?? '0.1.0';
  if (currentVersion === version) throw new Error(`This installation already uses ${version}.`);

  console.log(`Checking release ${version} compatibility evidence...`);
  await fetchReleaseManifest(version);
  const compose = composeArgs('.env.production');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupDir = join(root, 'backups', `pre-update-${stamp}-${randomUUID().slice(0, 8)}`);
  await mkdir(backupDir, { recursive: true, mode: 0o700 });
  const dbDumpFile = join(backupDir, 'database.dump');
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
    dbDumpFile,
  );
  const mediaFile = join(backupDir, 'media.tar');
  const media = await archiveCommand(
    'docker',
    [
      ...compose,
      'exec',
      '-T',
      'api',
      'tar',
      '--format=ustar',
      '-C',
      '/data/storage',
      '-cf',
      '-',
      '.',
    ],
    root,
    mediaFile,
  );
  const pgDumpVersion = (
    await captured('docker', [...compose, 'exec', '-T', 'postgres', 'pg_dump', '--version'], root)
  )
    .toString('utf8')
    .trim();
  const manifest = {
    format: 1,
    createdAt: new Date().toISOString(),
    pgDumpVersion,
    from: currentVersion,
    to: version,
    database: { file: 'database.dump', ...database },
    storage: { file: 'media.tar', ...media },
  };
  await writeFile(join(backupDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, {
    mode: 0o600,
    flag: 'wx',
  });
  await chmod(backupDir, 0o700);
  console.log(`Database and media backups written to ${backupDir}.`);
  if (!(await confirm(`Update to ${version}? The release will run database migrations.`))) {
    console.log('Cancelled; the verified backup was retained and services were not changed.');
    return;
  }

  const replacement = `BYTECONTENT_VERSION="${version}"`;
  const nextEnv = /^BYTECONTENT_VERSION=.*$/m.test(currentEnv)
    ? currentEnv.replace(/^BYTECONTENT_VERSION=.*$/m, replacement)
    : `${currentEnv.trimEnd()}\n${replacement}\n`;
  await atomicWrite(envPath, nextEnv);
  try {
    await captured('docker', [...compose, 'pull'], root);
    await captured('docker', [...compose, 'up', '-d'], root);
    const deadline = Date.now() + 120_000;
    let ready = false;
    while (Date.now() < deadline) {
      try {
        const response = await fetch(`https://${domain}/api/v1/health/ready`, {
          signal: AbortSignal.timeout(3000),
        });
        if (response.ok) {
          ready = true;
          break;
        }
      } catch {
        /* service is still starting */
      }
      await new Promise((resolveWait) => setTimeout(resolveWait, 3000));
    }
    if (!ready) throw new Error('Updated services did not become ready within two minutes.');
    console.log(`ByteContent ${version} is ready. Backup: ${backupDir}`);
  } catch (error) {
    await atomicWrite(envPath, currentEnv);
    try {
      await captured('docker', [...compose, 'up', '-d'], root);
    } catch {
      /* report below */
    }
    throw new Error(
      `Update failed; restored the previous image pin and attempted service rollback. Database migrations may require restoring ${backupDir}. Original error: ${error instanceof Error ? error.message : error}`,
    );
  }
}
