import { describe, expect, it } from 'vitest';
import { EnvValidationError, parseEnv } from './env';

const base = { DATABASE_URL: 'postgresql://u:p@localhost:5432/db' };

describe('parseEnv', () => {
  it('applies defaults', () => {
    const env = parseEnv(base);
    expect(env.PORT).toBe(4000);
    expect(env.TENANCY_MODE).toBe('single');
    expect(env.CORS_ORIGINS).toEqual([]);
  });

  it('requires DATABASE_URL', () => {
    expect(() => parseEnv({})).toThrow(/DATABASE_URL/);
    expect(() => parseEnv({ DATABASE_URL: 'mysql://x' })).toThrow(/postgresql/);
  });

  it('parses comma-separated CORS origins', () => {
    expect(
      parseEnv({ ...base, CORS_ORIGINS: 'http://a.test, http://b.test' }).CORS_ORIGINS,
    ).toEqual(['http://a.test', 'http://b.test']);
  });

  it('treats an empty optional S3 endpoint as unset', () => {
    expect(parseEnv({ ...base, S3_ENDPOINT: '' }).S3_ENDPOINT).toBeUndefined();
  });

  it('rejects a malformed non-empty S3 endpoint', () => {
    expect(() => parseEnv({ ...base, S3_ENDPOINT: 'not-a-url' })).toThrow(/S3_ENDPOINT/);
  });

  it('requires SMTP URL and sender together and accepts a display-name sender', () => {
    expect(() => parseEnv({ ...base, SMTP_URL: 'smtp://mail.example.test:587' })).toThrow(
      /SMTP_URL/,
    );
    const env = parseEnv({
      ...base,
      SMTP_URL: 'smtps://mail.example.test:465',
      MAIL_FROM: 'ByteContent <cms@example.test>',
      APP_PUBLIC_URL: 'https://cms.example.test',
    });
    expect(env.MAIL_FROM).toBe('ByteContent <cms@example.test>');
    expect(env.APP_PUBLIC_URL).toBe('https://cms.example.test');
  });

  it('rejects invalid values with readable issues', () => {
    expect(() => parseEnv({ ...base, PORT: 'abc' })).toThrow(EnvValidationError);
    try {
      parseEnv({ ...base, TENANCY_MODE: 'many' });
      expect.unreachable();
    } catch (error) {
      expect((error as EnvValidationError).issues[0]).toContain('TENANCY_MODE');
    }
  });
});
