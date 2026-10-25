ALTER TABLE "routing_operations" ADD COLUMN "setting_approval_required" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "routing_operations" ADD COLUMN "first_off_qty" integer;--> statement-breakpoint
ALTER TABLE "setting_approvals" ADD COLUMN "task_id" uuid;--> statement-breakpoint
ALTER TABLE "setting_approvals" ADD COLUMN "trial_piece_ids" jsonb;--> statement-breakpoint
ALTER TABLE "lot_tasks" ADD COLUMN "trial_qty" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "lot_tasks" ADD COLUMN "setting_approval_id" uuid;--> statement-breakpoint
CREATE INDEX "setting_approvals_task_idx" ON "setting_approvals" USING btree ("task_id");
--> statement-breakpoint
-- Data: steps that have no machine setup, and outsourced steps, do not need setting approval (the same rule the first-off
-- gate has always used). Every other existing step keeps the default (required). Existing tasks are not changed
-- (trial_qty stays 0), so running work behaves exactly as before.
UPDATE "routing_operations" ro SET "setting_approval_required" = false
WHERE ro."is_external" = true
   OR ro."operation_id" IN (SELECT o."id" FROM "operations" o WHERE o."operation_type" IN ('INSPECTION', 'QUALITY_CHECK', 'DEBURRING', 'ASSEMBLY', 'EXTERNAL'));
