# Project Status

## Current State

All roadmap phases 0-9 are implemented and tested. The platform runs
locally end to end: API, Admin Studio, CMS template, public API, SDK, CLI,
template upgrades, plugins, backups and restores. Professional CMS workflows
R-1301–R-1307 now include publication snapshots, revision restore, structured
rich text, email invitations, password recovery, approval workflows, and
scheduled publishing, plus owner-managed custom permission bundles and tenant
locale/time-zone settings used by Admin Studio formatting.

Not done (requires infrastructure outside this repository):
- First SaaS pilot (hosting accounts, domain, monitoring service).
- Building and running the Docker images: the development environment's Docker
  daemon is inaccessible. Dockerfiles and `docker-compose.prod.yml` are written
  and their build steps were verified natively (production `pnpm deploy`
  bundle booted against PostgreSQL; Next.js standalone tracing ran), but
  `docker compose up --build` has not been executed yet.

Branch: `dev`.

---

## Verification (2026-11-13)

| Check | Result |
| ----- | ------ |
| `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm build` | pass |
| API tests (Vitest + Supertest, PostgreSQL 17) | 153 passed, incl. tenant-isolation suites and the restore drill |
| Unit tests: contracts 20, admin 5, SDK 5, CLI 5 | pass |
| Playwright end-to-end (`pnpm test:e2e`) | 10 passed |
| `pnpm audit --prod` | no known vulnerabilities |

## Lifecycle CLI verification (2026-12-01)

| Check | Result |
| ----- | ------ |
| CLI unit tests | 28 passed |
| Isolated API plugin integrity/runtime tests | 4 passed |
| Shared contract tests | 22 passed |
| Standalone installer tests | 2 passed |
| Full workspace build, lint, typecheck, format check | pass |
| Release version and installer asset checks | pass |
| Production and source-override Compose config validation | pass |
| CLI browse/update guide commands | manually exercised |
| Native database integration tests | not run; PostgreSQL is not reachable in this environment |
| Docker image build/start | not run; Docker daemon access is denied in this environment |
| Runtime version | Node.js 25.6.1; packages accept Node.js 24 and later |
| Release compatibility workflow | added; awaits a tagged GitHub release run |

## npm scope update (2026-12-02)

The workspace and release pipeline now use the npm organization scope
`@byterings-dev`. The publishable contracts, SDK, and CLI packages, plus the
unscoped `create-bytecontent` installer, identify this GitHub repository in
their npm metadata. All workspace imports, Docker build filters, CI filters,
lockfile entries, and publishing scripts use the new scope. Build, typecheck,
lint, formatting, contracts/CLI/API isolated tests, release metadata checks,
and Compose configuration checks pass. No npm package has been published yet;
Actions still needs its publishing credentials and a tagged release run.
The CI and release compatibility workflows generate Prisma Client before
running the local database setup script; the GitHub Actions rerun is pending.

## Dependency audit fix (2026-12-02)

The transitive `effect` dependency is pinned to patched version 3.22.1 or newer
through the workspace override. `pnpm audit --prod --audit-level high` passes
with no known vulnerabilities.

Plugin hooks now check for a matching entity and event before opening a tenant
database transaction, avoiding unrelated installation lookups. The regression
test is recorded in the API plugin runtime suite. The isolated API plugin suite
passes (6 tests); the PostgreSQL-backed record suite remains for CI verification.

## Release workflow fixes (2026-12-02)

An empty optional `S3_ENDPOINT` from Docker Compose is treated as unset, while
malformed non-empty endpoints remain invalid. The release compatibility native
job installs Playwright Chromium before running end-to-end tests. Environment
tests (6), isolated API plugin tests (6), API typecheck, changed-file lint, and
workspace formatting passed. Docker readiness and the CI browser download await
the next release compatibility run.

## Editable Docker project installer (2026-12-03)

