# Project Context

System understanding for developers and agents. Describes the intended
architecture; check `project_status.md` for what is implemented.

## Overview

A multi-tenant, metadata-driven application platform. Tenants define
entities, fields, relationships and permissions as metadata; the platform
provides storage, validation, authorization, REST APIs and a generated
Admin Studio at runtime. The first application is a headless CMS template.
Self-hostable first, SaaS-ready (ADR-001, ADR-002). Licensed MIT (ADR-028).

## Architecture

- **Backend:** NestJS + TypeScript modular monolith (`apps/api`), REST
  `/api/v1`, OpenAPI contract.
- **Frontend:** Next.js Admin Studio (`apps/admin`), a client of the same
  API. Customer frontends use the REST API or the TypeScript SDK. The SDK
  provides a tenant-scoped public client for anonymous published reads.
- **Database:** PostgreSQL. Relational tables for system data; JSONB
  `records.data` for working metadata-managed values and
  `records.published_data` for the immutable public snapshot, with a separate
  snapshot version and publication time. Records support tenant-scoped,
  version-bound review decisions and durable scheduled publication. Prisma for
  schema/migrations.
- **Shared contracts:** `packages/contracts` — Zod schemas and types used
  by API, Admin Studio and SDK.
- **Lifecycle tooling:** `packages/cli` is the operator/developer CLI. Its
  schema commands are separate from installation and update commands. Native
  runtime management and Docker image management have different adapters.
  The npm installer extracts the same release-matched project source for native
  and local Docker modes. The native path configures PostgreSQL using the
  lifecycle CLI and starts both development services with the saved environment.
- **Release compatibility:** versioned platform and plugin metadata reports
  supported ranges separately from CI-tested combinations (ADR-029).
  CLI and installer packages accept Node.js major 24 or later; exact Node
  majors remain separately listed in release compatibility evidence.
  A numeric release tag identifies the source, versioned Docker images and npm
  packages. Published-artifact verification exercises install, upgrade and
  restore. Docker updates verify the release report, ask before downtime and
  migrations, stop the API for the database and media backup, and check
  readiness after startup. Native updates remain an operator-managed
  source/runtime workflow. Plugin discovery uses a
  bundled, schema-validated static catalog; a listing is not installable or
  tested unless it has an immutable artifact digest and matching evidence.
  Native local plugin installs are version/digest-pinned and checked by the API
  before loading; Docker Compose mounts those files and pins persistently.
  Remote marketplace installs still require a release artifact and publisher
  workflow.

## Repository layout (target)

```
apps/api            NestJS API
apps/admin          Next.js Admin Studio
packages/contracts  Shared Zod schemas, field-type definitions, API types
packages/sdk        TypeScript client SDK
packages/cli        Developer CLI
templates/cms       CMS application template
plugins/            Trusted local plugins
infrastructure/     Docker and deployment files
docs/decisions      ADRs
```

## Modules (inside `apps/api`)

| Module | Responsibility |
| ------ | -------------- |
| config | Environment validation |
| health | Liveness/readiness |
| database | Prisma client, tenant-scoped transactions (RLS session settings) |
| tenancy | Tenant resolution and request context (ADR-017) |
| auth | Passwords, sessions, CSRF, API keys (ADR-013) |
| permissions | Built-in roles, permission checks (ADR-018) |
| audit | Audit events (ADR-024) |
| metadata | Entities, fields, field-type registry, versions (ADR-020) |
| records | Generic record CRUD, validation, querying, typed rich-text block values, published snapshots, revision restore, approvals, and scheduled publishing (ADR-015/019/021/030/031/032/034) |
| relations | Record links and expansion (ADR-022) |
| media | Storage drivers, tenant folders/tags, image variants, reference-safe cleanup (ADR-023/036) |
| public-api | Anonymous reads of published snapshots for public content (ADR-025, ADR-030) |
| templates | Template install/upgrade (ADR-026) |
| plugins | Trusted plugin hooks |
| release metadata | Supported runtime/platform/plugin combinations and CI evidence |

## Request flow

1. Resolve installation and tenant context (session, API key, or public slug).
2. Authenticate caller.
3. Verify membership / API-key scope.
4. Load entity metadata in tenant scope.
5. Authorize the entity/record action.
6. Validate fields against metadata and field permissions.
7. Persist inside a tenant-scoped transaction (RLS as second layer).
8. Serialize only permitted fields.
9. Emit audit event.

## Tenancy

- `TENANCY_MODE=single|multi`. Single resolves every request to the
  installation default tenant; multi uses the session's active tenant.
- Client-supplied tenant IDs are never trusted.
- Every tenant-owned table carries `tenant_id`; queries are scoped in code
  and by PostgreSQL row-level security policies.
- Built-in `admin` membership grants full content and member management only
  inside that tenant. Tenant owners alone manage tenant settings and
  cross-tenant actions; a cross-tenant action verifies ownership of every
  source and destination tenant. Per-tenant Admin Studio brand colors are
  stored with the tenant; light/dark mode is a per-user browser preference.
- Tenant owners can define custom permission bundles based on viewer, editor,
  or admin. Baseline role permissions remain active and custom permissions are
  additive. Custom roles cannot grant tenant ownership or custom-role
  management; only owners can manage and assign roles. The active tenant's
  locale and IANA time zone are available in session context and are used by
  Admin Studio date and number formatting.

## Integrations

- Object storage: local filesystem or S3-compatible (ADR-023).
- No Redis, queue, or search engine yet (ADR-012).

## Constraints

- PostgreSQL only (ADR-003). No tenant-triggered DDL (ADR-004).
- No GraphQL, microservices, marketplace service or billing in the first
  platform release. Trusted plugin distribution and a static registry are
  staged after installation/update safety (ADR-029).
- Tenant isolation tests are release blockers.
