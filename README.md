<p align="center"><img src="docs/brand/logo.svg" alt="ByteContent" width="280"></p>

# ByteContent

**The open-source, multi-tenant headless CMS by ByteRings.**

> A self-hostable, SaaS-ready application platform with a
> metadata-driven core, a headless API, and an extensible
> application/template system.

**Project status:** See `project_status.md` for the current
implementation state.\
**License:** MIT (see `LICENSE`).\
**Initial application:** Headless CMS.\
**Primary deployment target:** Self-hosted first, SaaS-ready from day
one.\
**Initial database:** PostgreSQL.\
**Initial backend:** NestJS + TypeScript.\
**Initial admin frontend:** Next.js + TypeScript.

------------------------------------------------------------------------

## 1. What We Are Building

This project is a general-purpose, metadata-driven application platform.
It provides the reusable foundation required to build different business
applications without hardcoding each application's domain logic into the
platform core.

A tenant or developer should be able to define:

-   Entities (for example, `Article`, `Product`, `Customer`, or
    `Project`)
-   Fields and field types
-   Relationships between entities
-   Validation rules
-   Views and display configuration
-   Roles and permissions
-   API access policies
-   Application templates and extensions

The platform interprets these definitions at runtime and provides record
storage, validation, APIs, permissions, and a default administration
experience.

The first product built on this foundation will be a **headless CMS
template**. CRM, ecommerce, project management, HRMS, and other
application templates are future possibilities. They are not separate
hardcoded modules in the core.

### Product definition

**A multi-tenant, extensible, metadata-driven application platform with
a headless CMS as its first application template.**

### Core product principles

1.  **Metadata first:** entities, fields, relationships, and application
    behavior are described as metadata.
2.  **Headless by default:** the platform exposes APIs; customers are
    free to build their own web or mobile frontend.
3.  **Developer-friendly:** configuration files, CLI, SDK, OpenAPI,
    migrations, and predictable APIs are first-class capabilities.
4.  **UI and API share one contract:** the admin UI must be generated
    from the same metadata and API contracts used by the backend.
5.  **Tenant isolation is mandatory:** every tenant-owned operation must
    be scoped and tested.
6.  **Self-hostable, SaaS-ready:** one product and one codebase support
    both deployment models.
7.  **Extensible without core forks:** templates and plugins extend the
    platform through documented interfaces.
8.  **Upgrade-safe:** platform and template upgrades must preserve
    tenant data and customizations.
9.  **Small vertical slices before broad features:** prove a complete
    workflow before expanding the feature set.
10. **Security over convenience:** never trust tenant IDs, permissions,
    or field visibility supplied by a client.

------------------------------------------------------------------------

## 2. What We Are Not Building First

Do not let future possibilities expand the first release indefinitely.

The initial release is **not** intended to include:

-   A complete CRM, ecommerce, HRMS, or project-management application
-   A visual website/page builder
-   GraphQL
-   A generic adapter for every database
-   A distributed microservices architecture
-   Kubernetes-based deployment
-   A complex workflow automation engine
-   A full marketplace for plugins and templates
-   Enterprise SSO, SCIM, or advanced billing
-   A search cluster before there is a real search requirement
-   Arbitrary SQL or DDL execution from the admin UI

These can be considered after the core metadata workflow is reliable.

------------------------------------------------------------------------

## 3. Product Layers

Keep responsibilities separated into four layers.

### 3.1 Application experience

-   Admin Studio: the platform's default administration UI
-   Customer websites and custom frontends
-   Mobile applications
-   Developer tools and documentation

The Admin Studio is only one client of the platform APIs. It must not
contain the only implementation of business rules.

### 3.2 Application engine

-   Tenant context and isolation
-   Entity and field metadata
-   Relationship metadata
-   Record storage and querying
-   Validation
-   Authentication and authorization
-   Media metadata and storage integration
-   API generation/runtime
-   Audit events

### 3.3 Extension platform

-   Application templates
-   Plugins
-   Lifecycle hooks and events
-   CLI and SDK
-   Configuration import/export
-   Migrations and upgrade tooling
-   Custom endpoints and integrations

### 3.4 Infrastructure

-   PostgreSQL
-   Object storage
-   Cache and queues when justified
-   Logging, metrics, and backups
-   Docker-based local and self-hosted deployment
-   SaaS hosting and tenant provisioning

**Dependency rule:** the core engine must not import or depend on CMS,
CRM, ecommerce, HRMS, or other application templates. Templates depend
on the platform contracts, never the reverse.