The local `create-bytecontent` path now packages a release-matched source
bundle, writes an editable monorepo into the destination directory, and builds
the API and Admin Studio from that directory with Docker Compose. PostgreSQL
and media remain in persistent Docker volumes. The generated project README
documents the source layout, rebuilding, logs, and shutdown. Server mode
continues to use versioned prebuilt images. CI builds the source bundle and
validates the new Compose configuration. This change is local until the next
npm release; a real Docker build/start still requires a Docker-capable host.

## Installer setup usability (2026-12-03)

The installer now asks whether to use single-tenant or multi-tenant mode, with
single as the default, and writes the selection into the generated environment.
Administrator password validation errors are shown and the password prompt is
repeated without restarting the installation. The generated source README now
explains initial setup and routine start, stop, logs, and rebuild commands.

## Multi-tenant provisioning UI (2026-12-03)

The Admin Studio now exposes a Tenants page to platform administrators when
multi-tenant mode is enabled. It lists installation tenants and provisions a
new tenant with the current administrator as owner, then switches the session
to the new tenant. Tenant creation uses the existing platform-protected API.
Admin typecheck and production build passed. Database-backed tenant creation
was not exercised in this environment.

Tenant switching now updates the observed session query without clearing it,
while removing tenant-scoped cached data, so the sidebar selector reflects the
selected tenant immediately.

## v0.1.2 Node.js support release (2026-12-03)

The published v0.1.1 installer rejected Node 25 before checking Docker. The
next release packages now declare Node.js `>=24`, and the installer and CLI
support checks accept every major from 24 onward. The user reports v0.1.2 has
been published. The next installer update addresses the separate issue that
the published installer requires a public DNS name even for a local demo.

Validation on Node 24 and Node 25 passed for contracts (23), SDK (5), CLI (30),
and installer (3) tests. Node 25 isolated API plugin tests (6), workspace
typecheck, build, lint, format, release-version checks, installer-asset checks,
and release metadata checks passed. Full demo startup and Docker Compose CI
readiness still require a working Docker daemon, which is unavailable in this
environment.

## Workflow pre-release audit (2026-12-03)

Both GitHub workflow files parse as YAML. Workspace formatting, lint, typecheck,
build, release metadata checks, and unit tests passed on Node.js 24 and 25.
The release publishing step now supports both directly pushed tags and tags
whose GitHub Release was created ahead of the workflow, replacing generated
assets when needed. The full CI database suites, Playwright E2E, Docker build
and readiness jobs could not be executed locally because PostgreSQL and Docker
are unavailable. The npm audit request could not reach registry.npmjs.org due
to DNS/network failure. Environment-bound checks still need their GitHub Actions
runs.

## Local-first installer (v0.1.3 preparation)

The published installer currently follows the production Caddy deployment and
rejects localhost. The next installer defaults to a loopback-only Docker setup
at `http://localhost:3000`, creates the first administrator, and offers
`--mode server` for a public-domain deployment. Both modes share named data
volumes, and the generated README documents moving local data to server mode.
The installer converts the older 0.1.2 generated server scaffold to localhost
mode on request while retaining its credentials, image pin, and named volumes.
Package tests, Compose validation, local/server mocked startup, and the legacy
scaffold conversion passed locally. Contracts (23), SDK (5), CLI (30), Admin
(5), installer (4), and isolated API plugin (6) tests passed on both Node.js 24
and 25. Workspace build, typecheck, lint, format, release-version checks,
installer asset checks, package contents, and both Compose configurations
passed. Docker daemon access is unavailable here; the release workflow now
builds and checks readiness for both local and server Compose modes. The 0.1.3
release is not published yet.

## Tenant administration and Admin Studio themes (2026-12-03)

Tenant owners can grant a member access to another tenant they also own, with
an explicit option to retain or remove source access. Transfers preserve the
member role, prevent removing the last source owner, and audit both tenant
sides. Existing tenant `admin` permissions remain scoped to their membership;
they do not include owner-only tenant settings.

