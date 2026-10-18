CREATE TYPE "public"."item_type" AS ENUM('IN_HOUSE', 'JOB_WORK');--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "item_type" "item_type" DEFAULT 'IN_HOUSE' NOT NULL;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "handling_charge" numeric(12, 4);--> statement-breakpoint
ALTER TABLE "quotation_items" ADD COLUMN "handling_cost" numeric(12, 4) DEFAULT '0' NOT NULL;