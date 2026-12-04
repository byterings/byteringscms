# Roadmap

Planned work, ordered by phase (see `developmentPlan.md` §14). The status
here is the plan; `project_status.md` is the record of what is actually
implemented. Never assume a roadmap item exists in code without checking.

## Format

Each item: **ID**, **Title**, **Description**, **Priority**, **Status**
(`pending`, `in-progress`, `done`, `blocked`).

IDs: `R-000` documentation; `R-0xx` Phase 0; `R-1xx` Phase 1; … `R-9xx` Phase 9.
Lifecycle work uses `R-10xx` onward; plugin distribution and release
compatibility use `R-11xx` and `R-12xx`.

---

## Documentation

| ID | Title | Description | Priority | Status |
| -- | ----- | ----------- | -------- | ------ |
| R-000 | Documentation baseline | Hygiene files, AGPL license, ADRs 001–027, real context/roadmap/status, aligned README/plan/agent guide | High | done |
| R-013 | Editable Docker project installer | Package a release-matched CMS source scaffold in `create-bytecontent`, then build/run the generated local project with Docker Compose | High | done |

## Phase 0 — Repository and engineering foundation

| ID | Title | Description | Priority | Status |
| -- | ----- | ----------- | -------- | ------ |
| R-001 | Workspace and tooling | pnpm workspace, Turborepo, strict shared TypeScript config, ESLint, Prettier | High | done |
| R-002 | API application | NestJS app, Zod environment validation, `/api/v1/health` and `/api/v1/ready`, test setup | High | done |
| R-003 | Database and migrations | Prisma, PostgreSQL connection, migration workflow, test database handling | High | done |
| R-004 | Admin application | Next.js Admin Studio skeleton with Tailwind, typed API client stub | High | done |
| R-005 | Local services | `docker-compose.yml` for Postgres; scripts for the native local Postgres | High | done |
| R-006 | CI pipeline | GitHub Actions: install, lint, typecheck, test with a Postgres service | High | done |
| R-007 | Local setup documentation | Prerequisites and commands in README | High | done |

## Phase 1 — Identity, tenancy and authorization

| ID | Title | Description | Priority | Status |
| -- | ----- | ----------- | -------- | ------ |
| R-101 | Tenancy data model | Installation, tenants, users, memberships, sessions, API keys tables | High | done |
| R-102 | Authentication | Argon2id passwords, DB sessions, httpOnly cookie, CSRF, login/logout/me (ADR-013) | High | done |
| R-103 | Tenant context | Request-scoped tenant resolution (ADR-017), tenant-scoped data access, PostgreSQL RLS defense | High | done |
| R-104 | Roles and permissions | Built-in roles and permission matrix, authorization service and guards (ADR-018) | High | done |
| R-105 | Audit foundation | Audit event service and storage (ADR-024) | High | done |
| R-106 | Bootstrap | Installation setup command creating the first tenant and owner; tenant switch | High | done |
| R-107 | Tenant isolation suite | Two-tenant integration tests for every tenant-owned resource | High | done |
| R-108 | Platform tenant administration | Platform admins can list and create tenants in multi-tenant mode, with owner assignment and tenant switching | High | done |
| R-109 | Owner tenant administration and branding | Tenant-scoped admin permissions, owner-verified member access transfer and schema distribution, and per-tenant Admin Studio branding with user light/dark preference | High | done |

## Phase 2 — Metadata engine

| ID | Title | Description | Priority | Status |
| -- | ----- | ----------- | -------- | ------ |
| R-201 | Field type registry | text, richtext, integer, decimal, boolean, date, datetime, select, multiselect, relation, media — each with config schema, validation, serialization, filter ops | High | done |
| R-202 | Entity and field metadata | Tables, ownership/status, stable IDs and keys | High | done |
| R-203 | Metadata admin API | CRUD for entities and fields with validation and compatibility checks | High | done |
| R-204 | Metadata versioning | `metadata_versions` history (ADR-020) | Medium | done |

## Phase 3 — Generic record engine

| ID | Title | Description | Priority | Status |
| -- | ----- | ----------- | -------- | ------ |
| R-301 | Record CRUD | JSONB records, create/read/update/delete via `/api/v1/entities/:entityKey/records` | High | done |
| R-302 | Record validation | Metadata-driven validation, defaults, required, unique values (ADR-021) | High | done |
| R-303 | Querying | Pagination with hard maximum, sorting, filtering by type-safe operators, field selection | High | done |
| R-304 | Field permissions | Field read/write rules in serialization and writes | High | done |
| R-305 | Concurrency and soft delete | `version` conflicts (ADR-019), soft delete + restore (ADR-015) | High | done |
| R-306 | Record audit and isolation | Audit events and cross-tenant tests for records | High | done |

## Phase 4 — Admin Studio vertical slice

| ID | Title | Description | Priority | Status |
| -- | ----- | ----------- | -------- | ------ |
| R-401 | Studio shell | Login, session, tenant switcher, navigation, error/loading states | High | done |
| R-402 | Entity and field builder | Create/edit entities and fields from the field type registry | High | done |
| R-403 | Record manager | Metadata-driven list and create/edit forms | High | done |
| R-404 | Vertical slice e2e | Playwright test of developmentPlan §15 | High | done |

## Phase 5 — Relationships

