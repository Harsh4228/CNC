ALTER TABLE "routing_operations" ADD COLUMN "setting_approval_required" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "routing_operations" ADD COLUMN "first_off_qty" integer;--> statement-breakpoint
ALTER TABLE "setting_approvals" ADD COLUMN "task_id" uuid;--> statement-breakpoint
ALTER TABLE "setting_approvals" ADD COLUMN "trial_piece_ids" jsonb;--> statement-breakpoint
ALTER TABLE "lot_tasks" ADD COLUMN "trial_qty" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "lot_tasks" ADD COLUMN "setting_approval_id" uuid;--> statement-breakpoint
CREATE INDEX "setting_approvals_task_idx" ON "setting_approvals" USING btree ("task_id");
--> statement-breakpoint
-- Existing routing steps without machine setup do not need setting approval.
UPDATE "routing_operations" ro SET "setting_approval_required" = false
WHERE ro."is_external" = true
   OR ro."operation_id" IN (SELECT o."id" FROM "operations" o WHERE o."operation_type" IN ('INSPECTION', 'QUALITY_CHECK', 'DEBURRING', 'ASSEMBLY', 'EXTERNAL'));