The Tenant administration page copies selected members (preserving their
tenant role and skipping existing destination memberships) and previews/applies
non-pruning schema distribution to selected active tenants the current owner
owns. It distributes entities, fields, validation, permissions, and display
settings; records and media are not included. Destination-only schema is
preserved. Owners can also set a tenant-wide Admin Studio brand color. A top-bar
light/dark toggle stores each user's preference in their browser.

An additive Prisma migration adds `tenants.theme_color` with the existing
starter brand as its default. Format, lint, typecheck, production build, and the
full workspace test suite pass locally. API integration tests ran against a
disposable PostgreSQL 17 container, including the restore drill (165 API tests
passed); all 11 Playwright browser tests passed, including the brand color and
dark theme preference flow. Remote GitHub Actions remain environment-bound.

## Draft and published record snapshots (2026-12-04)

Records now retain a working `data` value and a separate immutable public
`published_data` snapshot plus a published-version marker. Editing an already
published record changes only the working copy; the editor shows **Republish**
when those versions diverge. Publish replaces the public snapshot and unpublish
clears it while retaining the working copy. Existing status-field publication
remains compatible: moving from a non-published status to the configured
published status publishes the record, and moving away from that status removes
its snapshot. Entities without a publish status field retain their current
immediately-live behavior. Public list/get/filter/search/sort, relation
expansion, and media-reference checks read the snapshot and expose its version
and publication date, not draft edit metadata.

The additive migration backfills live records for public entities and only
status-matching records for status-controlled entities, leaving drafts and
soft-deleted records unpublished. New `POST .../publish` and `POST
.../unpublish` actions are documented in OpenAPI and exposed in the record
editor. Format, lint, typecheck, build, all 166 API tests (including the
PostgreSQL restore drill), and all 11 Playwright E2E tests pass at this
milestone.

## Record revision history (2026-12-04)

Each record content version now has a tenant-scoped revision snapshot. Create,
edit, publish, unpublish, trash, restore, and revision restore events are
captured. Existing records receive one baseline snapshot from the migration;
history is protected by RLS and cascades when a record is permanently deleted.

The paginated API exposes history and restores a selected revision as a new
version. Restore revalidates changed fields, current permissions, relations, and
uniqueness, runs update plugin hooks, records an audit event, and keeps the
public snapshot stable until an explicit republish. Admin Studio shows the
latest 20 revisions, respects field read permissions, and offers a restore
action.

Format, lint, typecheck, build, all 167 API tests (including the PostgreSQL
restore drill), all 11 Playwright E2E tests, and OpenAPI route coverage pass.
Revision retention is currently unlimited; retention controls remain a future
operations feature.

## Invitations and account recovery (2026-12-04)

Tenant admins can email viewer, editor, or admin invitations from the Members
page, view pending invitations, and revoke them. Invitation links expire after
seven days, rotate on resend, are stored as hashes, and are single-use. New
users set their name and password while accepting; existing users must verify
their password. Owner access remains on the owner-only management path.

Password recovery has a public request/reset flow. Unknown, disabled, and known
accounts receive the same response; the API rate-limits requests and enforces a
minimum response duration. Reset links expire after one hour and are stored as
hashes. Successful reset revokes all sessions and records an audit event.
Admin Studio includes invite acceptance and recovery screens.

SMTP delivery uses `SMTP_URL`, `MAIL_FROM`, and `APP_PUBLIC_URL`. These are
optional at startup so existing installs continue to run. Email actions fail
with a configuration message until SMTP is set. The API integration suite and
all 12 Admin Studio Playwright end-to-end tests pass, including SMTP-unconfigured
recovery and invitation screens. Formatting, lint, typecheck, and workspace
build/test checks pass.

## Scheduled publishing and approvals (2026-12-04)

