-- Idempotent: every step can re-run (IF NOT EXISTS)
ALTER TYPE "quotation_status" ADD VALUE IF NOT EXISTS 'SUPERSEDED';--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "machine_type_rates" (
	"machine_type" "machine_type" PRIMARY KEY NOT NULL,
	"hourly_rate" numeric(10, 2) NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "machines" ADD COLUMN IF NOT EXISTS "utilization_percent" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "routing_operations" ADD COLUMN IF NOT EXISTS "external_rate" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "routing_operations" ADD COLUMN IF NOT EXISTS "external_rate_unit" varchar(10);--> statement-breakpoint
ALTER TABLE "quotation_items" ADD COLUMN IF NOT EXISTS "outsourcing_cost" numeric(12, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "quotation_items" ADD COLUMN IF NOT EXISTS "other_cost" numeric(12, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "quotation_items" ADD COLUMN IF NOT EXISTS "scrap_pct" numeric(5, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "quotation_items" ADD COLUMN IF NOT EXISTS "nre_cost" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "quotation_items" ADD COLUMN IF NOT EXISTS "lot_size" integer;--> statement-breakpoint
ALTER TABLE "quotation_items" ADD COLUMN IF NOT EXISTS "routing_id" uuid;--> statement-breakpoint
ALTER TABLE "quotation_items" ADD COLUMN IF NOT EXISTS "routing_revision" integer;--> statement-breakpoint
ALTER TABLE "quotation_items" ADD COLUMN IF NOT EXISTS "drawing_revision_id" uuid;--> statement-breakpoint
ALTER TABLE "quotation_items" ADD COLUMN IF NOT EXISTS "drawing_no" varchar(100);--> statement-breakpoint
ALTER TABLE "quotation_items" ADD COLUMN IF NOT EXISTS "drawing_revision" varchar(20);--> statement-breakpoint
ALTER TABLE "quotation_items" ADD COLUMN IF NOT EXISTS "is_estimate" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "quotation_items" ADD COLUMN IF NOT EXISTS "cost_breakdown" jsonb;--> statement-breakpoint
ALTER TABLE "quotation_items" ADD COLUMN IF NOT EXISTS "costed_at" timestamp;--> statement-breakpoint
ALTER TABLE "quotations" ADD COLUMN IF NOT EXISTS "revision_no" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "quotations" ADD COLUMN IF NOT EXISTS "root_quotation_id" uuid;--> statement-breakpoint
ALTER TABLE "quotations" ADD COLUMN IF NOT EXISTS "lost_reason" varchar(20);--> statement-breakpoint
ALTER TABLE "quotations" ADD COLUMN IF NOT EXISTS "lost_note" text;--> statement-breakpoint
ALTER TABLE "quotations" ADD COLUMN IF NOT EXISTS "competitor_price" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "rfq_items" ADD COLUMN IF NOT EXISTS "lot_size" integer;--> statement-breakpoint
ALTER TABLE "so_items" ADD COLUMN IF NOT EXISTS "drawing_revision_id" uuid;--> statement-breakpoint
ALTER TABLE "so_items" ADD COLUMN IF NOT EXISTS "routing_id" uuid;