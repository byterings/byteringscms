# ByteContent source project

This folder contains the editable ByteContent source for release `{{VERSION}}`.
The API and Admin Studio are built from these files and run in Docker. PostgreSQL
17 also runs in Docker, and persistent data is stored in named volumes.

## Create and start the project

From the directory where you want the project folder, run:

```bash
npx create-bytecontent@{{VERSION}} my-cms --mode local
```

The installer asks whether this installation should use `single` or `multi`
tenant mode. Choose `single` for one organization on this CMS instance; it is
the default. Choose `multi` if this instance should host multiple isolated
organizations. Confirm the build prompt to start Docker and apply migrations.
The installer then asks for the first organization and administrator. If the
administrator password is too short or otherwise invalid, it prompts again
without restarting installation.

When setup completes, open <http://localhost:3000> and sign in.
In multi-tenant mode, open **Tenants** in the sidebar and choose **Add tenant**
to create another organization. Your platform administrator account becomes
the new tenant owner, and the studio switches to it after creation.

## Start the project later

Docker Engine with Compose v2 is required. From this folder:

```bash
docker compose --env-file .env -f docker-compose.source.yml up -d
```

Open <http://localhost:3000>. The API applies pending database migrations when
it starts.

## Edit the CMS

The source is organized as a pnpm monorepo:

- `apps/api` — NestJS API and database schema/migrations
- `apps/admin` — Next.js Admin Studio
- `packages` — shared contracts, SDK, CLI and installer
- `templates` — installable CMS templates
- `plugins` — bundled plugins

Edit the files in this folder, then rebuild and restart the affected services:

```bash
docker compose --env-file .env -f docker-compose.source.yml up --build -d
```

View logs or stop the services:

```bash
docker compose --env-file .env -f docker-compose.source.yml logs -f
docker compose --env-file .env -f docker-compose.source.yml down
```

`down` keeps the database and media volumes. To permanently remove them, run
`docker compose --env-file .env -f docker-compose.source.yml down -v`.
Keep `.env` private; it contains generated credentials and setup secrets.
