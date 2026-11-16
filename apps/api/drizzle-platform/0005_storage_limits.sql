ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "storage_limit_gb" integer;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "storage_used_bytes" bigint DEFAULT 0 NOT NULL;
