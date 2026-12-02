import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  defaultEnvFile,
  isValidDomain,
  maskDatabaseUrl,
  serializeEnvironment,
  slugify,
  writePrivateConfig,
} from './install';

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((dir) => rm(dir, { recursive: true })));
});

describe('installation helpers', () => {
  it('makes stable tenant slugs', () => {
    expect(slugify('Byte Rings CMS!')).toBe('byte-rings-cms');
    expect(slugify('  ')).toBe('');
  });

  it('serializes values as quoted environment entries', () => {
    expect(serializeEnvironment({ DATABASE_URL: 'postgresql://user:p%23@db/bytecontent' })).toBe(
      'DATABASE_URL="postgresql://user:p%23@db/bytecontent"\n',
    );
  });

  it('masks the password in PostgreSQL connection URLs', () => {
    const result = maskDatabaseUrl('postgresql://byteuser:secret@db.example:5432/content');
    expect(result).toBe('postgresql://byteuser:***@db.example:5432/content');
    expect(result).not.toContain('secret');
    expect(maskDatabaseUrl('https://example.com')).toBe('(invalid PostgreSQL URL)');
  });

  it('writes private configuration without overwriting existing files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bytecontent-install-'));
    temporaryDirectories.push(dir);
    const path = join(dir, '.env');
    await writePrivateConfig(path, 'SETUP_TOKEN="hidden"\n');
    expect(await readFile(path, 'utf8')).toBe('SETUP_TOKEN="hidden"\n');
    if (process.platform !== 'win32') expect((await stat(path)).mode & 0o777).toBe(0o600);
    await expect(writePrivateConfig(path, 'changed=true\n')).rejects.toThrow(
      /already exists; it was left unchanged/,
    );
    expect(await readFile(path, 'utf8')).toBe('SETUP_TOKEN="hidden"\n');
  });

  it('chooses distinct native and Docker environment filenames', () => {
    expect(defaultEnvFile('source')).toBe('.env');
    expect(defaultEnvFile('docker')).toBe('.env.production');
  });

  it('accepts DNS hostnames and rejects schemes, paths, and malformed labels', () => {
    expect(isValidDomain('cms.example.com')).toBe(true);
    expect(isValidDomain('https://cms.example.com')).toBe(false);
    expect(isValidDomain('cms.example.com/path')).toBe(false);
    expect(isValidDomain('-cms.example.com')).toBe(false);
  });
});
