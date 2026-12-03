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

export function makeEnvironment(domain: string, version: string): string {
  const values = {
    DOMAIN: domain,
    BYTECONTENT_VERSION: version,
    POSTGRES_PASSWORD: makeSecret(),
    APP_DB_PASSWORD: makeSecret(),
    SETUP_TOKEN: makeSecret(),
    TENANCY_MODE: 'single',
    COOKIE_SECURE: 'true',
    LOG_LEVEL: 'info',
    STORAGE_DRIVER: 'local',
  };
  return `${Object.entries(values)
    .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
    .join('\n')}\n`;
}