------------------------------------------------------------------------

## 4. Deployment and Tenancy Strategy

Deployment mode and tenant mode are separate concepts.

  -----------------------------------------------------------------------
  Deployment              Default tenant model    Notes
  ----------------------- ----------------------- -----------------------
  Self-hosted             Single tenant           Simple installation for
                                                  an individual
                                                  organization

  Self-hosted             Multiple tenants        Optional for hosting
                                                  providers or larger
                                                  installations

  SaaS                    Multiple isolated       Shared platform runtime
                          tenants                 with tenant-scoped data
                                                  and controls
  -----------------------------------------------------------------------

### Decision

Build a **self-hostable platform with SaaS-ready architecture**. Do not
build separate self-hosted and SaaS products.

The same application, APIs, metadata engine, and extension contracts
should run in both environments. Deployment configuration determines
whether the installation is single-tenant or multi-tenant.

### Tenant isolation requirements

-   Resolve tenant context from a trusted source: validated
    hostname/domain mapping, authenticated membership, or a
    server-controlled installation context.
-   Never trust a raw `tenant_id` supplied in request body, query
    string, or arbitrary client header.
-   Every tenant-owned database query must be scoped to the resolved
    tenant.
-   Unique constraints for tenant-owned names/slugs must include
    `tenant_id` where appropriate.
-   Cache keys, background jobs, object-storage paths, audit events, and
    exports must include tenant scope.
-   Cross-tenant access must fail closed.
-   Add automated tests that create two tenants and attempt to read,
    update, delete, and enumerate each other's records.
-   Use PostgreSQL Row-Level Security (RLS) as an additional defense
    where practical, not as a substitute for correct application
    authorization.
-   Background workers must establish tenant context explicitly for each
    job.

### SaaS evolution

Start with a small shared environment for controlled testing. Add
production-grade infrastructure only when usage and revenue justify it.
Do not make free-tier hosting a production reliability promise.

------------------------------------------------------------------------

## 5. Initial Technology Decisions

These are initial decisions, not a claim that every technology must be
used immediately.

  ------------------------------------------------------------------------
  Area                    Initial choice          Notes
  ----------------------- ----------------------- ------------------------
  Language                TypeScript              Shared language across
                                                  frontend, backend, CLI,
                                                  and SDK

  Monorepo                pnpm workspaces +       Shared packages and
                          Turborepo               consistent tooling

  Admin UI                Next.js + React         Admin client only; not
                                                  coupled to customer
                                                  frontends

  UI styling              Tailwind CSS +          Keep components
                          shadcn/ui               accessible and reusable

  Server state            TanStack Query          API state and cache

  Forms                   React Hook Form + Zod   UI validation; server
                                                  remains authoritative

  Backend                 NestJS                  Modular application
                                                  architecture

  API                     REST first              Versioned endpoints and
                                                  OpenAPI contract

  Database                PostgreSQL              Primary supported
                                                  database

  ORM                     Prisma initially        Keep persistence logic
                                                  behind internal
                                                  interfaces

  Record payloads         PostgreSQL JSONB        Metadata-managed record
                                                  values

  Local services          Docker Compose          Reproducible local
                                                  development

  Object storage          Local filesystem in     MinIO locally when
                          early development;      needed; S3/R2-compatible
                          S3-compatible interface storage later

  Cache/queue             Add Redis + BullMQ when Do not introduce before
                          needed                  a real use case

  Search                  Defer                   Add
                                                  Meilisearch/OpenSearch
                                                  only when required

  CLI                     Node.js + TypeScript    Project, schema,
                                                  template, and upgrade
                                                  commands

  API documentation       OpenAPI                 Contract for docs and
                                                  generated SDK

  Tests                   Unit, integration, and  Tenant isolation is a
                          end-to-end              release gate
  ------------------------------------------------------------------------

### Database support policy

-   PostgreSQL is the only required production database for the first
    release.
-   SQLite may be evaluated for local/demo use, but only if it does not
    distort the core architecture.
-   MySQL is a future adapter, not a V1 promise.
-   External database connections are a separate feature from the
    platform's own persistence.
-   Do not claim database portability until migrations, JSON behavior,
    indexing, transactions, and isolation have been tested on each
    provider.

------------------------------------------------------------------------

## 6. Data and Metadata Model

### 6.1 System data versus application data

Keep platform/system data in normal relational tables. Examples:

