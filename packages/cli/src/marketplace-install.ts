import {
  releaseSupportSchema,
  type PluginRegistry,
  type ReleaseSupport,
} from '@byterings-dev/contracts';
import { spawn } from 'node:child_process';
import { installLocalPlugin } from './plugins';
import {
  decodePluginArtifact,
  fetchPluginArtifact,
  materializeDecodedPluginArtifact,
  readLimitedResponse,
} from './marketplace';

export interface PluginInstallTarget {
  platformVersion: string;
  nodeMajor: number;
  postgresMajor: number;
  deployment: 'native' | 'docker-compose';
}

export function postgresMajorFromVersionNumber(value: string): number {
  const versionNumber = Number(value.trim());
  if (!Number.isInteger(versionNumber) || versionNumber < 100000) {
    throw new Error(`Could not parse PostgreSQL server version: ${value.trim()}`);
  }
  return Math.floor(versionNumber / 10000);
}

function capture(
  command: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
): Promise<string> {
  return new Promise((resolveResult, reject) => {
    const child = spawn(command, args, { cwd, env, stdio: ['ignore', 'pipe', 'ignore'] });
    const chunks: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.once('error', () =>
      reject(new Error(`Could not start ${command}; install it and retry.`)),
    );
    child.once('exit', (code) =>
      code === 0
        ? resolveResult(Buffer.concat(chunks).toString('utf8').trim())
        : reject(new Error(`${command} failed while checking the connected PostgreSQL server.`)),
    );
  });
}

export async function detectPostgresMajor(
  root: string,
  deployment: PluginInstallTarget['deployment'],
  databaseUrl?: string,
): Promise<number> {
  let version: string;
  if (deployment === 'docker-compose') {
    version = await capture(
      'docker',
      [
        'compose',
        '--env-file',
        '.env.production',
        '-f',
        'docker-compose.prod.yml',
        'exec',
        '-T',
        'postgres',
        'psql',
        '-U',
        'postgres',
        '-Atc',
        'SHOW server_version_num',
      ],
      root,
      process.env,
    );
  } else {
    if (!databaseUrl) throw new Error('DATABASE_URL is required to check PostgreSQL support.');
    const url = new URL(databaseUrl);
    if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
      throw new Error('The configured DATABASE_URL is not a PostgreSQL URL.');
    }
    const env = { ...process.env };
    for (const key of ['DATABASE_URL', 'POSTGRES_PASSWORD', 'APP_DB_PASSWORD']) delete env[key];
    env.PGHOST = url.hostname;
    env.PGPORT = url.port || '5432';
    env.PGDATABASE = decodeURIComponent(url.pathname.slice(1));
    env.PGUSER = decodeURIComponent(url.username);
    env.PGPASSWORD = decodeURIComponent(url.password);
    env.PGSSLMODE = url.searchParams.get('sslmode') ?? env.PGSSLMODE ?? 'prefer';
    version = await capture('psql', ['--no-psqlrc', '-Atc', 'SHOW server_version_num'], root, env);
  }
  return postgresMajorFromVersionNumber(version);
}

export function verifyPluginReleaseEvidence(
  report: ReleaseSupport,
  pluginId: string,
  pluginVersion: string,
  target: PluginInstallTarget,
): boolean {
  return (
    report.platformVersion === target.platformVersion &&
    report.pluginCompatibilityEvidence.results.some(
      (result) =>
        result.pluginId === pluginId &&
        result.pluginVersion === pluginVersion &&
        result.platformVersion === target.platformVersion &&
        result.nodeMajor === target.nodeMajor &&
        result.postgresMajor === target.postgresMajor &&
        result.deployment === target.deployment &&
        result.result === 'passed',
    )
  );
}

export async function installMarketplacePlugin(
  rootPath: string,
  plugin: PluginRegistry['plugins'][number],
  release: PluginRegistry['plugins'][number]['releases'][number],
  target: PluginInstallTarget,
  update: boolean,
  confirm: (question: string) => Promise<boolean>,
): Promise<boolean> {
  if (
    !release.testedPlatformVersions.includes(target.platformVersion) ||
    !release.testedNodeMajors.includes(target.nodeMajor) ||
    !release.testedPostgresMajors.includes(target.postgresMajor) ||
    !release.testedDeployments.includes(target.deployment)
  ) {
    throw new Error(
      `${plugin.id}@${release.version} has no published test result for platform ${target.platformVersion}, Node ${target.nodeMajor}, PostgreSQL ${target.postgresMajor}, ${target.deployment}.`,
    );
  }
  if (!release.compatibilityReportUrl) {
    throw new Error(`${plugin.id}@${release.version} has no compatibility report URL.`);
  }
  const reportUrl = new URL(release.compatibilityReportUrl);
  if (reportUrl.protocol !== 'https:') throw new Error('Compatibility reports must use HTTPS.');
  const reportResponse = await fetch(reportUrl, { signal: AbortSignal.timeout(15000) });
  if (!reportResponse.ok) {
    throw new Error(
      `Could not download plugin compatibility report (HTTP ${reportResponse.status}).`,
    );
  }
  const reportBytes = await readLimitedResponse(
    reportResponse,
    5 * 1024 * 1024,
    'Compatibility report',
  );
  const report = releaseSupportSchema.parse(JSON.parse(reportBytes.toString('utf8')));
  if (!verifyPluginReleaseEvidence(report, plugin.id, release.version, target)) {
    throw new Error(
      'Compatibility report does not contain a passing result for this installation.',
    );
  }

  const bytes = await fetchPluginArtifact(release.artifactUrl);
  const decoded = decodePluginArtifact(bytes, release.sha256, plugin.id, release.version);
  const manifest = decoded.artifact.manifest;
  if (
    manifest.name !== plugin.name ||
    JSON.stringify([...manifest.capabilities].sort()) !==
      JSON.stringify([...plugin.capabilities].sort())
  ) {
    throw new Error('Catalog publisher/name/capabilities do not match the plugin artifact.');
  }
  const temporary = await materializeDecodedPluginArtifact(decoded);
  try {
    return await installLocalPlugin(rootPath, temporary.path, update, (question) =>
      confirm(
        `Publisher: ${plugin.publisher}\nRepository: ${plugin.repository}\nCompatibility report: ${release.compatibilityReportUrl}\n${question}`,
      ),
    );
  } finally {
    await temporary.cleanup();
  }
}

export function installationTarget(
  support: ReleaseSupport,
  platformVersion: string,
  deployment: 'native' | 'docker-compose',
  nodeVersion: string,
  postgresMajor: number,
): PluginInstallTarget {
  const nodeMajor =
    deployment === 'native'
      ? Number(nodeVersion.replace(/^v/, '').split('.')[0])
      : support.support.node.supportedMajorVersions[0];
  if (!nodeMajor) throw new Error('No supported Node.js version is configured.');
  const minimumNodeMajor =
    support.support.node.minimumMajorVersion ??
    Math.min(...support.support.node.supportedMajorVersions);
  if (nodeMajor < minimumNodeMajor) {
    throw new Error(
      `Node.js ${nodeMajor} is outside the CLI support policy (requires ${minimumNodeMajor}+).`,
    );
  }
  if (!support.support.postgres.supportedMajorVersions.includes(postgresMajor)) {
    throw new Error(`Connected PostgreSQL ${postgresMajor} is outside the CLI support policy.`);
  }
  if (!support.support.deployments.includes(deployment)) {
    throw new Error(`Installation type ${deployment} is not supported by this CLI release.`);
  }
  return { platformVersion, nodeMajor, postgresMajor, deployment };
}
