import { type NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { login, seedMember, seedTenant, type LoggedIn } from './auth-helpers';
import { closeFixtureDb } from './fixtures';
import { createTestApp } from './helpers';

const json = (as: LoggedIn, method: 'post' | 'patch' | 'delete', path: string, body?: unknown) => {
  const req = as.agent[method](`/api/v1${path}`).set('x-csrf-token', as.csrf);
  return body === undefined ? req : req.send(body as object);
};

describe('custom tenant roles and localization', () => {
  let app: NestExpressApplication;
  let server: ReturnType<NestExpressApplication['getHttpServer']>;
  let owner: LoggedIn;
  let viewerUser: { id: string; email: string; password: string };
  let tenantId: string;
  let customRoleId: string;

  beforeAll(async () => {
    app = await createTestApp({ TENANCY_MODE: 'multi' });
    server = app.getHttpServer();
    const seeded = await seedTenant();
    tenantId = seeded.tenant.id;
    owner = await login(server, seeded.owner);
    viewerUser = await seedMember(tenantId, 'viewer');
  });

  afterAll(async () => {
    await app.close();
    await closeFixtureDb();
  });

  it('assigns least-privilege tenant permissions and applies locale and time zone settings', async () => {
    const created = await json(owner, 'post', '/admin/roles', {
      key: 'schema-writer',
      name: 'Schema writer',
      baseRole: 'viewer',
      permissions: ['metadata:read', 'metadata:write'],
    }).expect(201);
    customRoleId = created.body.data.id as string;
    expect(created.body.data.membersCount).toBe(0);

    const memberList = await owner.agent.get('/api/v1/admin/members').expect(200);
    const viewerMembership = memberList.body.data.find(
      (entry: { userId: string }) => entry.userId === viewerUser.id,
    );
    expect(viewerMembership).toBeTruthy();
    await json(owner, 'patch', `/admin/members/${viewerMembership.id}/custom-role`, {
      customRoleId,
    }).expect(200);
    const viewer = await login(server, viewerUser);
    const session = await viewer.agent.get('/api/v1/auth/session').expect(200);
    expect(session.body.data.permissions).toContain('metadata:write');
    expect(session.body.data.permissions).toContain('records:read');
    expect(session.body.data.permissions).not.toContain('tenant:manage');
    expect(session.body.data.activeTenant).toMatchObject({
      locale: 'en',
      timeZone: 'UTC',
      role: 'viewer',
    });

    await json(viewer, 'post', '/admin/entities', { key: 'notes', name: 'Notes' }).expect(201);
    await json(viewer, 'patch', '/tenant', { name: 'Not allowed' }).expect(403);
    await viewer.agent.get('/api/v1/admin/roles').expect(403);
    await json(owner, 'delete', `/admin/roles/${customRoleId}`).expect(409);

    await json(owner, 'patch', '/tenant', { locale: 'en-IN', timeZone: 'Asia/Kolkata' }).expect(
      200,
    );
    const current = await owner.agent.get('/api/v1/tenant').expect(200);
    expect(current.body.data).toMatchObject({ locale: 'en-IN', timeZone: 'Asia/Kolkata' });
    const ownerSession = await owner.agent.get('/api/v1/auth/session').expect(200);
    expect(ownerSession.body.data.activeTenant).toMatchObject({
      locale: 'en-IN',
      timeZone: 'Asia/Kolkata',
    });

    await json(owner, 'patch', `/admin/members/${viewerMembership.id}/custom-role`, {
      customRoleId: null,
    }).expect(200);
    const restoredMember = await viewer.agent
      .post('/api/v1/admin/entities')
      .set('x-csrf-token', viewer.csrf)
      .send({ key: 'blocked', name: 'Blocked' })
      .expect(403);
    expect(restoredMember.body.error.code).toBe('FORBIDDEN');
    await json(owner, 'delete', `/admin/roles/${customRoleId}`).expect(204);
  });
});