| ID | Title | Description | Priority | Status |
| -- | ----- | ----------- | -------- | ------ |
| R-501 | Relationship engine | `record_links`, cardinalities, same-tenant target validation (ADR-022) | High | done |
| R-502 | Expansion | `expand` parameter with depth and size limits | High | done |
| R-503 | Relationship UI | Relation pickers and display in the Studio | Medium | done |

## Phase 6 — API hardening and developer experience

| ID | Title | Description | Priority | Status |
| -- | ----- | ----------- | -------- | ------ |
| R-601 | OpenAPI | Published spec and docs UI for all routes | High | done |
| R-602 | TypeScript SDK | Typed client package | High | done |
| R-603 | API key management | Create/revoke scoped keys via API and Studio | High | done |
| R-604 | Limits | Rate limiting and request size limits | High | done |
| R-605 | Config export/import/diff | Metadata as JSON files; read-only diff; plan-then-apply push | High | done |
| R-606 | CLI | `entities:list`, `export`, `import`, `schema:diff`, `schema:push`, `template:install` | Medium | done |

## Phase 7 — Media and CMS template

| ID | Title | Description | Priority | Status |
| -- | ----- | ----------- | -------- | ------ |
| R-701 | Media storage | Storage driver interface, local + S3 drivers, upload validation (ADR-023) | High | done |
| R-702 | Media library UI | Upload, list, pick media in the Studio | Medium | done |
| R-703 | Public API | Anonymous read of public entities/fields/published records (ADR-025) | High | done |
| R-704 | Template engine | Manifest format, install on a tenant, ownership tracking | High | done |
| R-705 | CMS template | Article, Page, Category, Tag, Author; slugs, SEO, draft/published | High | done |

## Phase 8 — Template/plugin lifecycle and upgrades

| ID | Title | Description | Priority | Status |
| -- | ----- | ----------- | -------- | ------ |
| R-801 | Template upgrades | Plan/diff, conflict detection for overrides (ADR-026), upgrade history | High | done |
| R-802 | Plugin contract | Manifest, capabilities, trusted lifecycle hooks, sample plugin | Medium | done |

## Phase 9 — Production readiness

| ID | Title | Description | Priority | Status |
| -- | ----- | ----------- | -------- | ------ |
| R-901 | Production containers | Dockerfiles, production compose, secure env template | High | done |
| R-902 | Observability and quotas | Structured logs, error handling, basic tenant quotas | High | done |
| R-903 | Backup and restore | Scripts and a demonstrated restore | High | done |
| R-904 | Runbooks and security review | Install/upgrade/backup runbooks, security checklist, dependency audit | High | done |

## Phase 10 — Installation and lifecycle CLI

| ID | Title | Description | Priority | Status |
| -- | ----- | ----------- | -------- | ------ |
| R-1001 | Support policy and release metadata | Define Node.js/PostgreSQL/API/CLI support ranges and versioned release manifest | High | in-progress |
| R-1002 | Native installer | Prompted prerequisite/database checks, secure root env, migrations, first admin | High | in-progress |
| R-1003 | Docker installer | Generate pinned deployment config, start versioned services, readiness and first-run guide | High | in-progress |
| R-1004 | Doctor and status commands | Diagnose prerequisites, deployment type, versions, database, migrations, health | High | in-progress |
| R-1005 | Safe update workflow | Compatibility check, backup, native/Docker update, migrations, health and rollback guidance | High | in-progress |
| R-1006 | CLI distribution and update guidance | Publishable CLI package, version check, package-manager-specific update instructions | Medium | in-progress |

## Phase 11 — Plugin package and update lifecycle

| ID | Title | Description | Priority | Status |
| -- | ----- | ----------- | -------- | ------ |
| R-1101 | Plugin release manifest | Compatibility, dependencies, capabilities, immutable artifact and digest schema | High | done |
| R-1102 | Trusted plugin install/update | Explicit review, integrity verification, version pinning, rollback and restart guidance | High | in-progress |
| R-1103 | Plugin compatibility suite | Run maintained plugin tests across supported platform/runtime matrix; publish evidence | High | in-progress |

## Phase 12 — Plugin directory / marketplace

| ID | Title | Description | Priority | Status |
| -- | ----- | ----------- | -------- | ------ |
| R-1201 | Static registry format and client | Discover releases and compatibility evidence without runtime registry dependency | Medium | done |
| R-1202 | Marketplace experience | Browse/search plugins, inspect publisher/capabilities/test evidence, link to install | Medium | in-progress |
| R-1203 | Publisher and review operations | Define identity, submission, moderation, signing-key, takedown and disclosure policies | High | pending |

## Phase 13 — Professional CMS workflows

| ID | Title | Description | Priority | Status |
| -- | ----- | ----------- | -------- | ------ |
| R-1301 | Draft and published snapshots | Keep working edits private until publish; unpublish without deleting working content; preserve live content during migration | High | done |
| R-1302 | Record revision history | Capture content revisions, compare versions and restore a prior revision with audit history | High | done |
| R-1303 | Rich text and structured content | Provide safe rich-text and structured fields with server-side sanitization and typed editing | High | done |
| R-1304 | Member invitations and account recovery | Invite users by expiring single-use tokens and recover passwords without exposing account state | High | pending |
| R-1305 | Scheduled publishing and approvals | Schedule publication and add configurable review/approval transitions with audit events | Medium | pending |
| R-1306 | Custom roles and localization | Let owners define scoped role permissions and configure tenant locale/timezone conventions | Medium | pending |
| R-1307 | Media organization and variants | Add folders/tags, responsive variants and predictable cleanup for media references | Medium | pending |
