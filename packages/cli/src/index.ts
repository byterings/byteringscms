#!/usr/bin/env node
/**
 * bytecontent - developer CLI for the platform.
 *
 * Connection: --url / BYTECONTENT_URL (default http://localhost:4000) and
 * --api-key / BYTECONTENT_API_KEY (an API key with metadata scopes).
 */
import { readFileSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseEnv } from 'node:util';
import { Command } from 'commander';
import { createClient, PlatformError, type PlatformClient } from '@byterings-dev/sdk';
import { CliError, diffSchema, exportSchema, formatPlan, pushSchema, writeTypes } from './commands';
import {
  formatPlugin,
  loadPluginRegistry,
  selectCompatiblePluginRelease,
  searchPlugins,
} from './marketplace';
import {
  detectPostgresMajor,
  installationTarget,
  installMarketplacePlugin,
} from './marketplace-install';
import { updateDocker } from './updater';
import { installLocalPlugin, listLockedPlugins, verifyLockedPlugins } from './plugins';
import { detectDeployment, loadReleaseSupport, runDoctor } from './lifecycle';
import {
  defaultEnvFile,
  installDocker,
  installSource,
  migrateSource,
  restartDockerApi,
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
      minimumSupportedNodeMajor:
        release.support.node.minimumMajorVersion ??
        Math.min(...release.support.node.supportedMajorVersions),
      testedNodeMajors:
        release.support.node.testedMajorVersions ?? release.support.node.supportedMajorVersions,
      testedCombinations: release.compatibilityEvidence.results,
    };
    if (opts.json) console.log(JSON.stringify(info, null, 2));
    else {
      console.log(`ByteContent CLI ${info.cliVersion}`);
      console.log(`Platform release ${info.platformVersion}`);
      console.log(
        `Node.js ${info.nodeVersion} (supported major versions: ${info.minimumSupportedNodeMajor} and later; tested: ${info.testedNodeMajors.join(', ')})`,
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
    const pinnedPlugins = await verifyLockedPlugins(process.cwd());
    checks.push({
      name: 'Plugin integrity',
      status: pinnedPlugins.some((plugin) => !plugin.valid) ? 'fail' : 'pass',
      detail:
        pinnedPlugins.length === 0
          ? 'no pinned local plugins'
          : `${pinnedPlugins.filter((plugin) => plugin.valid).length}/${pinnedPlugins.length} pinned plugin(s) match their lock file`,
    });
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
  .option('--tenancy-mode <mode>', 'Native tenancy mode: single or multi', 'single')
  .option('--skip-migrations', 'Write the native environment without applying migrations')
  .option('--database-details', 'Offer individual PostgreSQL connection settings')
  .option('--api-port <port>', 'Native API port', '4000')
  .option('--admin-port <port>', 'Native Admin Studio port', '3000')
  .action(
    async (opts: {
      mode: string;
      tenancyMode: string;
      skipMigrations?: boolean;
      databaseDetails?: boolean;
      apiPort: string;
      adminPort: string;
    }) => {
      if (opts.tenancyMode !== 'single' && opts.tenancyMode !== 'multi')
        throw new CliError('Tenancy mode must be single or multi.');
      const apiPort = Number(opts.apiPort);
      const adminPort = Number(opts.adminPort);
      if (
        [apiPort, adminPort].some((port) => !Number.isInteger(port) || port < 1 || port > 65535) ||
        apiPort === adminPort
      )
        throw new CliError('Choose two distinct ports between 1 and 65535.');
      if (opts.mode === 'source')
        await installSource(process.cwd(), {
          tenancyMode: opts.tenancyMode,
          skipMigrations: opts.skipMigrations,
          apiPort,
          adminPort,
          databaseDetails: opts.databaseDetails,
        });
      else if (opts.mode === 'docker') await installDocker(process.cwd());
      else throw new CliError('Installation mode must be source or docker.');
    },
  );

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

program
  .command('marketplace:search [query]')
  .description('Search the bundled plugin directory and show tested release availability')
  .action(async (query?: string) => {
    const { registry, source } = await loadPluginRegistry();
    const matches = searchPlugins(registry, query);
    if (matches.length === 0) return console.log('No plugins match this search.');
    for (const plugin of matches) {
      console.log(`${plugin.id.padEnd(24)} ${plugin.name} (${plugin.releases.length} releases)`);
    }
    console.log(
      `Catalog updated ${registry.updatedAt} (${source}). Use marketplace:show <id> for details.`,
    );
  });

program
  .command('marketplace:show <id>')
  .description('Inspect publisher, capabilities, artifacts, and compatibility evidence')
  .action(async (id: string) => {
    const { registry, source } = await loadPluginRegistry();
    const plugin = registry.plugins.find((entry) => entry.id === id);
    if (!plugin) throw new CliError(`Plugin ${id} is not listed in the bundled catalog.`);
    console.log(formatPlugin(plugin));
    console.log(`Catalog source: ${source}`);
  });

for (const [command, updating] of [
  ['marketplace:install', false],
  ['marketplace:update', true],
] as const) {
  program
    .command(`${command} <id> [version]`)
    .description(
      `${updating ? 'Update' : 'Install'} a pinned, compatibility-tested marketplace plugin`,
    )
    .action(async (id: string, requestedVersion?: string) => {
      const deployment = await detectDeployment(process.cwd());
      if (deployment !== 'native' && deployment !== 'docker-compose') {
        throw new CliError('Run this command inside a ByteContent installation directory.');
      }
      const { registry, source } = await loadPluginRegistry();
      const plugin = registry.plugins.find((entry) => entry.id === id);
      if (!plugin) throw new CliError(`Plugin ${id} is not listed in the marketplace catalog.`);
      const support = await loadReleaseSupport();
      const installEnvFile = defaultEnvFile(deployment === 'docker-compose' ? 'docker' : 'source');
      const installEnvPath = resolveEnvPath(process.cwd(), installEnvFile);
      if (existsSync(installEnvPath)) process.loadEnvFile(installEnvPath);
      const installedVersion =
        deployment === 'docker-compose'
          ? (parseEnv(await readFile(resolveEnvPath(process.cwd(), '.env.production'), 'utf8'))
              .BYTECONTENT_VERSION ?? support.platformVersion)
          : ((
              JSON.parse(await readFile(join(process.cwd(), 'package.json'), 'utf8')) as {
                version?: string;
              }
            ).version ?? support.platformVersion);
      const databaseUrl = process.env.DATABASE_URL;
      if (deployment === 'native' && !databaseUrl) {
        throw new CliError(`DATABASE_URL is required to verify plugin compatibility.`);
      }
      const postgresMajor = await detectPostgresMajor(process.cwd(), deployment, databaseUrl);
      const target = installationTarget(
        support,
        installedVersion,
        deployment,
        process.version,
        postgresMajor,
      );
      const release = selectCompatiblePluginRelease(plugin, target, requestedVersion);
      const lock = await listLockedPlugins(process.cwd());
      const current = lock.plugins[id];
      if (updating && !current) {
        throw new CliError(
          `${id} is not installed from the marketplace lock. Use marketplace:install.`,
        );
      }
      if (!updating && current)
        throw new CliError(`${id} is already installed; use marketplace:update.`);
      console.log(
        `Using ${source}; verifying release ${id}@${release.version} for the detected installation.`,
      );
      const changed = await installMarketplacePlugin(
        process.cwd(),
        plugin,
        release,
        target,
        updating,
        confirm,
      );
      if (changed && deployment === 'docker-compose') {
        await restartDockerApi(process.cwd());
        console.log('The Docker API restarted and verified its plugin lock pins.');
      } else if (changed) {
        console.log('Restart the native API service to load the plugin.');
      }
    });
}

program
  .command('plugins:list')
  .description('List locally pinned plugins and their content digests')
  .action(async () => {
    const lock = await listLockedPlugins(process.cwd());
    const entries = Object.entries(lock.plugins);
    if (entries.length === 0)
      return console.log('No plugins are pinned in .bytecontent/plugins.lock.json.');
    for (const [id, plugin] of entries) {
      console.log(
        `${id}@${plugin.version}  sha256:${plugin.sha256}  installed ${plugin.installedAt}`,
      );
    }
  });

program
  .command('plugins:verify')
  .description('Check installed local plugin files against their recorded SHA-256 digests')
  .action(async () => {
    const results = await verifyLockedPlugins(process.cwd());
    if (results.length === 0) return console.log('No locally pinned plugins to verify.');
    for (const result of results) {
      console.log(
        `${result.valid ? '✓' : '✗'} ${result.id}: ${result.valid ? 'matches lock' : 'digest/version mismatch or files missing'}`,
      );
    }
    if (results.some((result) => !result.valid)) process.exitCode = 1;
  });

for (const [command, updating] of [
  ['plugin:install', false],
  ['plugin:update', true],
] as const) {
  program
    .command(`${command} <directory>`)
    .description(
      `${updating ? 'Update' : 'Install'} a locally reviewed plugin into a native or Docker installation`,
    )
    .action(async (directory: string) => {
      const deployment = await detectDeployment(process.cwd());
      if (deployment !== 'native' && deployment !== 'docker-compose') {
        throw new CliError(
          'Run this command inside a ByteContent source or Docker installation directory.',
        );
      }
      const changed = await installLocalPlugin(process.cwd(), directory, updating, confirm);
      if (changed && deployment === 'docker-compose') {
        await restartDockerApi(process.cwd());
        console.log('The Docker API restarted and verified its plugin lock pins.');
      } else if (changed) {
        console.log('Restart the native API service to load the plugin.');
      }
    });
}

program
  .command('update:guide')
  .description('Show supported Node.js and CLI update instructions for this installation')
  .action(async () => {
    const release = await loadReleaseSupport();
    const minimumNode =
      release.support.node.minimumMajorVersion ??
      Math.min(...release.support.node.supportedMajorVersions);
    const testedNodes = (
      release.support.node.testedMajorVersions ?? release.support.node.supportedMajorVersions
    ).join(', ');
    const deployment = await detectDeployment(process.cwd());
    console.log(
      `Supported Node.js major versions: ${minimumNode} and later (tested: ${testedNodes})`,
    );
    console.log(`Current Node.js: ${process.version}`);
    console.log(`Current CLI: ${cliPackage.version}`);
    console.log(
      'Update a globally installed CLI with: npm install --global @byterings-dev/cli@latest',
    );
    console.log('With nvm, update Node.js with: nvm install 24 && nvm use 24');
    if (deployment === 'docker-compose') {
      console.log(
        'Update a Docker installation with: bytecontent update --mode docker --version <release>',
      );
    } else if (deployment === 'native') {
      console.log(
        'For a source checkout, follow docs/operations/releases.md and back up before migrations.',
      );
    }
  });

program
  .command('update')
  .description('Back up and update a Docker Compose installation to a tested release')
  .requiredOption('--version <version>', 'Target ByteContent platform release')
  .option('--mode <mode>', 'Installation mode: docker', 'docker')
  .action(async (opts: { version: string; mode: string }) => {
    if (opts.mode !== 'docker') {
      throw new CliError(
        'Automated updates currently support Docker Compose installations only. Use bytecontent update:guide for native source checkouts.',
      );
    }
    await updateDocker(process.cwd(), opts.version, confirm);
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
