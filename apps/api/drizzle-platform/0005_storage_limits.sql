ALTER TABLE "tenants"
  ADD COLUMN IF NOT EXISTS "storage_limit_gb" integer,
  ADD COLUMN IF NOT EXISTS "storage_used_bytes" bigint NOT NULL DEFAULT 0;