Entities can require review before publication. Decisions are tied to the
record version, require a different admin/owner reviewer, and are audited.
Review-enabled records do not bypass approvals through legacy status-field
publishing or revision restore. Editors can schedule approved versions; edits
invalidate prior approvals and schedules. A bounded, advisory-locked worker
publishes due schedules in tenant transactions and creates a content revision
and audit event. Run `cli:publish-due` from a frequent cron/systemd job (usually
every minute); no in-process scheduler or external queue is installed.

Prisma migration `scheduled_publishing_approvals` is additive and defaults
existing entities to no required review. Full workspace tests pass (24 API
suites, 171 tests), including the workflow integration test; formatting, lint,
typecheck, build, OpenAPI route coverage, and all 12 Admin Studio browser tests
pass. Release CI and container publishing still need the tagged-release run.

## Custom roles and tenant localization (2026-12-04)

Tenant owners can define roles with viewer, editor, or admin baselines and add
tenant-scoped permissions. Baseline permissions remain in effect; custom roles
cannot grant tenant ownership or role management. Owners can assign roles to
other members, and memberships have a composite tenant-bound foreign key to
prevent cross-tenant role assignment. Role changes are audited and active
sessions resolve the current permissions from the database.

Tenant owners can set a BCP 47 locale and IANA time zone. The active tenant
settings are included in session context and used by Admin Studio date and
number formatting. The additive `custom_roles_localization` migration adds
RLS-protected custom roles and locale/time-zone columns.

Verification: format, lint, typecheck, build, and workspace tests pass (24 API
suites, 171 passed and one restore-drill test skipped). The custom roles and
OpenAPI focused tests pass. All 13 Admin Studio Playwright E2E tests pass,
including the owner role and localization UI flow.

## Media organization and variants (2026-12-04)

The media library now supports tenant folders, normalized tags, and filtering
by either. Static images wider than each supported breakpoint generate WebP
variants at 320, 640, and 1280 pixels; GIF animation and the original upload are
preserved. Variant storage is included in quota totals and maintenance purge.
Media deletion is blocked while any record, including drafts or trash,
references the asset. Deleting an empty folder also detaches media that is
already in trash.

The additive `media_organization_variants` migration adds folders, tags, and
tenant-RLS-protected variant metadata. Verification: workspace tests pass (24
API suites, 172 passed and one restore-drill test skipped); media and OpenAPI
focused tests pass (12); all 14 Admin Studio Playwright tests pass. Format,
lint, typecheck, build, and Prisma validation pass.

---

## Completed

