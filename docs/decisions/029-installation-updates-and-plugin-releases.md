# ADR-029: Installation, updates, and plugin release compatibility

- Status: Accepted
- Date: 2026-12-01

## Context

ByteContent has a schema-management CLI, a native source installation, a
Docker Compose deployment, and trusted server-side plugins. Users need a
coherent way to install and maintain these pieces, while knowing which
platform, Node.js, database, and plugin versions have actually been tested
together. An installer alone does not solve upgrades, recovery, or plugin
compatibility.

## Decisions

1. Keep the CLI package manager, the ByteContent server runtime, the Node.js
   runtime, and plugins as separately versioned components. The CLI reports
   and checks Node.js; it does not silently replace a system-managed Node.js
   installation.
2. Support two documented installation modes: native/source for operators
   who manage their runtime and PostgreSQL, and Docker Compose for operators
   who want ByteContent services packaged as images. Commands must detect the
   installation mode and use the matching update procedure.
3. Updates are explicit and versioned. Before an update, check compatibility,
   verify a usable backup or require an explicit override, apply migrations
   in the documented order, and verify readiness afterward. Never silently
   update across a known incompatible release.
4. Publish machine-readable release metadata that states supported Node.js,
   PostgreSQL, deployment, API, and CLI ranges. CI records compatibility test
   results for each release; user-facing status distinguishes tested,
   compatible-but-untested, and incompatible combinations.
5. Plugins remain trusted executable code. A registry may publish discovery,
   release, integrity, permission, and compatibility metadata, but registry
   presence is not a security guarantee. Installation and updates require an
   explicit operator action, integrity verification, capability review,
   backup/recovery planning, and a server restart where required.
6. Start with a versioned registry document and release artifacts that can be
   hosted as static files. Do not make the platform depend on a marketplace
   service being available to start, update, or run an already-installed
   instance.
7. Keep schema-management commands (`export`, `schema:diff`, `schema:push`,
   and `types`) separate from installation and lifecycle commands.

## Consequences

- The current Docker build-from-checkout flow can remain for developers; the
  supported operator flow will use versioned images and pinned Compose
  configuration once image publishing is in place.
- Native updates can check code and database compatibility, but changing
  Node.js remains an operator or system package manager action.
- Marketplace publication, review policy, signing-key ownership, and hosted
  service operations need additional decisions before arbitrary community
  plugins can be presented as safe.
- Compatibility claims must link to automated release evidence and must not
  be inferred solely from semver ranges.

## Rollout

Implement in milestones: version/support policy and release metadata; native
and Docker setup/diagnosis; safe platform updates; trusted plugin package and
update workflow; then registry discovery and release compatibility display.
Each milestone has independent acceptance criteria in `roadmap.md`.
