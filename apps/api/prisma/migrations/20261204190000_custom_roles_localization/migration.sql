ALTER TABLE "tenants"
  ADD COLUMN "locale" TEXT NOT NULL DEFAULT 'en',
  ADD COLUMN "time_zone" TEXT NOT NULL DEFAULT 'UTC';

CREATE TABLE "custom_roles" (
  "id" UUID NOT NULL,
  "tenant_id" UUID NOT NULL,
  "key" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "base_role" "MembershipRole" NOT NULL,
  "permissions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "custom_roles_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "custom_roles_base_role_check" CHECK ("base_role" IN ('viewer', 'editor', 'admin')),
  CONSTRAINT "custom_roles_permissions_check" CHECK (
    "permissions" <@ ARRAY[
      'tenant:manage', 'members:manage', 'apikeys:manage', 'templates:manage',
      'audit:read', 'metadata:read', 'metadata:write', 'records:read',
      'records:write', 'records:approve', 'media:read', 'media:write', 'roles:manage'
    ]::TEXT[]
    AND NOT ("permissions" && ARRAY['tenant:manage', 'roles:manage']::TEXT[])
  ),
  CONSTRAINT "custom_roles_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "custom_roles_tenant_id_key_key" UNIQUE ("tenant_id", "key"),
  CONSTRAINT "custom_roles_id_tenant_id_key" UNIQUE ("id", "tenant_id")
);

ALTER TABLE "memberships" ADD COLUMN "custom_role_id" UUID;
ALTER TABLE "memberships"
  ADD CONSTRAINT "memberships_custom_role_id_tenant_id_fkey"
  FOREIGN KEY ("custom_role_id", "tenant_id") REFERENCES "custom_roles"("id", "tenant_id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "memberships_tenant_id_custom_role_id_idx"
  ON "memberships"("tenant_id", "custom_role_id");

ALTER TABLE "custom_roles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "custom_roles" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "custom_roles"
  USING (app_rls_allows("tenant_id")) WITH CHECK (app_rls_allows("tenant_id"));
