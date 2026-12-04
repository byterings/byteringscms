# ADR-030: Record publication snapshots

- **Status:** Accepted
- **Date:** 2026-12-04

## Context

The public API previously serialized the current working JSON for any record
whose configured status field matched the entity's published value. Editing a
published article therefore changed the public response immediately. That
prevented editors from safely preparing changes to live content.

## Decision

Records store working data separately from a nullable published snapshot and
publication timestamp/version. Authenticated editors work with the current
data; anonymous reads use only the snapshot and report its publication time and
version. Publish copies the working data into the snapshot, and unpublish clears
the snapshot without deleting working data.

For entities with a configured publish field, moving a record from another
status into the configured published value keeps the existing workflow and
publishes the current data. Edits to an already published record keep the
previous snapshot until an explicit publish action. Moving away from the
published status clears it. Entities without a publish field retain their
existing immediately-live behavior when edited, while explicit publish and
unpublish actions can control their public snapshots.

An additive migration backfills currently public, live records. Status-managed
records are copied only when their stored status matches the configured
published value; drafts and soft-deleted records are not exposed by the
backfill. Public field filtering, relations, filters, search, sorting, and media
reference checks all use the snapshot.

## Consequences

- Published content remains stable while editors prepare changes.
- Unpublishing preserves working content and record identity.
- Existing public content stays visible during upgrade.
- APIs and SDK record types expose the last publication timestamp.
- Public responses do not disclose newer draft edit versions or timestamps.
- Future revision history should capture working and published transitions
  without changing this snapshot boundary.