-   tenants
-   users
-   memberships
-   roles
-   permissions
-   sessions
-   API keys
-   entity definitions
-   field definitions
-   relationship definitions
-   audit events
-   template/plugin installation records
-   migration history

Metadata-managed business records are stored separately and interpreted
using the metadata definitions.

### 6.2 Initial record storage

Use a hybrid relational + JSONB approach. For V1, metadata-managed
records live in a generic records table.

Illustrative shape:

``` sql
records
-------
id
tenant_id
entity_id
data              -- JSONB
created_at
updated_at
created_by
updated_by
```

The exact schema must be designed and migrated deliberately. This
example is conceptual, not a command to create this exact table without
reviewing indexing, constraints, and lifecycle needs.

### 6.3 Why not pure EAV

Do not store every field as a separate row in a universal
`record_id / field_id / value` table. That makes common reads,
filtering, relationships, and API serialization unnecessarily
complicated.

JSONB provides a practical first implementation: - Flexible field
definitions - Straightforward record serialization - PostgreSQL indexing
options - Less schema churn when tenants add fields

Use relational columns for platform-critical data and JSONB for
metadata-managed record values.

### 6.4 Field definitions

A field definition should eventually describe:

-   Stable field ID
-   Internal key/name
-   Display label
-   Field type
-   Required/optional
-   Default value
-   Validation constraints
-   Read/write permissions
-   Unique/index configuration
-   Relationship target, when applicable
-   UI presentation hints
-   Whether the field is system-managed
-   Definition version and lifecycle state

Do not make the frontend invent field semantics. The backend metadata
contract is authoritative.

### 6.5 Field type registry

Start with a deliberately small set: - text - structured rich text with a
validated block document - integer - decimal/number - boolean - date -
datetime - JSON/object only for controlled advanced use - single
select - multi-select - relation - media/file reference

Avoid adding dozens of field types before validation, filtering,
serialization, and UI behavior are defined for each one. Rich-text values
use a JSON document with paragraph, heading, quote, code, bullet, and ordered
blocks. Block text is plain text, with optional bold/italic marks; raw HTML
is not interpreted. The server validates block types, headings and configured
size limits, and Admin Studio provides typed block editing. The shared
contracts and SDK expose the `RichTextDocument` type.

### 6.6 Relationships

Relationship metadata should describe: - Source entity and field -
Target entity - Cardinality: one-to-one, many-to-one, one-to-many, or
many-to-many - Ownership and deletion behavior - Whether the relation is
required - Permissions and visibility - Query/serialization behavior

For V1, implement the smallest useful relation set with explicit tests.
Do not assume a relation can be represented safely by a bare ID without
defining tenant scope and target validation.

### 6.7 Indexing and querying

-   Index `tenant_id`, `entity_id`, and common lifecycle columns.
-   Add JSONB indexes selectively based on actual query patterns.
-   Do not automatically create an index for every user-defined field.
-   Validate allowed filter and sort fields against metadata.
-   Enforce pagination limits and query complexity limits.
-   Never interpolate user-controlled field names into raw SQL without
    strict identifier validation and safe query construction.

------------------------------------------------------------------------

## 7. API Contract

REST is the initial API style. GraphQL is deferred.

Illustrative entity endpoints:

``` text
GET    /api/v1/entities/:entityKey/records
GET    /api/v1/entities/:entityKey/records/:recordId
POST   /api/v1/entities/:entityKey/records
PATCH  /api/v1/entities/:entityKey/records/:recordId
DELETE /api/v1/entities/:entityKey/records/:recordId
```

Illustrative metadata/admin endpoints:

``` text
GET    /api/v1/admin/entities
POST   /api/v1/admin/entities
GET    /api/v1/admin/entities/:entityId
PATCH  /api/v1/admin/entities/:entityId
POST   /api/v1/admin/entities/:entityId/fields
```

The exact route naming is to be finalized in the API design phase. Do
not create inconsistent routes across modules.

### API engine responsibilities

-   Resolve tenant context
-   Authenticate request
-   Authorize entity, record, and field operations
-   Load relevant metadata
-   Validate input against current metadata
-   Apply relationship rules
-   Execute tenant-scoped persistence
-   Serialize output according to permissions
-   Apply filtering, sorting, field selection, and pagination
-   Emit audit events
-   Return consistent errors

### API surfaces

Keep these concepts separate:

1.  **Public API:** explicitly published/public content only.
2.  **Authenticated API:** records the authenticated user is allowed to
    access.
3.  **Admin API:** platform metadata and management operations.

Do not expose drafts, private fields, internal tenant configuration, or
metadata management through public routes.

