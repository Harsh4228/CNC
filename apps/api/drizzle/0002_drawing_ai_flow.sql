DO $$ BEGIN
 CREATE TYPE "public"."dimension_type" AS ENUM('DIAMETER', 'RADIUS', 'LENGTH', 'ANGLE', 'THREAD', 'GDT', 'DEPTH', 'CHAMFER', 'OTHER');
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "drawing_dimensions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"revision_id" uuid NOT NULL,
	"balloon_no" varchar(10),
	"dimension_name" varchar(100) NOT NULL,
	"feature_description" varchar(300),
	"quantity" integer DEFAULT 1 NOT NULL,
	"fit_class" varchar(20),
	"surface_finish_ra" varchar(20),
	"source" varchar(10) DEFAULT 'MANUAL' NOT NULL,
	"dimension_type" "dimension_type" DEFAULT 'OTHER' NOT NULL,
	"is_parametric" boolean DEFAULT false NOT NULL,
	"size_variant" varchar(50),
	"sap_code" varchar(100),
	"nominal_value" varchar(100),
	"tolerance_plus" varchar(50),
	"tolerance_minus" varchar(50),
	"unit" varchar(20) DEFAULT 'mm' NOT NULL,
	"gdt_symbol" varchar(20),
	"datum_reference" varchar(20),
	"is_critical" boolean DEFAULT false NOT NULL,
	"standard_reference" varchar(200),
	"notes" text,
	"routing_operation_id" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "drawing_extractions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"revision_id" uuid NOT NULL,
	"document_no" varchar(300),
	"drawing_no" varchar(100),
	"drawing_title" text,
	"drawn_by" varchar(100),
	"checked_by" varchar(100),
	"approved_by_name" varchar(100),
	"issue_date" varchar(50),
	"issue_no" varchar(20),
	"material" varchar(300),
	"scale" varchar(50),
	"company" varchar(200),
	"unit" varchar(10) DEFAULT 'mm' NOT NULL,
	"general_tolerance" varchar(200),
	"balloon_count" integer,
	"notes" text,
	"page_count" integer,
	"method" varchar(10) DEFAULT 'TEXT' NOT NULL,
	"ai_model" varchar(60),
	"part_type" varchar(30),
	"part_description" text,
	"heat_treatment" varchar(300),
	"surface_treatment" varchar(300),
	"general_surface_finish" varchar(100),
	"stock_suggestion" varchar(300),
	"warnings" text,
	"raw_result" jsonb,
	"extracted_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "drawing_extractions_revision_id_unique" UNIQUE("revision_id")
);
--> statement-breakpoint
-- Databases set up with db:push already have the two tables above without the AI-flow columns
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "feature_description" varchar(300);--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "quantity" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "fit_class" varchar(20);--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "surface_finish_ra" varchar(20);--> statement-breakpoint
-- Rows that existed before this column came from extraction, so a re-extract may replace them
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "source" varchar(10) DEFAULT 'TEXT' NOT NULL;--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ALTER COLUMN "source" SET DEFAULT 'MANUAL';--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "method" varchar(10) DEFAULT 'TEXT' NOT NULL;--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "ai_model" varchar(60);--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "part_type" varchar(30);--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "part_description" text;--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "heat_treatment" varchar(300);--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "surface_treatment" varchar(300);--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "general_surface_finish" varchar(100);--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "stock_suggestion" varchar(300);--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "warnings" text;--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "raw_result" jsonb;--> statement-breakpoint
ALTER TABLE "item_routings" ALTER COLUMN "revision" SET DATA TYPE varchar(20);--> statement-breakpoint
ALTER TABLE "item_routings" ALTER COLUMN "revision" SET DEFAULT '1';--> statement-breakpoint
ALTER TABLE "nc_programs" ADD COLUMN IF NOT EXISTS "routing_operation_id" uuid;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "drawing_dimensions" ADD CONSTRAINT "drawing_dimensions_revision_id_drawing_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."drawing_revisions"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "drawing_dimensions" ADD CONSTRAINT "drawing_dimensions_routing_operation_id_routing_operations_id_fk" FOREIGN KEY ("routing_operation_id") REFERENCES "public"."routing_operations"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "drawing_extractions" ADD CONSTRAINT "drawing_extractions_revision_id_drawing_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."drawing_revisions"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "nc_programs" ADD CONSTRAINT "nc_programs_routing_operation_id_routing_operations_id_fk" FOREIGN KEY ("routing_operation_id") REFERENCES "public"."routing_operations"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
