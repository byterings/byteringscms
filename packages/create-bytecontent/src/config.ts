import { randomBytes } from 'node:crypto';

export function makeSecret(): string {
  return randomBytes(32).toString('base64url');
}

export function supportsNodeMajor(major: number): boolean {
  return Number.isInteger(major) && major >= 24;
}

export function isValidDomain(value: string): boolean {
  if (value.length > 253 || value.split('.').length < 2) return false;
  return value
    .split('.')
    .every((label) => /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(label));
}

export type TenancyMode = 'single' | 'multi';

export function makeEnvironment(
  version: string,
  mode: 'local' | 'server',
  projectName: string,
  domain?: string,
  tenancyMode: TenancyMode = 'single',
): string {
  const values = {
    BYTECONTENT_VERSION: version,
    COMPOSE_PROJECT_NAME: projectName,
    ...(mode === 'server' && domain ? { DOMAIN: domain, APP_PUBLIC_URL: `https://${domain}` } : {}),
    ADMIN_PORT: '3000',
    POSTGRES_PASSWORD: makeSecret(),
    APP_DB_PASSWORD: makeSecret(),
    SETUP_TOKEN: makeSecret(),
    TENANCY_MODE: tenancyMode,
    COOKIE_SECURE: mode === 'server' ? 'true' : 'false',
    LOG_LEVEL: 'info',
    STORAGE_DRIVER: 'local',
  };
  return `${Object.entries(values)
    .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
    .join('\n')}\n`;
}
