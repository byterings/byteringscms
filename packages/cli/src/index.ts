#!/usr/bin/env node
/**
 * bytecontent - developer CLI for the platform.
 *
 * Connection: --url / BYTECONTENT_URL (default http://localhost:4000) and
 * --api-key / BYTECONTENT_API_KEY (an API key with metadata scopes).
 */
import { readFileSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Command } from 'commander';
import { createClient, PlatformError, type PlatformClient } from '@bytecontent/sdk';
import { CliError, diffSchema, exportSchema, formatPlan, pushSchema, writeTypes } from './commands';
import { detectDeployment, loadReleaseSupport, runDoctor } from './lifecycle';
import {
  defaultEnvFile,
  installDocker,
  installSource,
  migrateSource,
  resolveEnvPath,
  setupOwner,
  startServices,
} from './install';

const cliPackage = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')) as {
  version: string;
};

const program = new Command();

program
  .name('bytecontent')
  .description('Developer CLI for the metadata-driven application platform')
  .option('--url <url>', 'API base URL', process.env.BYTECONTENT_URL ?? 'http://localhost:4000')
  .option(
    '--api-key <key>',
    'API key (or set BYTECONTENT_API_KEY)',
    process.env.BYTECONTENT_API_KEY,
  );

program
  .command('version')
  .description('Show CLI, platform release, and Node.js support versions')
  .option('--json', 'Print machine-readable version information')
  .action(async (opts: { json?: boolean }) => {
    const release = await loadReleaseSupport();
    const info = {
      cliVersion: cliPackage.version,
      platformVersion: release.platformVersion,
      nodeVersion: process.version,
      supportedNodeMajors: release.support.node.supportedMajorVersions,
      testedCombinations: release.compatibilityEvidence.results,
    };
    if (opts.json) console.log(JSON.stringify(info, null, 2));
    else {
      console.log(`ByteContent CLI ${info.cliVersion}`);
      console.log(`Platform release ${info.platformVersion}`);
      console.log(
        `Node.js ${info.nodeVersion} (supported major versions: ${info.supportedNodeMajors.join(', ')})`,
      );
      console.log(`Published compatibility results: ${info.testedCombinations.length}`);
    }
  });

program
  .command('doctor')
  .description('Check runtime support, installation, Docker, and API readiness')
  .option('--url <url>', 'API base URL')
  .option('--env-file <file>', 'Environment file to inspect')
  .option('--json', 'Print machine-readable checks')
  .action(async (opts: { url?: string; envFile?: string; json?: boolean }) => {
    const deployment = await detectDeployment(process.cwd());
    const envFile =
      opts.envFile ?? defaultEnvFile(deployment === 'docker-compose' ? 'docker' : 'source');
    const envPath = resolveEnvPath(process.cwd(), envFile);
    if (existsSync(envPath)) process.loadEnvFile(envPath);
    const url =
      opts.url ??
      process.env.BYTECONTENT_URL ??
      process.env.API_URL ??
      (process.env.DOMAIN ? `https://${process.env.DOMAIN}` : undefined) ??
      program.opts<{ url: string }>().url;
    const checks = await runDoctor(process.cwd(), url);
    if (opts.json) console.log(JSON.stringify({ checks }, null, 2));
    else {
      for (const check of checks) {
        const icon = check.status === 'pass' ? '✓' : check.status === 'warn' ? '!' : '✗';
        console.log(`${icon} ${check.name}: ${check.detail}`);
      }
    }
    if (checks.some((check) => check.status === 'fail')) process.exitCode = 1;
  });

program
  .command('install')
  .description('Configure a native source or Docker Compose installation')
  .option('--mode <mode>', 'Installation mode: source or docker', 'source')
  .action(async (opts: { mode: string }) => {
    if (opts.mode === 'source') await installSource(process.cwd());
    else if (opts.mode === 'docker') await installDocker(process.cwd());
    else throw new CliError('Installation mode must be source or docker.');
  });

program
  .command('migrate')
  .description('Apply pending database migrations to a native installation')
  .action(async () => migrateSource(process.cwd()));

