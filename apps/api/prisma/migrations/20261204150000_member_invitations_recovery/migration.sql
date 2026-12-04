-- Tenant invitations are isolated by RLS. Password reset tokens are
-- installation-wide and are accessed only through the audited system path.
CREATE TABLE "membership_invitations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "role" "MembershipRole" NOT NULL,
    "token_hash" TEXT NOT NULL,
    "invited_by_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "accepted_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "membership_invitations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "membership_invitations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "membership_invitations_role_check" CHECK ("role" IN ('admin', 'editor', 'viewer'))
);
CREATE UNIQUE INDEX "membership_invitations_tenant_id_email_key" ON "membership_invitations"("tenant_id", "email");
CREATE UNIQUE INDEX "membership_invitations_token_hash_key" ON "membership_invitations"("token_hash");
CREATE INDEX "membership_invitations_tenant_id_expires_at_idx" ON "membership_invitations"("tenant_id", "expires_at");
ALTER TABLE "membership_invitations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "membership_invitations" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "membership_invitations"
  USING (app_rls_allows("tenant_id"))
  WITH CHECK (app_rls_allows("tenant_id"));

CREATE TABLE "password_reset_tokens" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "consumed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "password_reset_tokens_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "password_reset_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "password_reset_tokens_token_hash_key" ON "password_reset_tokens"("token_hash");
CREATE INDEX "password_reset_tokens_user_id_expires_at_idx" ON "password_reset_tokens"("user_id", "expires_at");
