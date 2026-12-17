# Installation (self-hosted)

Two supported paths: **Docker Compose** (recommended for servers) and a
**native** install (Node.js + PostgreSQL) for environments without Docker.
See the [beta support matrix](releases.md#beta-support) for tested platforms,
upgrade guidance, and how to report an issue.

## 1. Docker Compose

Requirements: Node.js 24 or later and Docker Engine with Compose v2. The beta
server images target Linux x86-64. Server mode also needs a public DNS name
pointing to the server and ports 80/443 open.

Choose the local Docker mode in the installer, or select it with a flag. It creates an editable source
project and builds the API and Admin Studio from that source with Docker
Compose. PostgreSQL runs in a persistent Docker volume. No repository clone or
public domain is needed:

```bash
npx create-bytecontent@latest my-cms --mode local
```

For a server deployment, choose server mode:

```bash
npx create-bytecontent@latest my-cms --mode server
```

Local mode writes the monorepo source (`apps/`, `packages/`, `templates/`, and
`plugins/`) into `my-cms` and runs `docker compose ... up --build`. To rebuild
after editing source, run this from the generated folder:

```bash
docker compose --env-file .env -f docker-compose.source.yml up --build -d
```

During installation, select `single` tenant mode (the default) for one
organization or `multi` for multiple isolated organizations. If the first
administrator password fails validation, the installer asks for it again and
continues setup. The generated project README has commands for starting,
stopping, viewing logs, and rebuilding the CMS.

After setup in multi-tenant mode, platform administrators can open **Tenants**
in the Admin Studio sidebar and add organizations. The current administrator
becomes the owner of each new tenant and is switched into it automatically.

Server mode uses the HTTPS origin of the configured domain for invitation and
reset links. Set `APP_PUBLIC_URL` explicitly if clients use a different URL.

To install from a repository checkout instead, the guided production path is:

```bash
pnpm install
pnpm build
node packages/cli/dist/index.js install --mode docker
```

It generates `.env.production` with random secrets and restrictive file
permissions, validates the Compose configuration, asks before starting
services (which applies migrations), waits for HTTPS readiness, and guides
first-administrator creation. Keep `.env.production` out of source control.

After signing in, open **Templates & plugins**, install **Headless CMS**, and
choose whether to include sample content. The template creates Article, Page,
Category, Tag, and Author entities. The generated project README documents how
to move a local installation to a server while keeping the database and media
volumes.

```bash
git clone <repository> bytecontent && cd bytecontent
cp .env.production.example .env.production
# Edit .env.production: DOMAIN, POSTGRES_PASSWORD, APP_DB_PASSWORD,
# SETUP_TOKEN (generate with: openssl rand -base64 32)
docker compose --env-file .env.production -f docker-compose.prod.yml pull
docker compose --env-file .env.production -f docker-compose.prod.yml up -d
```

What starts:

| Service    | Purpose                                              | Exposed |
| ---------- | ---------------------------------------------------- | ------- |
| `caddy`    | HTTPS termination, automatic certificates            | 80, 443 |
| `admin`    | Admin Studio + same-origin `/api` proxy              | no      |
| `api`      | REST API; applies migrations on start                | no      |
| `postgres` | PostgreSQL 17 (app role without superuser/BYPASSRLS) | no      |

### First-run setup

Open `https://<DOMAIN>/setup`. Because `SETUP_TOKEN` is set, the setup
request needs the token; complete setup with the API:

```bash
curl -X POST https://<DOMAIN>/api/v1/setup \
  -H 'content-type: application/json' -H "x-setup-token: $SETUP_TOKEN" \
  -d '{"tenantName":"Acme","tenantSlug":"acme","name":"Ada","email":"ada@acme.com","password":"<12+ chars>"}'
```

or from the server, without HTTP:

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml exec \
  -e SETUP_PASSWORD='<12+ chars>' api node dist/cli/setup.js \
  --tenant-name Acme --tenant-slug acme --name Ada --email ada@acme.com
```

Then sign in at `https://<DOMAIN>/login`.

### Scheduled maintenance

Run daily (cron, systemd timer):

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml run --rm maintenance
```

It deletes expired sessions, prunes audit events older than
`AUDIT_RETENTION_DAYS` (365) and purges trash older than
`TRASH_RETENTION_DAYS` (30).

For scheduled publishing, configure a separate frequent job (usually once per
minute). In Docker Compose, run:

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml run --rm \
  --entrypoint node maintenance dist/cli/publish-due.js
```

For a native checkout, run `pnpm --filter @byterings-dev/api cli:publish-due`
from the API working directory with its `.env` file present. The command is
idempotent; it publishes due approved versions and removes stale schedules.

## 2. Native install

Requirements: Node.js 24 or later and PostgreSQL 17.x. The installer uses
pnpm 10 (via npm if it is not already installed). Create a dedicated database
and login role without superuser or BYPASSRLS privileges. For example, as a
PostgreSQL administrator, run in psql:

```sql
CREATE ROLE bytecontent_local LOGIN NOSUPERUSER NOBYPASSRLS;
\password bytecontent_local
CREATE DATABASE bytecontent_local OWNER bytecontent_local;
```

Generate and start an editable project using the npm installer:

```bash
npx create-bytecontent@latest my-cms --mode native
```

Choose the tenant mode, API and Studio ports, and database connection details
or URL. The installer installs dependencies, builds the source, checks database
access, and prompts before migrations. It creates the administrator once both
services are ready. Keep the terminal open while developing, or stop it with
Ctrl+C and restart the project with `pnpm dev` (or `npx pnpm@10 dev`).

If setup is interrupted, rerun the same installer version with the same
project folder. The installer reuses the existing root environment and does
not recreate the administrator. Use `pnpm doctor` to inspect the installation.

### Native repository checkout

The guided source CLI installer assumes that PostgreSQL and a non-superuser application
role already exist. From the repository root, run:

```bash
pnpm install
pnpm build
node packages/cli/dist/index.js install --mode source
node packages/cli/dist/index.js start
```

The installer checks the database URL before writing a protected root `.env`
and asks before migrations. Run `node packages/cli/dist/index.js setup` in a
second terminal for the initial tenant and administrator. Database URLs and
passwords are entered without echo.

```bash
pnpm install
ADMIN_DATABASE_URL=postgresql://postgres:<pw>@localhost:5432/postgres \
APP_DB_PASSWORD=<strong password> pnpm db:setup-local   # role + databases
cp apps/api/.env.example apps/api/.env                 # edit DATABASE_URL etc.
pnpm build && pnpm db:deploy
NODE_ENV=production node apps/api/dist/main.js         # API on :4000
API_URL=http://localhost:4000 pnpm --filter @byterings-dev/admin start  # :3000
```

Put a TLS reverse proxy (Caddy, nginx) in front of the Admin Studio and set
`TRUST_PROXY=true` on the API. Do not expose the API port publicly unless
you also route `/api` to it directly.

## Configuration reference

All API settings are validated at startup (`apps/api/src/config/env.ts`);
an invalid value stops the process with a clear message. Key settings:

| Variable                         | Default         | Notes                                     |
| -------------------------------- | --------------- | ----------------------------------------- |
| `DATABASE_URL`                   | (required)      | Application role (not superuser)          |
| `TENANCY_MODE`                   | `single`        | `multi` for many tenants                  |
| `COOKIE_SECURE`                  | true in prod    | Requires HTTPS                            |
| `TRUST_PROXY`                    | `false`         | `true` behind a reverse proxy             |
| `SETUP_TOKEN`                    | unset           | Protects first-run setup                  |
| `APP_PUBLIC_URL`                 | `http://localhost:3000` | Origin for invitation and recovery links |
| `SMTP_URL` + `MAIL_FROM`         | unset           | Configure both to enable email actions    |
| `STORAGE_DRIVER`                 | `local`         | `s3` with `S3_*` settings                 |
| `MEDIA_MAX_BYTES`                | 10 MB           | Upload size limit                         |
| `RATE_LIMIT_PER_MINUTE`          | 600             | Per IP / API key                          |
| `AUTH_RATE_LIMIT_PER_MINUTE`     | 10              | Login, setup, invitation acceptance, and password recovery per IP |
| `TENANT_MAX_RECORDS`             | 0 (unlimited)   | Quota                                     |
| `TENANT_MAX_MEDIA_BYTES`         | 0 (unlimited)   | Quota                                     |
| `LOG_LEVEL` / `LOG_FORMAT`       | `info` / `json` | `pretty` for local development            |
| `TEMPLATES_DIR` / `PLUGINS_DIR`  | repo folders    | Set in the container image                |

Member invitations and password recovery require outbound SMTP. Configure
`SMTP_URL` (`smtp://` or `smtps://`), `MAIL_FROM`, and `APP_PUBLIC_URL` in the
installation environment. Keep SMTP credentials private. Without SMTP, the
CMS still starts, but email-dependent actions return a configuration error.
Recovery requests use the same response for existing and unknown addresses;
reset links expire and can only be used once.