For entities configured with a publish field, the Admin Studio keeps edits to
published records private until **Publish** is selected. **Unpublish** removes
the public snapshot but keeps the working record. Status changes into or out of
the configured published value continue to publish or unpublish automatically.
That compatibility behavior is disabled for entities configured with an
approval workflow: content remains private until a separate reviewer approves
the current version and a user publishes it. Editors can submit review,
admins/owners can approve or reject, and the submitter cannot review their own
version. Approved versions can be scheduled from the record editor. Configure a
frequent job (typically every minute) to run
`pnpm --filter @byterings-dev/api cli:publish-due`; the worker is safe to run
more than once and cancels schedules made stale by edits.
The API also exposes `POST /api/v1/entities/{entityKey}/records/{id}/publish`
and `POST /api/v1/entities/{entityKey}/records/{id}/unpublish`. Public API
reads, relation expansion, and media visibility use the last published
snapshot. See [ADR-030](docs/decisions/030-record-publication-snapshots.md).
The record editor also keeps a version history; restoring a version creates a
new working version and leaves the public snapshot unchanged until republished.
History is available through `GET /api/v1/entities/{entityKey}/records/{id}/revisions`
and restoration through `POST /api/v1/entities/{entityKey}/records/{id}/revisions/{version}/restore`.
See [ADR-031](docs/decisions/031-record-revision-history.md).
See [ADR-034](docs/decisions/034-scheduled-publishing-approvals.md) for the
approval and scheduling model.
Rich-text fields use a validated JSON block document, edited through typed
controls in Admin Studio and represented as `RichTextDocument` in generated
SDK types. The block text is plain text; consumers should render it as text
and map the typed blocks and emphasis marks to their own components. See
[ADR-032](docs/decisions/032-rich-text-block-document.md).

Tenant administrators can email single-use member invitations, which expire
after seven days. Password recovery links expire after one hour, are stored as
hashes, and revoke existing sessions after a successful reset. Configure both
`SMTP_URL` and `MAIL_FROM`, and set `APP_PUBLIC_URL` to the public Admin Studio
URL. Recovery responses do not disclose whether an email address has an
account. See [ADR-033](docs/decisions/033-invitations-and-password-recovery.md).

### API standards

-   Version routes (`/api/v1`).
-   Define consistent response and error shapes.
-   Use stable identifiers.
-   Publish OpenAPI specifications.
-   Generate TypeScript SDK/types from the contract where possible.
-   Apply request size, pagination, rate, and query-complexity limits.
-   Document authentication and tenant resolution.
-   Treat API compatibility as a product feature.

------------------------------------------------------------------------

## 8. Admin Studio and Headless Frontends

There are two independent experiences.

### 8.1 Admin Studio

The default management interface should include, over time:

-   Dashboard
-   Content/record manager
-   Entity builder
-   Field builder
-   Relationship manager
-   Media library
-   API explorer
-   Users, roles, and permissions
-   Template and plugin management
-   Settings and audit history

Build it as a client of the same public/internal API contracts available
to other clients. Do not put business rules exclusively in React
components.

In the current Admin Studio, tenant roles are scoped to the active tenant.
Tenant admins manage that tenant's content and members; owners also manage
tenant settings. Owners can grant or move a member's access between tenants
they own, copy selected member access with its role, and preview schema changes
before distributing entities and fields to those tenants. Tenant owners can choose the shared admin brand color, and
each user can switch their own Admin Studio between light and dark mode.
Owners can also define tenant-scoped custom roles that add permissions to a
viewer, editor, or admin baseline, and set the tenant locale and IANA time zone
used by Admin Studio date and number formatting.
The media library supports tenant folders, tags, and WebP image variants while
preserving originals. Deleting an asset that a record still references is
blocked until the record reference is removed.

### 8.2 Customer frontends

Customers must be free to use: - Next.js / React - Vue / Nuxt - Astro -
Svelte - Native mobile applications - Custom server-rendered
applications - Any HTTP-capable client

Provide stable APIs, OpenAPI docs, and a TypeScript SDK. Do not require
customers to use the Admin Studio or a platform-owned website theme.

### 8.3 UI/backend alignment rule

The UI must render from backend metadata: - Field type controls the
input component. - Required and validation rules come from metadata. -
Relationship fields load permitted target records. - Read/write
permissions determine visible and editable fields. - API validation
remains authoritative even if client validation exists.

The first vertical slice must prove that metadata created through the UI
is immediately usable by the API and vice versa.

