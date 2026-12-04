import { type AddressInfo } from 'node:net';
import { type NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { SMTPServer } from 'smtp-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { login, seedTenant } from './auth-helpers';
import { closeFixtureDb } from './fixtures';
import { createTestApp } from './helpers';

describe('member invitations and account recovery', () => {
  let app: NestExpressApplication;
  let smtp: SMTPServer;
  let owner: Awaited<ReturnType<typeof login>>;
  let ownerEmail: string;
  const messages: string[] = [];

  beforeAll(async () => {
    smtp = new SMTPServer({
      authOptional: true,
      disabledCommands: ['STARTTLS'],
      onData(stream, _session, callback) {
        let message = '';
        stream.on('data', (chunk: Buffer) => {
          message += chunk.toString();
        });
        stream.on('end', () => {
          messages.push(message);
          callback();
        });
      },
    });
    await new Promise<void>((resolve) => smtp.listen(0, '127.0.0.1', resolve));
    const { port } = smtp.server.address() as AddressInfo;
    app = await createTestApp({
      TENANCY_MODE: 'multi',
      SMTP_URL: `smtp://127.0.0.1:${port}`,
      MAIL_FROM: 'cms@example.test',
      APP_PUBLIC_URL: 'http://localhost:3000',
    });
    const seeded = await seedTenant();
    ownerEmail = seeded.owner.email;
    owner = await login(app.getHttpServer(), seeded.owner);
  });

  afterAll(async () => {
    await app?.close();
    await new Promise<void>((resolve) => smtp?.close(() => resolve()));
    await closeFixtureDb();
  });

  it('delivers and consumes single-use invites and reset links without leaking account existence', async () => {
    const invite = await owner.agent
      .post('/api/v1/admin/members/invitations')
      .set('x-csrf-token', owner.csrf)
      .send({ email: 'invitee@example.test', role: 'editor' })
      .expect(201);
    expect(invite.body.data).toMatchObject({ email: 'invitee@example.test', role: 'editor' });
    expect(JSON.stringify(invite.body)).not.toContain('token');
    await expectMailCount(1);
    const invitationToken = extractToken(messages[0]!, '/invite/accept');

    const invited = request.agent(app.getHttpServer());
    const accepted = await invited.post('/api/v1/auth/invitations/accept').send({
      token: invitationToken,
      name: 'Invited Editor',
      password: 'new member password 123',
    });
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    expect(accepted.body.data.user.email).toBe('invitee@example.test');
    expect(accepted.body.data.activeTenant.role).toBe('editor');
    await invited.get('/api/v1/auth/session').expect(200);
    await request(app.getHttpServer())
      .post('/api/v1/auth/invitations/accept')
      .send({ token: invitationToken, name: 'Invited Editor', password: 'new member password 123' })
      .expect(400);

    const existing = await owner.agent
      .post('/api/v1/auth/password/forgot')
      .send({ email: ownerEmail });
    const unknown = await owner.agent
      .post('/api/v1/auth/password/forgot')
      .send({ email: 'unknown@example.test' });
    expect(existing.status).toBe(202);
    expect(unknown.status).toBe(202);
    expect(existing.body).toEqual(unknown.body);
    await expectMailCount(2);
    const resetToken = extractToken(messages[1]!, '/reset-password');

    await request(app.getHttpServer())
      .post('/api/v1/auth/password/reset')
      .send({ token: resetToken, newPassword: 'replacement password 456' })
      .expect(204);
    await owner.agent.get('/api/v1/auth/session').expect(401);
    await owner.agent
      .post('/api/v1/auth/login')
      .send({ email: ownerEmail, password: 'replacement password 456' })
      .expect(200);
    await request(app.getHttpServer())
      .post('/api/v1/auth/password/reset')
      .send({ token: resetToken, newPassword: 'another replacement 789' })
      .expect(400);
  });

  async function expectMailCount(count: number) {
    const deadline = Date.now() + 5000;
    while (messages.length < count && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(messages).toHaveLength(count);
  }
});

function extractToken(message: string, path: string): string {
  const decoded = message
    .replace(/=\r?\n/g, '')
    .replace(/=([A-Fa-f0-9]{2})/g, (_match, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    );
  const match = decoded.match(
    new RegExp(`${path.replaceAll('/', '\\/')}\\?token=([A-Za-z0-9_-]+)`),
  );
  if (!match) throw new Error(`Expected ${path} link in email`);
  return match[1]!;
}
