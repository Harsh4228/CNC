ALTER TABLE "routing_operations" ADD COLUMN "first_off_qty" integer;--> statement-breakpoint
ALTER TABLE "setting_approvals" ADD COLUMN "task_id" uuid;--> statement-breakpoint
ALTER TABLE "setting_approvals" ADD COLUMN "trial_piece_ids" jsonb;--> statement-breakpoint
ALTER TABLE "lot_tasks" ADD COLUMN "trial_qty" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "lot_tasks" ADD COLUMN "setting_approval_id" uuid;--> statement-breakpoint
CREATE INDEX "setting_approvals_task_idx" ON "setting_approvals" USING btree ("task_id");