------------------------------------------------------------------------

## 9. CLI, Configuration, and Developer Experience

The CLI is a first-class interface, but it should be introduced after
core contracts stabilize.

Illustrative future commands:

``` bash
npx create-yourplatform my-project
yourplatform dev
yourplatform build
yourplatform entities:list
yourplatform generate entity Product
yourplatform generate plugin my-plugin
yourplatform generate theme my-theme
yourplatform export
yourplatform import
yourplatform schema:pull
yourplatform schema:diff
yourplatform schema:push
yourplatform template:install cms
yourplatform template:update cms
yourplatform plugin:install example-plugin
yourplatform plugin:update example-plugin
yourplatform update:check
yourplatform upgrade
```

These are proposed command names, not implemented commands.

### Configuration model

Developers should eventually be able to version-control definitions:

``` text
platform.config.ts
entities/
  product.json
  article.json
relationships/
  article-category.json
templates/
plugins/
themes/
migrations/
```

### Source-of-truth rule

-   Runtime metadata in the database is authoritative for the running
    installation.
-   Configuration files are a version-controlled representation of
    desired definitions.
-   CLI diff/sync commands compare configuration with runtime metadata.
-   Migrations describe safe, ordered changes.
-   Do not allow database metadata and config files to silently
    overwrite one another.
-   A diff/preview must exist before destructive synchronization.
-   Secrets must not be exported into ordinary config files.

------------------------------------------------------------------------

## 10. Templates and Plugins

### 10.1 Templates

A template installs a predefined application definition. The first
template is CMS.

A template package may contain: - Manifest and version - Entity
definitions - Field definitions - Relationships - Views -
Permissions/roles - Optional workflows - Migrations - Optional plugin
dependencies - Documentation and seed data

Future examples: CMS, CRM, ecommerce, projects, HRMS.

### 10.2 Template upgrade safety

A template upgrade must: 1. Check platform/template version
compatibility. 2. Read the installed template version and ownership
metadata. 3. Produce a diff and migration plan. 4. Identify conflicts
with tenant customizations. 5. Preserve tenant-created fields, entities,
records, and settings. 6. Require explicit approval for destructive or
breaking changes. 7. Apply ordered migrations. 8. Record upgrade history
and results. 9. Provide a recovery/backup strategy.

Never blindly overwrite tenant metadata during an update.

### 10.3 Plugins

Plugins extend the platform through documented interfaces. Avoid
arbitrary runtime code execution from untrusted plugin packages.

Define: - Plugin manifest and compatibility range -
Permissions/capabilities - Lifecycle hooks - Event subscriptions -
Custom routes/endpoints - Admin UI extension points - Configuration
schema - Upgrade/migration behavior - Isolation and trust model

Begin with trusted, locally installed plugins. A public marketplace is
not a V1 requirement.

------------------------------------------------------------------------

## 11. Security Requirements

Security is part of the architecture, not a cleanup sprint.

Minimum requirements: - Tenant context resolved server-side - Tenant
isolation tests for every tenant-owned resource - Authentication and
session lifecycle - Role-based access control - Entity-, record-, and
field-level authorization where needed - Password hashing using a
modern, maintained algorithm/library - Secure API key storage and
rotation - Input validation and output filtering - Rate limiting and
request size limits - CSRF protection where cookie-based authentication
requires it - Secure CORS configuration - Safe file upload validation
and storage - Audit logs for sensitive operations - Secret management
through environment/config providers - No secrets committed to Git - No
arbitrary SQL/DDL from clients - Dependency scanning and regular
updates - Backups and tested restore procedures - Secure defaults for
self-hosted installations

Do not assume hiding a field in the UI protects it. Authorization and
field filtering must happen on the server.

------------------------------------------------------------------------

## 12. Repository Structure

Proposed monorepo:

``` text
platform/
├── apps/
│   ├── admin/              # Next.js Admin Studio
│   ├── api/                # NestJS API
│   └── docs/               # Documentation site (later)
├── packages/
│   ├── core/               # Shared core contracts and orchestration
│   ├── metadata/           # Entity, field, relation definitions
│   ├── database/           # Persistence interfaces and Prisma adapter
│   ├── auth/               # Authentication primitives
│   ├── permissions/        # Authorization engine
│   ├── validation/         # Metadata-driven validation
│   ├── api-engine/         # Generic record API behavior
│   ├── events/             # Internal event contracts
│   ├── sdk/                # Generated/maintained client SDK
│   ├── cli/                # Developer CLI
│   ├── template-engine/    # Template install/upgrade contracts
│   └── ui/                 # Shared UI components, if justified
├── templates/
│   └── cms/                # First application template
├── plugins/                # First-party or local plugins
├── themes/                 # Optional customer-facing themes
├── infrastructure/
│   ├── docker/
│   └── deployment/
├── docs/
│   ├── architecture/
│   ├── decisions/
│   └── api/
├── package.json
├── pnpm-workspace.yaml
├── turbo.json
├── README.md
└── developmentPlan.md
```

