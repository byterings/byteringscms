CREATE TABLE "record_revisions" (
  "id" UUID NOT NULL,
  "tenant_id" UUID NOT NULL,
  "record_id" UUID NOT NULL,
  "version" INTEGER NOT NULL,
  "data" JSONB NOT NULL,
  "action" TEXT NOT NULL DEFAULT 'updated',
  "created_by_id" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "record_revisions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "record_revisions_record_id_version_key" UNIQUE ("record_id", "version"),
  CONSTRAINT "record_revisions_record_id_tenant_id_fkey"
    FOREIGN KEY ("record_id", "tenant_id") REFERENCES "records"("id", "tenant_id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "record_revisions_tenant_id_record_id_created_at_idx"
  ON "record_revisions"("tenant_id", "record_id", "created_at");

-- Existing installations begin with a baseline snapshot of each current record.
INSERT INTO "record_revisions" (
  "id", "tenant_id", "record_id", "version", "data", "action", "created_by_id", "created_at"
)
SELECT gen_random_uuid(), "tenant_id", "id", "version", "data", 'baseline', "updated_by", "updated_at"
FROM "records";

ALTER TABLE "record_revisions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "record_revisions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "record_revisions"
  USING (app_rls_allows(tenant_id)) WITH CHECK (app_rls_allows(tenant_id));
