ALTER TABLE "records"
  ADD COLUMN "published_data" JSONB,
  ADD COLUMN "published_at" TIMESTAMPTZ(3),
  ADD COLUMN "published_version" INTEGER;

-- Preserve the exact public output that existing installations exposed before
-- snapshots existed. Drafts and deleted records remain unpublished.
UPDATE "records" AS r
SET "published_data" = r."data",
    "published_at" = r."updated_at",
    "published_version" = r."version"
FROM "entities" AS e
WHERE e."id" = r."entity_id"
  AND e."tenant_id" = r."tenant_id"
  AND e."public_read" = TRUE
  AND r."deleted_at" IS NULL
  AND (
    e."publish_field" IS NULL
    OR (r."data" ->> e."publish_field") = e."publish_value"
  );