This is a target structure, not a requirement to create every package on
day one. Create packages when a real boundary exists. Avoid empty
abstractions and circular dependencies.

------------------------------------------------------------------------

## 13. Development Workflow and Agent Instructions

AI coding agents (Claude Code, Codex, or others) must follow
`AGENTS.md` and treat `developmentPlan.md` as the implementation source
of truth.

Before changing code: 1. Read, in order, `AGENTS.md`, this README,
`context.md`, `project_status.md`, `roadmap.md` and
`developmentPlan.md`. 2.
Inspect the actual repository and current implementation. 3. Identify
the current phase and milestone. 4. Read relevant architecture decisions
and existing tests. 5. State the intended change and affected boundaries
before broad refactoring.

While implementing: - Work in small, reviewable steps. - Do not silently
change architecture decisions. - Do not implement future-phase features
early. - Do not invent requirements to fill gaps. - Keep TypeScript
strict; avoid `any` unless justified. - Validate inputs at trust
boundaries. - Keep controllers thin; business logic belongs in
application/domain services. - Keep database access behind appropriate
modules/interfaces. - Do not duplicate validation rules across UI and
backend as separate authorities. - Add tests for every behavior
change. - Add tenant-isolation tests whenever a tenant-owned path
changes. - Update OpenAPI and docs when API contracts change. - Add
migrations for persistent schema changes. - Never run destructive
database commands against a real environment without explicit
approval. - Never commit secrets, local data, or generated
credentials. - Do not claim a feature is complete unless tests and
acceptance criteria pass.

At the end of each task, report: - What changed - Files/modules
changed - Decisions made - Tests run and results - Known limitations -
Any plan/documentation updates needed

If a requirement conflicts with this architecture, stop and explain the
conflict before implementing a different design.

------------------------------------------------------------------------

## 14. Definition of Done

A feature is not done merely because a screen renders.

A feature is done when: - The behavior is implemented at the correct
architectural layer. - Authorization and tenant scope are enforced
server-side. - Input and output contracts are validated. - Tests cover
success, failure, and relevant tenant boundaries. - API documentation is
updated. - UI behavior matches backend metadata/contracts. - Database
migrations are included when needed. - Logs/errors are useful without
leaking secrets. - The implementation is documented. - Existing tests
continue to pass.

------------------------------------------------------------------------

## 15. First End-to-End Product Slice

The first meaningful proof of the platform should be:

1.  Start the application locally.
2.  Create or initialize Tenant A and Tenant B.
3.  Sign in as an authorized user for Tenant A.
4.  Create an entity named `Product`.
5.  Add fields such as `name` (text), `price` (decimal), and `isActive`
    (boolean).
6.  Save the entity metadata.
7.  Create a Product record through Admin Studio.
8.  Read, update, list, and delete it through the REST API.
9.  Confirm validation rejects invalid data.
10. Confirm Tenant B cannot read or mutate Tenant A's entity or records.
11. Confirm the API response and Admin Studio agree on the field
    definitions.

This vertical slice is more important than a large collection of
unfinished screens.

------------------------------------------------------------------------

## 16. Documentation Map

-   `README.md`: product definition, principles, architecture summary,
    setup direction, and agent guidance.
-   `AGENTS.md`: operating rules for AI agents (read order, approval
    flow, commits).
-   `CONTRIBUTING.md`: branches, commit conventions, workflow.
-   `context.md`: current system architecture and module map.
-   `roadmap.md`: planned work items (R-IDs) by phase.
-   `project_status.md`: what is actually implemented.
-   `developmentPlan.md`: detailed decisions, phases, acceptance
    criteria, risks, and execution rules.
-   `docs/decisions/`: Architecture Decision Records (ADRs).
-   `docs/operations/`: installation, upgrades, backup/restore,
    monitoring and the security checklist.
-   `docs/architecture/`, `docs/api/`: added when needed.

Keep these documents updated when a decision changes. A stale
architecture document is worse than no architecture document because it
confidently misleads the next developer.

