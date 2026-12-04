-- Per-entity review requirements and durable, tenant-scoped review/schedule state.
ALTER TABLE "entities"
  ADD COLUMN "approval_required" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "record_reviews" (
  "id" UUID NOT NULL,
  "tenant_id" UUID NOT NULL,
  "record_id" UUID NOT NULL,
  "version" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "requested_by" TEXT NOT NULL,
  "decided_by" TEXT,
  "note" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "decided_at" TIMESTAMPTZ(3),
  CONSTRAINT "record_reviews_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "record_reviews_status_check" CHECK ("status" IN ('pending', 'approved', 'rejected')),
  CONSTRAINT "record_reviews_record_id_version_key" UNIQUE ("record_id", "version"),
  CONSTRAINT "record_reviews_record_id_tenant_id_fkey"
    FOREIGN KEY ("record_id", "tenant_id") REFERENCES "records"("id", "tenant_id")
    ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "record_reviews_tenant_id_status_created_at_idx"
  ON "record_reviews"("tenant_id", "status", "created_at");
ALTER TABLE "record_reviews" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "record_reviews" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "record_reviews"
  USING (app_rls_allows("tenant_id")) WITH CHECK (app_rls_allows("tenant_id"));

CREATE TABLE "scheduled_publishes" (
  "id" UUID NOT NULL,
  "tenant_id" UUID NOT NULL,
  "record_id" UUID NOT NULL,
  "version" INTEGER NOT NULL,
  "publish_at" TIMESTAMPTZ(3) NOT NULL,
  "created_by" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "scheduled_publishes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "scheduled_publishes_record_id_key" UNIQUE ("record_id"),
  CONSTRAINT "scheduled_publishes_record_id_tenant_id_key" UNIQUE ("record_id", "tenant_id"),
  CONSTRAINT "scheduled_publishes_record_id_tenant_id_fkey"
    FOREIGN KEY ("record_id", "tenant_id") REFERENCES "records"("id", "tenant_id")
    ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "scheduled_publishes_publish_at_idx" ON "scheduled_publishes"("publish_at");
ALTER TABLE "scheduled_publishes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "scheduled_publishes" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "scheduled_publishes"
  USING (app_rls_allows("tenant_id")) WITH CHECK (app_rls_allows("tenant_id"));