| Item | Summary | Key locations |
| ---- | ------- | ------------- |
| R-000 | Documentation baseline, ADR-001 … ADR-027, AGPL-3.0 | `docs/decisions/` |
| R-001 … R-007 | pnpm/Turborepo workspace, strict TS, NestJS API, Next.js Admin Studio, Prisma, CI, setup docs | root configs, `.github/workflows/ci.yml` |
| R-101 … R-108 | Tenants, users, memberships, sessions (Argon2id, CSRF), API keys, tenant context, roles, audit, first-run setup, platform tenant administration, RLS | `apps/api/src/{auth,tenancy,members,audit,database}`, `apps/admin/src/app/(studio)/tenants` |
| R-109 | Owner tenant administration, cross-tenant member/schema access tools, tenant branding and theme preference | `apps/api/src/{tenancy,config-sync}`, `apps/admin/src/app/(studio)/settings` |
| R-201 … R-204 | Field type registry (12 types) with shared validators, entity/field metadata, versions | `packages/contracts/src/fields.ts`, `apps/api/src/metadata` |
| R-301 … R-306 | JSONB record engine: CRUD, validation, uniqueness, filters/sort/search/pagination, field permissions, optimistic concurrency, soft delete | `apps/api/src/records` |
| R-1301 … R-1302 | Draft/published snapshots, safe unpublish/republish, tenant-protected revision history and restore | `apps/api/src/{records,public-api}`, `apps/admin/src/app/(studio)/content` |
| R-1303 | Validated rich-text block documents, typed Admin Studio editing and SDK `RichTextDocument` output | `packages/contracts/src/fields.ts`, `apps/admin/src/components/field-input.tsx`, `packages/sdk/src/codegen.ts` |
| R-1304 | Expiring tenant invitations, one-time password recovery, SMTP delivery, session revocation and Admin Studio flows | `apps/api/src/{auth,members}`, `apps/admin/src/app/{invite,forgot-password,reset-password}` |
| R-1305 | Version-specific review approvals, durable scheduled publishing, recurring due-publish CLI worker, Admin Studio workflow controls | `apps/api/src/records`, `apps/api/src/cli/publish-due.ts`, Admin record and schema pages |
| R-1306 | Tenant-scoped custom permission roles and locale/time-zone settings with owner UI and audit trail | `apps/api/src/tenancy`, `apps/api/src/members`, `apps/admin/src/app/(studio)/settings` |
| R-1307 | Tenant media folders and tags, responsive WebP variants, quota/purge accounting, and reference-safe deletion | `apps/api/src/media`, `apps/admin/src/app/(studio)/media`, `apps/api/prisma/migrations/20261204081801_media_organization_variants` |
| R-401 … R-404 | Admin Studio: login/setup, schema builder, metadata-driven forms and lists, members, API keys, audit log; §15 e2e | `apps/admin` |
| R-501 … R-503 | Relationships: `record_links`, target validation, expansion, relation picker | `relations.service.ts`, `relation-picker.tsx` |
| R-601 … R-606 | OpenAPI 3.1 + docs UI + tenant spec, contract tests, SDK, CLI, config export/diff/apply, rate/size limits | `packages/{sdk,cli}`, `apps/api/src/{openapi,config-sync}` |
| R-701 … R-705 | Media (local/S3 drivers, content sniffing), media library, public API, template engine, CMS template | `apps/api/src/{media,public-api,templates}`, `templates/cms` |
| R-801 … R-802 | Template upgrade plans/apply/history, trusted plugins with capabilities, `cms-publishing` sample | `template-upgrade.service.ts`, `apps/api/src/plugins`, `plugins/` |
| R-901 … R-904 | Dockerfiles + prod compose + Caddy, JSON logs with request ids, quotas/usage, maintenance job, backup/restore + drill, runbooks, security checklist | `apps/*/Dockerfile`, `docker-compose.prod.yml`, `scripts/`, `docs/operations/` |
| R-1001 | Product named ByteContent (by ByteRings): `@byterings-dev/*` packages, `bytecontent` CLI, MIT license (ADR-028), starter brand | `docs/brand/`, `LICENSE`, `docs/decisions/028-licensing-mit.md` |

Database migrations (in order): `identity_tenancy`, `metadata_engine`,
`record_engine`, `relationships`, `media_and_templates`,
`upgrades_and_plugins`, `tenant_admin_theme`, `record_publication_snapshots`,
`record_revisions`, `member_invitations_recovery`, and
`scheduled_publishing_approvals`, `custom_roles_localization`, and
`media_organization_variants`. Tenant-owned tables use
RLS; password reset tokens are installation-wide and accessed through system
database operations.

---

## Decisions made during implementation

- Mature majors pinned: TypeScript 5.9, NestJS 11, Next.js 15.5, Prisma 6,
  Vitest 3, ESLint 9 (newer majors exist; upgrade deliberately).
- Tenant isolation is enforced twice: explicit `tenantId` filters and
  PostgreSQL RLS (`FORCE ROW LEVEL SECURITY`, non-superuser app role).
  `TenantDb.system()` bypasses RLS only in vetted installation-wide paths.
- Field keys/types and entity keys are immutable (ADR-020 addendum).
- The Admin Studio reaches the API through a runtime proxy route
  (`API_URL` read at runtime, not baked into the build).
- Prisma blocks AI agents from `migrate reset`/`migrate dev`; migrations are
  generated with `pnpm --filter @byterings-dev/api db:new-migration <name>`
  (`prisma migrate diff` + shadow database) and tests never wipe databases.
