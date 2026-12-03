import { describe, expect, it } from 'vitest';
import { isValidDomain, makeEnvironment, supportsNodeMajor } from './config';

describe('create-bytecontent configuration', () => {
  it('accepts hostnames and rejects URLs or invalid labels', () => {
    expect(isValidDomain('cms.example.com')).toBe(true);
    expect(isValidDomain('localhost')).toBe(false);
    expect(isValidDomain('https://cms.example.com')).toBe(false);
    expect(isValidDomain('cms.example.com/path')).toBe(false);
    expect(isValidDomain('-bad.example.com')).toBe(false);
  });

  it('generates a private config with independent random secrets', () => {
    const config = makeEnvironment('cms.example.com', '0.1.0');
    expect(config).toContain('DOMAIN="cms.example.com"');
    expect(config).toContain('BYTECONTENT_VERSION="0.1.0"');
    const secrets = [...config.matchAll(/(?:PASSWORD|TOKEN)="([^"]+)"/g)].map((m) => m[1]);
    expect(secrets).toHaveLength(3);
    expect(new Set(secrets).size).toBe(3);
    expect(secrets.every((secret) => secret && secret.length >= 40)).toBe(true);
  });

  it('supports Node.js 24 and every later major', () => {
    expect(supportsNodeMajor(23)).toBe(false);
    expect(supportsNodeMajor(24)).toBe(true);
    expect(supportsNodeMajor(25)).toBe(true);
    expect(supportsNodeMajor(26)).toBe(true);
    expect(supportsNodeMajor(24.5)).toBe(false);
  });
});
