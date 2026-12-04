import { type NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { login, seedMember, seedTenant, type LoggedIn } from './auth-helpers';
import { closeFixtureDb } from './fixtures';
import { createTestApp } from './helpers';
import { RecordsService } from '../src/records/records.service';

const endpoint = '/api/v1/entities/article/records';

describe('editorial publishing workflow', () => {
  let app: NestExpressApplication;
  let server: ReturnType<NestExpressApplication['getHttpServer']>;
  let author: LoggedIn;
  let reviewer: LoggedIn;
  let recordId: string;

  const post = (as: LoggedIn, path: string, body?: unknown) => {
    const req = as.agent.post(path).set('x-csrf-token', as.csrf);
    return body === undefined ? req : req.send(body as object);
  };

  beforeAll(async () => {
    app = await createTestApp({ TENANCY_MODE: 'multi' });
    server = app.getHttpServer();
    const seeded = await seedTenant();
    author = await login(server, await seedMember(seeded.tenant.id, 'editor'));
    reviewer = await login(server, seeded.owner);
    await post(reviewer, '/api/v1/admin/entities', {
      key: 'article',
      name: 'Article',
      approvalRequired: true,
      publishField: 'status',
      publishValue: 'published',
      fields: [
        { key: 'title', type: 'text', label: 'Title', required: true },
        {
          key: 'status',
          type: 'select',
          label: 'Status',
          config: {
            options: [
              { value: 'draft', label: 'Draft' },
              { value: 'published', label: 'Published' },
            ],
          },
        },
      ],
    }).expect(201);
    const direct = await post(author, endpoint, {
      data: { title: 'Unapproved', status: 'published' },
    }).expect(201);
    expect(direct.body.data.publishedAt).toBeNull();
    const directId = direct.body.data.id as string;
    await post(reviewer, `${endpoint}/${directId}/revisions/1/restore`).expect(200);
    const restored = await reviewer.agent.get(`${endpoint}/${directId}`).expect(200);
    expect(restored.body.data.publishedAt).toBeNull();
    const created = await post(author, endpoint, {
      data: { title: 'First draft', status: 'draft' },
    }).expect(201);
    recordId = created.body.data.id as string;
  });

  afterAll(async () => {
    await app.close();
    await closeFixtureDb();
  });

  it('requires an independent approval, invalidates old approvals on edit, and publishes due schedules', async () => {
    await post(author, `${endpoint}/${recordId}/publish`).expect(409);
    await post(author, `${endpoint}/${recordId}/review`).expect(201);
    await post(author, `${endpoint}/${recordId}/review/approve`, {}).expect(403);
    const approved = await post(reviewer, `${endpoint}/${recordId}/review/approve`, {
      note: 'Reviewed',
    }).expect(201);
    expect(approved.body.data.review).toMatchObject({ status: 'approved', note: 'Reviewed' });
    await post(reviewer, `${endpoint}/${recordId}/publish`).expect(403);

    const firstScheduleAt = new Date(Date.now() + 60_000).toISOString();
    await post(author, `${endpoint}/${recordId}/publish-schedule`, {
      publishAt: firstScheduleAt,
    }).expect(201);
    const workflow = await author.agent.get(`${endpoint}/${recordId}/workflow`).expect(200);
    expect(workflow.body.data.scheduledPublishAt).toBe(firstScheduleAt);

    await author.agent
      .patch(`${endpoint}/${recordId}`)
      .set('x-csrf-token', author.csrf)
      .send({ data: { title: 'Updated draft' }, version: 1 })
      .expect(200);
    const changed = await author.agent.get(`${endpoint}/${recordId}/workflow`).expect(200);
    expect(changed.body.data).toEqual({ review: null, scheduledPublishAt: null });
    await post(author, `${endpoint}/${recordId}/publish`).expect(409);

    await post(author, `${endpoint}/${recordId}/review`).expect(201);
    await post(reviewer, `${endpoint}/${recordId}/review/approve`, {}).expect(201);
    const publishAt = new Date(Date.now() + 60_000);
    await post(author, `${endpoint}/${recordId}/publish-schedule`, {
      publishAt: publishAt.toISOString(),
    }).expect(201);
    const count = await app
      .get(RecordsService)
      .publishDueSchedules(new Date(publishAt.getTime() + 1_000));
    expect(count).toBe(1);
    const published = await author.agent.get(`${endpoint}/${recordId}`).expect(200);
    expect(published.body.data.publishedAt).toBeTruthy();
    const afterPublish = await author.agent.get(`${endpoint}/${recordId}/workflow`).expect(200);
    expect(afterPublish.body.data.scheduledPublishAt).toBeNull();
  });
});
