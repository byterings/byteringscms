# ByteContent installation

This directory contains the Docker Compose deployment for ByteContent
{{VERSION}}. `.env.production` contains generated credentials; keep it private
and out of source control.

## Services

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml ps
docker compose --env-file .env.production -f docker-compose.prod.yml logs -f
```

The Compose stack starts Caddy, the Admin Studio, the API, and PostgreSQL.
Database migrations run when the API starts. Data is stored in named Docker
volumes.

## Update container images

Edit `BYTECONTENT_VERSION` in `.env.production`, then pull and restart:

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml pull
docker compose --env-file .env.production -f docker-compose.prod.yml up -d
```

Before changing versions on a live installation, create and verify a database
and media backup. Read the ByteContent release notes and compatibility report
for the target version first. Keep the previous version available for
recovery.

## Configuration and recovery

The deployment settings are in `.env.production`; do not overwrite it with the
example file after setup. Review `docs/operations/backup-restore.md` in the
ByteContent source repository for the backup and restore procedure. Protect
the database and media volumes together.