------------------------------------------------------------------------

## 17. Prerequisites

-   Node.js 24 or later and pnpm 10 (`npm i -g pnpm@10`)
-   PostgreSQL 17.x (Docker Compose, a native install, or
    `scripts/local-postgres.ps1` on Windows without admin rights)
-   Git
-   Docker Desktop (optional; for containerized Postgres and production
    images)

### Local setup

``` bash
pnpm install

# 1. Start PostgreSQL (pick one)
docker compose up -d                                   # Docker
powershell -File scripts/local-postgres.ps1 install    # Windows, no admin (once)
powershell -File scripts/local-postgres.ps1 start

# 2. Create the application role and databases (skip with Docker: the
#    init script already did it). Uses ADMIN_DATABASE_URL, default
#    postgresql://postgres:postgres@localhost:5432/postgres
pnpm db:setup-local

# 3. Configure environment
cp apps/api/.env.example apps/api/.env
cp apps/admin/.env.example apps/admin/.env.local

# 4. Apply migrations
pnpm db:deploy

# 5. Run API (http://localhost:4000) and Admin Studio (http://localhost:3000)
pnpm dev
```

### Guided source installation

The source installer creates one protected root `.env`, checks a
PostgreSQL application-role connection, and asks before applying migrations.
The database and non-superuser application role must already exist.

```bash
pnpm install
pnpm build
node packages/cli/dist/index.js install --mode source
node packages/cli/dist/index.js start
```

In a second terminal, run `node packages/cli/dist/index.js setup` to create the
first tenant and administrator. The password and database URL are entered
without echo. `start` runs the API and Admin Studio; the Admin Studio receives
only its API URL, not database credentials or the setup token.

### Guided Docker Compose installation

From a repository checkout with Docker Engine and Compose v2 available:

```bash
pnpm install
pnpm build
node packages/cli/dist/index.js install --mode docker
```

The installer asks for a public DNS name, generates database passwords and a
one-time setup token, writes `.env.production` with restrictive permissions,
then asks before starting services and applying migrations. The DNS name must
point to the server, and ports 80 and 443 must be reachable for HTTPS. The
installer waits for readiness and creates the first administrator.

After the installer package is published, create a local, editable CMS project
with Node.js 24 or later and Docker Engine with Compose v2:

```bash
npx create-bytecontent@latest my-cms --mode local
```

The installer creates a source project folder, builds its API and Admin Studio
Docker images from that source, applies migrations, and opens the Admin Studio
at `http://localhost:3000`. PostgreSQL and the CMS services run in Docker; no
domain or repository clone is needed. The folder contains the editable
`apps/`, `packages/`, `templates/`, and `plugins/` source. After editing code,
run `docker compose --env-file .env -f docker-compose.source.yml up --build -d`
from that folder to rebuild. On installation, choose `single` tenant mode
(default) for one organization or `multi` for multiple isolated organizations.
If the administrator password does not meet the rules, the installer asks for
it again. The generated project README covers first start, later start/stop,
logs, and rebuilding. In multi-tenant mode, use **Tenants** in the Admin Studio
to create additional organizations; your platform administrator account owns
each one. Database and media data stay in named volumes.

For a native editable project, use:

```bash
npx create-bytecontent@latest my-cms --mode native
```

