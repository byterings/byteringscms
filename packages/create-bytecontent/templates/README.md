# ByteContent installation

This directory contains ByteContent {{VERSION}}. The default installation is
local and available at `http://localhost:3000`; it needs no domain or TLS.
Generated credentials are stored in `.env` for local mode or `.env.production`
for server mode. Keep these files private and out of source control.

## Local mode

```bash
docker compose --env-file .env -f docker-compose.local.yml ps
docker compose --env-file .env -f docker-compose.local.yml logs -f
```

The local Compose file binds the Admin Studio to `127.0.0.1` only. Change
`ADMIN_PORT` in `.env` and rerun `docker compose ... up -d` to use another local
port. Data is stored in named Docker volumes and survives container restarts.

## Server mode

Server mode uses Caddy for HTTPS and requires a public DNS name pointing to the
server, with ports 80 and 443 reachable.

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml ps
docker compose --env-file .env.production -f docker-compose.prod.yml logs -f
```

To move a local installation to a server, copy `.env` to `.env.production`, set
`DOMAIN` to the server's hostname and `COOKIE_SECURE=true`, and make that DNS
name point to the server. Stop the local containers without deleting volumes,
then start the production Compose file:

```bash
cp .env .env.production
# Edit DOMAIN and set COOKIE_SECURE=true in .env.production.
docker compose --env-file .env -f docker-compose.local.yml down
docker compose --env-file .env.production -f docker-compose.prod.yml pull
docker compose --env-file .env.production -f docker-compose.prod.yml up -d
```

The database and media volumes are shared by both Compose files. Back up the
installation before moving it to another host.

## Updates and recovery

For a server using local media storage, install the operator CLI and choose
the supported target version from the release notes:

```bash
npm install --global @byterings-dev/cli
bytecontent doctor
bytecontent update --mode docker --version X.Y.Z
```

Schedule a maintenance window and pause external jobs that write to the
database. The updater takes database and media backups before applying
migrations. Retain an off-server copy of the backup and test recovery before
updating a live installation. If the old image cannot use the migrated
database, restore the database and media together.

See the [installation and recovery runbooks](https://github.com/byterings/byteringscms/tree/dev/docs/operations)
for the manual procedure used by source and object-storage installations.
