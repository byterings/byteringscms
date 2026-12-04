-- AlterTable
ALTER TABLE "media" ADD COLUMN     "folder_id" UUID,
ADD COLUMN     "tags" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "media_folders" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "media_folders_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "media_folders_name_check" CHECK (length(trim("name")) > 0)
);

-- CreateTable
CREATE TABLE "media_variants" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "media_id" UUID NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "size" INTEGER NOT NULL,
    "mime_type" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_variants_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "media_variants_width_check" CHECK ("width" > 0),
    CONSTRAINT "media_variants_height_check" CHECK ("height" > 0),
    CONSTRAINT "media_variants_size_check" CHECK ("size" > 0)
);

-- CreateIndex
CREATE UNIQUE INDEX "media_folders_tenant_id_name_key" ON "media_folders"("tenant_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "media_folders_id_tenant_id_key" ON "media_folders"("id", "tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "media_variants_storage_key_key" ON "media_variants"("storage_key");

-- CreateIndex
CREATE INDEX "media_variants_tenant_id_media_id_idx" ON "media_variants"("tenant_id", "media_id");

-- CreateIndex
CREATE UNIQUE INDEX "media_variants_media_id_width_key" ON "media_variants"("media_id", "width");

-- AddForeignKey
ALTER TABLE "media" ADD CONSTRAINT "media_folder_id_tenant_id_fkey" FOREIGN KEY ("folder_id", "tenant_id") REFERENCES "media_folders"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_folders" ADD CONSTRAINT "media_folders_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_variants" ADD CONSTRAINT "media_variants_media_id_tenant_id_fkey" FOREIGN KEY ("media_id", "tenant_id") REFERENCES "media"("id", "tenant_id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "media_folders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "media_folders" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "media_folders"
  USING (app_rls_allows("tenant_id")) WITH CHECK (app_rls_allows("tenant_id"));

ALTER TABLE "media_variants" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "media_variants" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "media_variants"
  USING (app_rls_allows("tenant_id")) WITH CHECK (app_rls_allows("tenant_id"));

