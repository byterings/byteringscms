# ADR-031: Record revision history

- **Status:** Accepted
- **Date:** 2026-12-04

## Context

The record engine already used an optimistic concurrency version, but it did
not retain prior content. Editors could not inspect changes or recover an older
working copy after an accidental edit.

## Decision

Store a tenant-owned JSON snapshot for each record version, including create,
edit, publish, unpublish, trash, restore, and revision-restore actions. Existing
records receive one baseline snapshot at migration time. The table uses the
same tenant RLS boundary as records and is deleted with its record.

Revision reads use the caller's current field read permissions. Restoring a
revision validates only changed fields against current metadata and write
permissions, checks relations and uniqueness, runs the normal update plugin
hooks, and creates a new version instead of rewriting history. Restore is
audited. The public snapshot remains stable until the restored working content
is explicitly republished.

The API provides paginated history and revision restore routes. The Admin Studio
shows the latest 20 versions and allows authorized users to restore a selected
one.

## Consequences

- Existing record content remains intact during migration; each old record
  starts with a baseline rather than synthetic historical edits.
- Record history grows with each version; configurable retention is deferred.
- A revision can conflict with fields or relations changed since it was saved;
  restore then fails validation without changing the live record.
- Restoring content never silently overwrites the public snapshot.
