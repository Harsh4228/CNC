-- Setting approvals: the login that approved / rejected, so the approver's name can be shown even when the
-- login has no employee record (e.g. the Admin). Nullable, set null. Idempotent.
ALTER TABLE "setting_approvals" ADD COLUMN IF NOT EXISTS "inspector_user_id" uuid;--> statement-breakpoint
ALTER TABLE "setting_approvals" ADD COLUMN IF NOT EXISTS "quality_user_id" uuid;--> statement-breakpoint
ALTER TABLE "setting_approvals" ADD COLUMN IF NOT EXISTS "rejected_by_user_id" uuid;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "setting_approvals" ADD CONSTRAINT "setting_approvals_inspector_user_id_users_id_fk" FOREIGN KEY ("inspector_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "setting_approvals" ADD CONSTRAINT "setting_approvals_quality_user_id_users_id_fk" FOREIGN KEY ("quality_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "setting_approvals" ADD CONSTRAINT "setting_approvals_rejected_by_user_id_users_id_fk" FOREIGN KEY ("rejected_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
