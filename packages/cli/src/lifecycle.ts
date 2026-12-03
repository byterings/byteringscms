import { spawn } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join, resolve } from 'node:path';
import { releaseSupportSchema, type ReleaseSupport } from '@byterings-dev/contracts';

export interface DoctorCheck {
  name: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
}

const metadataPath = join(__dirname, '..', 'release-support.json');

export async function loadReleaseSupport(): Promise<ReleaseSupport> {
  return releaseSupportSchema.parse(JSON.parse(await readFile(metadataPath, 'utf8')));
}

export function nodeSupportCheck(
  version: string,
  support: ReleaseSupport['support']['node'],
): DoctorCheck {
  const major = Number(version.replace(/^v/, '').split('.')[0]);
  const supported =
    support.minimumMajorVersion !== undefined
      ? major >= support.minimumMajorVersion
      : support.supportedMajorVersions.includes(major);
  if (supported)
    return {
      name: 'Node.js',
      status: 'pass',
      detail:
        support.minimumMajorVersion === undefined
          ? `${version} (supported major version)`
          : `${version} (supported; minimum major ${support.minimumMajorVersion})`,
    };
  return {
    name: 'Node.js',
    status: 'fail',
    detail:
      support.minimumMajorVersion === undefined
        ? `${version} (unsupported)`
        : `${version} (unsupported; minimum major ${support.minimumMajorVersion})`,
  };
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

export async function detectDeployment(
  cwd: string,
): Promise<'native' | 'docker-compose' | 'unknown'> {
  const root = resolve(cwd);
  if (
    (await exists(join(root, '.env.production'))) &&
    (await exists(join(root, 'docker-compose.prod.yml')))
  )
    return 'docker-compose';
  if ((await exists(join(root, 'pnpm-workspace.yaml'))) && (await exists(join(root, 'apps/api'))))
    return 'native';
  if (await exists(join(root, 'docker-compose.prod.yml'))) return 'docker-compose';
  return 'unknown';
}

async function commandWorks(command: string, args: string[]): Promise<boolean> {
  return await new Promise((resolveResult) => {
    const child = spawn(command, args, { stdio: 'ignore' });
    child.once('error', () => resolveResult(false));
    child.once('exit', (code) => resolveResult(code === 0));
  });
}

async function checkDocker(): Promise<DoctorCheck> {
  if (!(await commandWorks('docker', ['compose', 'version']))) {
    return { name: 'Docker Compose', status: 'fail', detail: 'Docker Compose v2 not found' };
  }
  if (!(await commandWorks('docker', ['info', '--format', '{{.ServerVersion}}']))) {
    return {
      name: 'Docker daemon',
      status: 'fail',
      detail: 'daemon is unavailable or the current user lacks access',
    };
  }
  return { name: 'Docker Compose', status: 'pass', detail: 'Compose v2 and daemon available' };
}

export async function checkApiReady(baseUrl: string): Promise<DoctorCheck> {
  try {
    const response = await fetch(new URL('/api/v1/health/ready', baseUrl), {
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) {
      return { name: 'API readiness', status: 'fail', detail: `HTTP ${response.status}` };
    }
    const body: unknown = await response.json();
    if (typeof body !== 'object' || body === null || !('status' in body) || body.status !== 'ok') {
      return { name: 'API readiness', status: 'fail', detail: 'API reported a dependency error' };
    }
    return { name: 'API readiness', status: 'pass', detail: `${baseUrl} ready` };
  } catch {
    return {
      name: 'API readiness',
      status: 'warn',
      detail: 'API is not reachable; start the service or check the URL',
    };
  }
}

export async function runDoctor(cwd: string, baseUrl: string): Promise<DoctorCheck[]> {
  const support = await loadReleaseSupport();
  const deployment = await detectDeployment(cwd);
  const checks: DoctorCheck[] = [
    nodeSupportCheck(process.version, support.support.node),
    {
      name: 'Deployment',
      status: deployment === 'unknown' ? 'warn' : 'pass',
      detail:
        deployment === 'unknown' ? 'run inside a ByteContent installation directory' : deployment,
    },
    await checkApiReady(baseUrl),
  ];
  if (deployment === 'docker-compose') checks.push(await checkDocker());
  if (deployment === 'native' || deployment === 'docker-compose') {
    const envFile = join(
      resolve(cwd),
      deployment === 'docker-compose' ? '.env.production' : '.env',
    );
    const present = await exists(envFile);
    checks.push({
      name: 'Environment file',
      status: present ? 'pass' : 'fail',
      detail: present
        ? `${deployment === 'docker-compose' ? '.env.production' : '.env'} exists (contents not displayed)`
        : `${deployment === 'docker-compose' ? '.env.production' : '.env'} is missing`,
    });
  }
  return checks;
}
