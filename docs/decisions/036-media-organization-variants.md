# ADR-036: Media organization and responsive variants

## Status

Accepted.

## Context

Content teams need searchable organization for growing media libraries and
images that fit common display sizes without replacing the uploaded original.
Media cleanup must account for record references and object-storage derivatives.

## Decisions

- Media assets may be assigned to one tenant-scoped folder and tagged with up
  to twenty normalized labels. Folders cannot be deleted while active media
  remains inside; trashed media is moved to the unfiled state when its folder
  is removed.
- Non-GIF images generate WebP variants at 320, 640, and 1280 pixels when the
  original is wider than each target. The original is preserved. GIF uploads
  are not transformed to avoid silently dropping animation.
- Derivative bytes count against tenant media quotas. Variant metadata and
  object keys are tenant scoped and deleted during permanent media cleanup.
- Media deletion is a soft delete and is rejected while any record, including
  drafts and trash, references the asset in its working or published data.
  Operators must remove record references first. Purge removes the original
  and all variants after the trash-retention period.
- Public media access remains subject to published public-record references;
  private variant routes require the same tenant media-read permission as the
  original asset.

## Consequences

- `sharp` is a production dependency for server-side image processing.
- Small images may have no generated variants; existing content and media
  identifiers remain unchanged after the additive migration.
- Folder and tag filtering is available in both the API and Admin Studio.