- Backups/restores must use a role that bypasses RLS; restores keep owners.
- `tar` is implemented in `scripts/lib/tar.mjs` (no host `tar` dependency).
- Turborepo strict env mode: env vars used by tests/builds are declared in
  `turbo.json` (`passThroughEnv`, `env`).

---

## Known limitations

- Rate limiting state is in memory (single API instance).
- No MFA/SSO, billing, search engine or GraphQL (V1 non-goals).
- SVG uploads are rejected (would need sanitizing).
- Database and role names keep the original `byterings` prefix
  (`byterings_dev`, role `byterings`) so existing installations keep working.

---

## In Progress
- R-1001–R-1003 and R-1006: Release metadata, compatibility evidence, the
  native installer, the editable and server Docker installers, and npm
  distribution are implemented. The v0.1.6 tagged run published the GitHub
  release, public GHCR images, and all four npm packages. v0.1.7 adds checks
  in PR CI for an unmigrated native install and clean npm tarball consumption,
  plus a published-artifact smoke job on the tag workflow.
- R-1004: `version` and `doctor` report runtime, installation, readiness, and
  plugin integrity. Migration state and full diagnostics remain pending.
- R-1005: The server Docker updater checks compatibility, pulls before
  downtime, stops the API for a database and local media backup, applies
  migrations on startup, and verifies readiness. It serializes updates per
  installation and checks readiness again if it restores the previous image
  pin. A migration can still require restoring the backup. Native and
  object-store-backed upgrades use the documented operator procedure.
- R-1101–R-1103 and R-1201–R-1202: v0.1.6 published the digest-pinned first-party
  plugin, catalog, and compatibility report. The CLI validates local plugin
  directories and uses digest and exact compatibility checks when installing
  or updating plugins from the release catalog. The API checks the locked
  digest and version before loading the plugin.

## Pending
- Run the v0.1.8 tagged release and its published-artifact smoke job. Confirm
  public DNS and certificate issuance on the target deployment host.
- R-1202–R-1203: Browser marketplace, publisher identity/review, independent
  signing, moderation, and revocation operations.
- ARM64 prebuilt images, final product branding, and the first hosted SaaS
  pilot are outside the v0.1.7 self-hosted beta.

## Blockers
None.

## Environment notes (development machine)
- Workspace checks use Node.js 25.6.1. Node.js 24 remains the `.nvmrc` default;
  package engines accept Node.js 24 and later.
- PostgreSQL-backed tests use a disposable PostgreSQL 17 Docker container on a
  dedicated port and are stopped after each verification run. No other local
  database is used by these tests.
- The v0.1.4 tagged compatibility run failed in native Node.js 25. The v0.1.5
  branch CI run passed on Node.js 24 and 25, but the v0.1.5 tag predates the
  plugin-lock fix and its Docker job fails on the tracked lock file.

## v0.1.4 release verification (2026-12-04)

Prepared the platform, CLI, SDK, contracts, installer, Docker image defaults,
environment examples, and standalone installer templates for `0.1.4`. The CLI
plugin compatibility test now reads the active platform version from release
metadata so later version bumps do not leave a stale assertion behind.

Local release checks passed on Node.js 24.23.0 and 25.6.1 against PostgreSQL
17: formatting, lint, typecheck, build, isolated plugin tests, workspace tests,
and all 14 Playwright E2E tests. The PostgreSQL backup/restore drill passed
separately using PostgreSQL 18 client tools against the disposable PostgreSQL
17 server. Release-version and standalone installer asset checks passed.
Production and loopback-local Docker Compose stacks both built from source,
reached API readiness, and loaded `cms-publishing@1.0.0`; their disposable
containers and volumes were removed after verification. The v0.1.4 tagged
GitHub Actions run failed in its native Node.js 25 matrix job, so image and
compatibility evidence publication did not complete.

