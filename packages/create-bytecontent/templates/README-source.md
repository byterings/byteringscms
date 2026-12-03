# ByteContent source project

This folder contains the editable ByteContent source for release `{{VERSION}}`.
The API and Admin Studio are built from these files and run in Docker. PostgreSQL
17 also runs in Docker, and persistent data is stored in named volumes.

## Start

Docker Engine with Compose v2 is required. From this folder:

```bash
docker compose --env-file .env -f docker-compose.source.yml up --build -d
```

Open <http://localhost:3000> and sign in with the administrator created by the
installer. The API applies database migrations when it starts.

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
