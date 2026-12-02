import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuditService } from '../src/audit/audit.service';
import { type Env } from '../src/config/env';
import { TenantDb, type Tx } from '../src/database/tenant-db.service';
import { pluginDirectorySha256 } from '../src/plugins/plugin-integrity';
import { PluginsService } from '../src/plugins/plugins.service';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('pinned plugin runtime', () => {
  it('skips database lookups when no loaded plugin handles the entity and event', async () => {
    const database = { run: vi.fn() } as unknown as TenantDb;
    const service = new PluginsService(
      { PLUGIN_HOOK_TIMEOUT_MS: 1000 } as unknown as Env,
      database,
      {} as AuditService,
    );
    service.registerModule(
      {
        id: 'cms-publishing',
        name: 'CMS publishing helpers',
        version: '1.0.0',
        description: '',
        capabilities: ['records:observe'],
        entities: ['article', 'page'],
        main: 'index.js',
      },
      {
        register(api) {
          api.on('record.afterCreate', () => {});
        },
      },
    );

    await service.runAfter('tenant-id', 'record.afterCreate', {
      tenantId: 'tenant-id',
      entity: 'product',
      recordId: 'record-id',
      data: {},
    });

    expect(database.run).not.toHaveBeenCalled();
  });

  it('logs and contains database errors from best-effort after-hooks', async () => {
    const database = { run: vi.fn().mockRejectedValue(new Error('database unavailable')) };
    const service = new PluginsService(
      { PLUGIN_HOOK_TIMEOUT_MS: 1000 } as unknown as Env,
      database as unknown as TenantDb,
      {} as AuditService,
    );
    service.registerModule(
      {
        id: 'cms-publishing',
        name: 'CMS publishing helpers',
        version: '1.0.0',
        description: '',
        capabilities: ['records:observe'],
        entities: ['article'],
        main: 'index.js',
      },
      {
        register(api) {
          api.on('record.afterCreate', () => {});
        },
      },
    );
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});

    try {
      await expect(
        service.runAfter('tenant-id', 'record.afterCreate', {
          tenantId: 'tenant-id',
          entity: 'article',
          recordId: 'record-id',
          data: {},
        }),
      ).resolves.toBeUndefined();
      expect(database.run).toHaveBeenCalledOnce();
      expect(warn).toHaveBeenCalledOnce();
    } finally {
      warn.mockRestore();
    }
  });

  it('loads and runs the checked-in CMS publishing plugin from a digest lock', async () => {
    const root = await mkdtemp(join(tmpdir(), 'bytecontent-plugin-runtime-'));
    roots.push(root);
    const pluginsDir = join(root, 'plugins');
    const pluginDir = join(pluginsDir, 'cms-publishing');
    await mkdir(pluginDir, { recursive: true });
    await cp(resolve(process.cwd(), '../../plugins/cms-publishing'), pluginDir, {
      recursive: true,
    });

    const sha256 = await pluginDirectorySha256(pluginDir);
    const manifest = JSON.parse(await readFile(join(pluginDir, 'plugin.json'), 'utf8')) as {
      id: string;
      version: string;
    };
    await mkdir(join(root, '.bytecontent'));
    await writeFile(
      join(root, '.bytecontent', 'plugins.lock.json'),
      JSON.stringify({
        schemaVersion: 1,
        plugins: {
          [manifest.id]: { version: manifest.version, sha256 },
        },
      }),
    );

    const tx = {
      pluginInstallation: {
        findMany: async () => [{ pluginId: manifest.id }],
      },
    } as unknown as Tx;
    const database = {
      run: async (_tenantId: string, callback: (transaction: Tx) => unknown) => callback(tx),
    } as unknown as TenantDb;
    const service = new PluginsService(
      { PLUGINS_DIR: pluginsDir, PLUGIN_HOOK_TIMEOUT_MS: 1000 } as unknown as Env,
      database,
      {} as AuditService,
    );

    await service.onModuleInit();
    const changes = await service.runBefore(
      tx,
      'tenant-id',
      'record.beforeCreate',
      'article',
      ['title', 'seoTitle', 'status', 'publishedAt'],
      { title: 'A new article', status: 'published' },
      null,
    );

    expect(changes.seoTitle).toBe('A new article');
    expect(changes.publishedAt).toEqual(expect.any(String));
    expect(Number.isNaN(Date.parse(changes.publishedAt as string))).toBe(false);
  });
});