## Release plugin lock rerun fix (2026-12-05)

The release compatibility workflow generated `.bytecontent/plugins.lock.json`
with exclusive-create mode even though the repository already tracks that lock.
The lock-generation script now accepts and verifies an identical plugin pin,
preserves unrelated plugin entries, and atomically updates a stale requested
pin. Repeated invocation passed against both the tracked lock and a temporary
lock containing an outdated plugin pin plus an unrelated entry. Script
formatting and lint passed. A fresh tagged GitHub release run is still needed
to verify the complete Docker compatibility job and publish release evidence.

## v0.1.6 release preparation (2026-12-05)

Prepared platform, package, CLI fallback, installer template, and Docker image
defaults for v0.1.6. This release includes the plugin-lock rerun fix committed
after the v0.1.5 tag. Version consistency, installer asset, release metadata,
Compose configuration, formatting, lint, typecheck, production build, and
isolated API plugin tests passed on Node.js 24. PostgreSQL integration tests,
Playwright E2E, and the tagged Docker readiness job still require CI. The
[v0.1.6 tag workflow](https://github.com/byterings/byteringscms/actions/runs/47518710411)
subsequently passed and published the release, compatibility evidence, images,
and npm packages.


## v0.1.7 self-hosted beta candidate

The native installer now uses a database connection probe that works before
the first migration. Server installs default SMTP links to the configured
HTTPS domain. The npm SDK adds `createPublicClient` for typed, anonymous
access to published records. The release docs record the beta support
matrix, customer install paths, and upgrade and restore procedure.

Local validation passed on Node.js 24.23.0 and 25.6.1 with PostgreSQL 17,
including the 173 API tests, the PostgreSQL restore drill, and all 14
Playwright tests on each runtime. The guided native installer applied all
13 migrations to an empty database. Both release Compose configurations
reached readiness and loaded the pinned first-party plugin. Staged npm
packages installed in a clean consumer folder, the editable Docker
installer built and initialized its source project, and the server installer
served published records and media through the SDK over HTTPS. The server
smoke also checked invitation and password-reset delivery in a test inbox,
scheduled publication, and tenant isolation.

The server smoke started from the published v0.1.6 installer and images,
mirrored into a local test registry. A forced candidate startup failure
restored v0.1.6 and its readiness checks passed. A subsequent v0.1.7 upgrade
preserved the owner account, published article and uploaded media. The
checksummed updater backup restored all three into a separate empty
database and media directory. Release report and plugin artifact generation,
the production dependency audit and static GitHub Actions validation also
passed locally. The v0.1.7 tagged GitHub run passed on rerun and verified the published artifacts.

## v0.1.8 native project installer candidate

The npm installer now prompts for native, local Docker, or server Docker mode.
`create-bytecontent my-cms --mode native` extracts the version-matched editable
project, installs dependencies using pnpm 10, builds the workspace, guides
tenant mode, API and Studio port selection and PostgreSQL connection setup,
asks before migrations, starts both services, and creates the first
administrator. A reachable PostgreSQL 17 database and restricted application
role are required. Native projects include a README, local development scripts
and developer tooling configuration. The installer reuses the saved environment
and skips administrator creation if setup has already completed.

The v0.1.8 release versions are aligned locally. The release and PR smoke
workflow now exercises the native installer from npm artifacts, including
first-run setup, resume, and login after running the generated development
command. Local verification passed on Node.js 25 with disposable PostgreSQL 17:
the packed installer created a fresh native project, accepted individual
database and custom port settings, applied all 13 migrations, created the
owner, resumed without modifying its saved environment, and verified login
after `pnpm dev`. The editable and server Docker scaffolds and Compose configuration also
passed. Bootstrap of pnpm through npm passed with no global pnpm on PATH. Workspace formatting, lint, typecheck, release-version and installer
asset checks passed, along with all 34 CLI and installer unit tests.
Publication and the full tagged release matrix remain pending.
