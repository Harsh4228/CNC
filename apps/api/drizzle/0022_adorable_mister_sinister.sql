-- Written to be safe to run twice: the shared database applied it before it was renumbered/restamped behind
-- 0021_shop_costs, and a database that already has the objects must not fail on them.
DO $$ BEGIN
	CREATE TYPE "public"."item_type" AS ENUM('IN_HOUSE', 'JOB_WORK');
EXCEPTION
	WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN IF NOT EXISTS "item_type" "item_type" DEFAULT 'IN_HOUSE' NOT NULL;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN IF NOT EXISTS "handling_charge" numeric(12, 4);--> statement-breakpoint
ALTER TABLE "quotation_items" ADD COLUMN IF NOT EXISTS "handling_cost" numeric(12, 4) DEFAULT '0' NOT NULL;
