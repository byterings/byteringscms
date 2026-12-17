# ByteContent native project

This editable project contains ByteContent release `{{VERSION}}`. The API and
Admin Studio run directly on Node.js. PostgreSQL stores your content, and the
default local media storage uses the project filesystem.

## Requirements

Node.js 24 or later and a reachable PostgreSQL 17 database. The installer uses
pnpm 10 and can run it through npm when pnpm is unavailable. Use a dedicated
database owned by a login role without superuser or BYPASSRLS privileges.

For example, a PostgreSQL administrator can create a role and an empty
database using psql:

```sql
CREATE ROLE bytecontent_local LOGIN NOSUPERUSER NOBYPASSRLS;
\password bytecontent_local
CREATE DATABASE bytecontent_local OWNER bytecontent_local;
```

Enter the database connection details or a connection URL when prompted. The
installer encodes the password for you when entering details.

## Start and develop

From this directory:

```bash
pnpm dev
```

Sign in at the Admin Studio URL printed by the installer (default
<http://localhost:3000/login>). The API defaults to port 4000. If pnpm is not
installed globally, use `npx pnpm@10 dev`.
Press Ctrl+C in the terminal to stop the services. Keep PostgreSQL running.

The project includes `apps/api`, `apps/admin`, shared packages, templates and
plugins. If you change shared packages, run `pnpm build` before restarting the
development services.

## Finish or resume setup

If installation was interrupted, rerun the installer from the parent
directory using the same project name and version:

```bash
npx create-bytecontent@{{VERSION}} my-cms --mode native
```

Existing configuration and data are preserved. The installer asks before
running migrations, checks readiness, and guides first-administrator setup.
If the CMS is already running, use it directly.

The project also provides these commands:

```bash
pnpm doctor
pnpm migrate
pnpm setup
```

Use `pnpm setup` in a separate terminal while the CMS is running if the first
administrator still needs to be created.

Keep the root `.env` private and back up the database and media files.
