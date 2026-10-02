-- Setting Approval Report (F-QA-11) prefilled from a routing step: link the report to the item and the step.
-- Both nullable / set null, so deleting an item or a routing step never fails on old reports. Idempotent.
ALTER TABLE "setting_approvals" ADD COLUMN IF NOT EXISTS "item_id" uuid;--> statement-breakpoint
ALTER TABLE "setting_approvals" ADD COLUMN IF NOT EXISTS "routing_operation_id" uuid;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "setting_approvals" ADD CONSTRAINT "setting_approvals_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "setting_approvals" ADD CONSTRAINT "setting_approvals_routing_operation_id_routing_operations_id_fk" FOREIGN KEY ("routing_operation_id") REFERENCES "public"."routing_operations"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
