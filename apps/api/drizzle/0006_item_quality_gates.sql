-- Item stock / customer part no / release status, dimension verification, NC prove-out, routing approval history.
-- Existing data keeps working: items and NC versions become RELEASED, manual dims and dims of approved
-- drawing revisions become verified.
CREATE TABLE IF NOT EXISTS "routing_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"routing_id" uuid NOT NULL,
	"drawing_revision_id" uuid,
	"approved_at" timestamp DEFAULT now() NOT NULL,
	"approved_by" uuid,
	"step_count" integer DEFAULT 0 NOT NULL,
	"steps" jsonb NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "routing_snapshots" ADD CONSTRAINT "routing_snapshots_routing_id_item_routings_id_fk" FOREIGN KEY ("routing_id") REFERENCES "public"."item_routings"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN IF NOT EXISTS "customer_part_no" varchar(100);--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN IF NOT EXISTS "stock_shape" varchar(20);--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN IF NOT EXISTS "stock_size_mm" numeric(10, 3);--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN IF NOT EXISTS "stock_width_mm" numeric(10, 3);--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN IF NOT EXISTS "stock_length_mm" numeric(10, 3);--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN IF NOT EXISTS "stock_weight_kg" numeric(10, 3);--> statement-breakpoint
-- Existing items are already quoted / produced → RELEASED; new items start as DRAFT
ALTER TABLE "items" ADD COLUMN IF NOT EXISTS "status" varchar(10) DEFAULT 'RELEASED' NOT NULL;--> statement-breakpoint
ALTER TABLE "items" ALTER COLUMN "status" SET DEFAULT 'DRAFT';--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN IF NOT EXISTS "released_at" timestamp;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN IF NOT EXISTS "released_by" uuid;--> statement-breakpoint
UPDATE "items" SET "released_at" = "created_at" WHERE "status" = 'RELEASED' AND "released_at" IS NULL;--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "verified_at" timestamp;--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "verified_by" uuid;--> statement-breakpoint
UPDATE "drawing_dimensions" d SET "verified_at" = COALESCE(r."approved_at", d."created_at")
FROM "drawing_revisions" r
WHERE r."id" = d."revision_id" AND d."verified_at" IS NULL AND (d."source" = 'MANUAL' OR r."approved_at" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "nc_programs" ALTER COLUMN "machine_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "nc_programs" ADD COLUMN IF NOT EXISTS "machine_type" varchar(30);--> statement-breakpoint
ALTER TABLE "nc_programs" ADD COLUMN IF NOT EXISTS "controller" varchar(30);--> statement-breakpoint
UPDATE "nc_programs" p SET "machine_type" = m."machine_type"::text
FROM "machines" m WHERE m."id" = p."machine_id" AND p."machine_type" IS NULL;--> statement-breakpoint
-- Existing NC versions are already in use → RELEASED; new versions start as DRAFT
ALTER TABLE "nc_program_versions" ADD COLUMN IF NOT EXISTS "status" varchar(10) DEFAULT 'RELEASED' NOT NULL;--> statement-breakpoint
ALTER TABLE "nc_program_versions" ALTER COLUMN "status" SET DEFAULT 'DRAFT';--> statement-breakpoint
ALTER TABLE "nc_program_versions" ADD COLUMN IF NOT EXISTS "proven_at" timestamp;--> statement-breakpoint
ALTER TABLE "nc_program_versions" ADD COLUMN IF NOT EXISTS "proven_by" uuid;--> statement-breakpoint
ALTER TABLE "nc_program_versions" ADD COLUMN IF NOT EXISTS "released_at" timestamp;--> statement-breakpoint
ALTER TABLE "nc_program_versions" ADD COLUMN IF NOT EXISTS "released_by" uuid;--> statement-breakpoint
UPDATE "nc_program_versions" SET "released_at" = "created_at" WHERE "status" = 'RELEASED' AND "released_at" IS NULL;
