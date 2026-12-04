/** Run frequently (for example, once per minute) to publish due records. */
import 'reflect-metadata';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { parseEnv } from '../config/env';
import { RecordsService } from '../records/records.service';

async function main(): Promise<void> {
  const envFile = resolve(process.cwd(), '.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  const env = parseEnv(process.env);
  const app = await NestFactory.createApplicationContext(AppModule.forRoot(env), { logger: false });
  try {
    const published = await app.get(RecordsService).publishDueSchedules();
    console.warn(JSON.stringify({ scheduledPublishes: published }));
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