program
  .command('start')
  .description('Start the native services or Docker Compose deployment')
  .option('--mode <mode>', 'Installation mode: source or docker')
  .action(async (opts: { mode?: string }) => {
    const detected = await detectDeployment(process.cwd());
    const mode = opts.mode ?? (detected === 'docker-compose' ? 'docker' : 'source');
    if (mode !== 'source' && mode !== 'docker') {
      throw new CliError('Installation mode must be source or docker.');
    }
    await startServices(process.cwd(), mode);
  });

program
  .command('setup')
  .description('Create the first tenant and administrator for this installation')
  .option(
    '--url <url>',
    'API base URL',
    process.env.BYTECONTENT_URL ?? process.env.API_URL ?? 'http://localhost:4000',
  )
  .option('--env-file <file>', 'Environment file containing SETUP_TOKEN', '')
  .action(async (opts: { url: string; envFile: string }) => {
    const detected = await detectDeployment(process.cwd());
    const envFile =
      opts.envFile || defaultEnvFile(detected === 'docker-compose' ? 'docker' : 'source');
    process.loadEnvFile(resolveEnvPath(process.cwd(), envFile));
    const baseUrl =
      process.env.BYTECONTENT_URL ??
      process.env.API_URL ??
      (process.env.DOMAIN ? `https://${process.env.DOMAIN}` : opts.url);
    // Keep the shared contract as the authoritative first-admin validation.
    await setupOwner(baseUrl, process.env.ADMIN_URL ?? baseUrl);
  });

function client(): PlatformClient {
  const { url, apiKey } = program.opts<{ url: string; apiKey?: string }>();
  if (!apiKey)
    throw new CliError('An API key is required: pass --api-key or set BYTECONTENT_API_KEY.');
  return createClient({ baseUrl: url, apiKey });
}

async function confirm(question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return /^y(es)?$/i.test((await rl.question(`${question} [y/N] `)).trim());
  } finally {
    rl.close();
  }
}

program
  .command('entities:list')
  .description('List entities of the tenant')
  .action(async () => {
    const entities = await client().entities.list();
    if (entities.length === 0) return console.log('No entities.');
    for (const e of entities) {
      console.log(
        `${e.key.padEnd(24)} ${e.name.padEnd(24)} ${String(e.fields.length).padStart(3)} fields  v${e.version}  ${e.status}`,
      );
    }
  });

program
  .command('export')
  .description('Write the schema to <dir>/entities/*.json')
  .option('-d, --dir <dir>', 'Project directory', '.')
  .action(async (opts: { dir: string }) => {
    const files = await exportSchema(client(), opts.dir);
    console.log(
      `Exported ${files.length} entit${files.length === 1 ? 'y' : 'ies'} to ${opts.dir}/entities`,
    );
  });

program
  .command('schema:diff')
  .description('Show what schema:push would change (read-only)')
  .option('-d, --dir <dir>', 'Project directory', '.')
  .option('--prune', 'Include deletions of entities/fields missing from the files')
  .action(async (opts: { dir: string; prune?: boolean }) => {
    console.log(formatPlan(await diffSchema(client(), opts.dir, opts.prune)));
  });

for (const name of ['schema:push', 'import']) {
  program
    .command(name)
    .description('Apply the schema files to the installation (shows a plan first)')
    .option('-d, --dir <dir>', 'Project directory', '.')
    .option('--prune', 'Delete entities/fields missing from the files')
    .option('-y, --yes', 'Do not ask for confirmation')
    .option('--allow-destructive', 'Allow deleting entities, fields and their data')
    .action(
      async (opts: { dir: string; prune?: boolean; yes?: boolean; allowDestructive?: boolean }) => {
        await pushSchema(client(), opts.dir, {
          ...opts,
          confirm,
          log: (line) => console.log(line),
        });
      },
    );
}

program
  .command('types')
  .description('Generate TypeScript interfaces for entity records')
  .option('-o, --out <file>', 'Output file', 'platform-types.ts')
  .action(async (opts: { out: string }) => {
    await writeTypes(client(), opts.out);
    console.log(`Wrote ${opts.out}`);
  });

program.parseAsync(process.argv).catch((error: unknown) => {
  if (error instanceof CliError) console.error(error.message);
  else if (error instanceof PlatformError)
    console.error(`API error ${error.status} ${error.code}: ${error.message}`);
  else console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