The installer prompts for tenancy, local API and Studio ports, and PostgreSQL
connection settings, then installs dependencies, builds the project, applies
approved migrations, starts both services, and creates the administrator.
Use a dedicated PostgreSQL 17 database and application role. See
[Native installation](docs/operations/installation.md#2-native-install)
for database setup. Run `pnpm dev` inside the generated project afterward.

Without a mode flag, the installer prompts for native, local Docker, or
server Docker mode.

For a server deployment with a public domain and ports 80/443 open, use
`npx create-bytecontent@latest my-cms --mode server`; this mode runs the
published prebuilt images. Install the **Headless CMS** template from
**Templates & plugins** after signing in.

### Common commands

  Command                Purpose
  ---------------------- ------------------------------------------------
  `pnpm dev`             Run API and Admin Studio in watch mode
  `pnpm build`           Build all packages and apps
  `pnpm lint`            ESLint across the workspace
  `pnpm typecheck`       TypeScript checks
  `pnpm test`            Unit and integration tests (needs PostgreSQL)
  `pnpm format`          Format with Prettier
  `pnpm db:deploy`       Apply database migrations
  `pnpm db:migrate`      Create a new migration from schema changes (dev)

After building the workspace, inspect the release support policy and local
installation with:

```bash
node packages/cli/dist/index.js version
node packages/cli/dist/index.js doctor
node packages/cli/dist/index.js update:guide
node packages/cli/dist/index.js marketplace:search
node packages/cli/dist/index.js marketplace:show cms-publishing
node packages/cli/dist/index.js marketplace:install cms-publishing
node packages/cli/dist/index.js marketplace:update cms-publishing
node packages/cli/dist/index.js plugins:list
node packages/cli/dist/index.js plugins:verify
```

The version command reports the CLI/platform versions and published release
compatibility evidence. `doctor` checks the Node.js support range, detects a
source or Compose installation, checks its environment file and API readiness,
and verifies Docker daemon access for Compose deployments. `update:guide`
shows supported Node.js and CLI update commands. On a Docker installation,
`bytecontent update --version X.Y.Z` checks the release compatibility report,
backs up the database and media volume, asks before applying migrations, pins
the image version, and checks readiness. Native source updates remain an
operator workflow documented in `docs/operations/releases.md`.

`marketplace:search` and `marketplace:show` browse the latest release catalog,
falling back to the bundled catalog when offline. Listings include capabilities
and publisher information; compatibility is claimed only for a release with a
matching report and SHA-256 artifact digest. A listing without a release is
informational and cannot be installed. `marketplace:install <id> [version]`
and `marketplace:update <id> [version]` download a listed artifact, verify its
digest and matching compatibility report, require an explicit trust prompt,
pin the files, and restart Docker deployments. In a native or Docker installation,
`plugin:install <directory>` and `plugin:update <directory>` can install locally reviewed code
after explicit confirmation. The CLI records version and digest pins in
`.bytecontent/plugins.lock.json`; `plugins:verify` checks files against those
pins, and the API checks the same pins before loading plugin code. Docker
installations persist plugin files and pins and restart the API automatically;
native installs require an API restart. Plugins execute with API process
privileges, so install only reviewed, trusted code.

The API exposes `GET /api/v1/health` (liveness) and
`GET /api/v1/health/ready` (readiness, checks the database).

The application database role is deliberately **not** a superuser:
PostgreSQL row-level security policies only protect tenant data for
non-superuser roles.

### API documentation

-   `GET /api/v1/openapi.json`: OpenAPI 3.1 document for the whole API.
-   `GET /api/v1/openapi/tenant.json`: the same plus typed schemas and
    paths for the signed-in tenant's entities.
-   `GET /api/v1/docs`: interactive documentation.

### SDK and CLI

Install the SDK in the website or service consuming ByteContent.

```bash
npm install @byterings-dev/sdk@0.1.8
```

Use the public client to render published records without an API key. For
example, a Next.js App Router server component can list published articles.
Use your tenant slug and the public field keys defined in Studio.

```tsx
import { createPublicClient } from '@byterings-dev/sdk';

const cms = createPublicClient({
  baseUrl: 'https://cms.example.com',
  tenantSlug: 'acme',
});

export default async function ArticlesPage() {
  const { data: articles } = await cms.records<{ title: string }>('article').list();
  return (
    <ul>
      {articles.map(({ id, data }) => <li key={id}>{data.title}</li>)}
    </ul>
  );
}
```

Use the authenticated client for server-side access requiring an API key.

``` ts
import { createClient } from '@byterings-dev/sdk';

const client = createClient({ baseUrl: 'http://localhost:4000', apiKey: process.env.API_KEY });
const products = await client.records<Product>('product').list({
  filter: { price: { gte: 10 } },
  sort: ['-price'],
  expand: ['category'],
});
```

``` bash
export BYTECONTENT_URL=http://localhost:4000
export BYTECONTENT_API_KEY=bcms_...            # key with metadata scopes

bytecontent entities:list
bytecontent export                  # writes ./entities/<key>.json
bytecontent schema:diff             # read-only plan
bytecontent schema:push             # plan, confirm, apply atomically
bytecontent schema:push --prune --allow-destructive   # also delete undeclared items
bytecontent types --out src/platform-types.ts
```

Run the CLI from the workspace with `node packages/cli/dist/index.js`
after `pnpm build`.

------------------------------------------------------------------------

## 18. License

Licensed under the MIT License, copyright ByteRings. See `LICENSE` and
`docs/decisions/028-licensing-mit.md`. The names "ByteContent" and
"ByteRings" and their logos are trademarks of ByteRings and are not
covered by the license.
