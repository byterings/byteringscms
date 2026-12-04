# ADR-034: Scheduled publishing and review approvals

## Status

Accepted.

## Context

The platform keeps working record data separate from its public snapshot. A
publisher needs durable scheduled releases and a review trail that survives
restarts, tenant isolation, and content edits without exposing unapproved
changes.

## Decisions

- Entities can opt into required review. Existing entities default to no review,
  preserving prior behavior.
- Reviews are attached to a specific record version. Edits create a new version
  and therefore require a new approval. The submitter cannot approve or reject
  their own version.
- Built-in admins and owners have the `records:approve` permission. A reviewer
  who approved a version cannot publish that same version; another authorized
  publisher must perform the publish or create its schedule.
- An approved version may be scheduled for a future UTC instant. One pending
  schedule exists per record and is tenant scoped. Edits, deletion, or missing
  approval invalidate the schedule.
- A frequent one-shot CLI job processes due schedules in bounded batches. It
  uses per-schedule PostgreSQL advisory locks so overlapping workers do not
  publish the same schedule twice. Successful publication creates a revision
  and an audit event in the same tenant transaction.
- Status-field automatic publication remains compatible for entities without
  required review. Review-enabled entities only change their public snapshot
  through an approved explicit or scheduled publish.

## Consequences

- Deployments that need scheduled publishing must configure a frequent job,
  normally once per minute, to run `cli:publish-due`.
- No new queue service or long-running scheduler is required.
- Approval policy currently uses the built-in admin/owner roles. Custom reviewer
  roles are a separate authorization enhancement.
