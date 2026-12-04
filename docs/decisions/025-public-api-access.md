# ADR-025: Public API access

- **Status:** Accepted
- **Date:** 2026-11-13

## Context

Open decision §20.12.

## Decision

Anonymous reads are allowed only for entities with `publicRead=true`. Only records with a published snapshot are returned, and only fields marked `isPublic` are serialized. Responses are rate limited and sent with short `Cache-Control`. Snapshot lifecycle and upgrade compatibility are defined in [ADR-030](030-record-publication-snapshots.md).

## Consequences

- Public access is opt-in per entity and per field.
