-- Consolidated migration (replaces dev-karan 0002-0006 and harshbutani 0002-0005).
-- Idempotent: brings a fresh DB, a dev-karan DB or a harshbutani DB to the same schema.
-- Every step checks what exists first, so running it on an up-to-date DB changes nothing.
DO $$ BEGIN
 CREATE TYPE "public"."dimension_type" AS ENUM('DIAMETER', 'RADIUS', 'LENGTH', 'ANGLE', 'THREAD', 'GDT', 'DEPTH', 'CHAMFER', 'OTHER');
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 CREATE TYPE "public"."drawing_type" AS ENUM('PART', 'ASSEMBLY', 'PROCESS', 'INSPECTION');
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
	"tolerance_text" varchar(60),
	"limit_type" varchar(12),
	"tolerance_source" varchar(20),
	"upper_limit" varchar(40),
	"lower_limit" varchar(40),
	"table_column" varchar(40),
	"feature_kind" varchar(10),
	"measuring_instrument" varchar(200),
	"gauge_id" uuid,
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
	"is_parametric" boolean DEFAULT false NOT NULL,
	"variants" jsonb,
	"selected_variant" varchar(50),
	"item_code" varchar(100),
	"default_tolerance" varchar(40),
	"default_angle_tolerance" varchar(40),
	"raw_result" jsonb,
	"extracted_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "drawing_extractions_revision_id_unique" UNIQUE("revision_id")
);
--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "balloon_no" varchar(10);--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "feature_description" varchar(300);--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "quantity" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "fit_class" varchar(20);--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "surface_finish_ra" varchar(20);--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "source" varchar(10) DEFAULT 'MANUAL' NOT NULL;--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "tolerance_text" varchar(60);--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "limit_type" varchar(12);--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "tolerance_source" varchar(20);--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "upper_limit" varchar(40);--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "lower_limit" varchar(40);--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "table_column" varchar(40);--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "feature_kind" varchar(10);--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "measuring_instrument" varchar(200);--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "gauge_id" uuid;--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "dimension_type" "dimension_type" DEFAULT 'OTHER' NOT NULL;--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "is_parametric" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "size_variant" varchar(50);--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "sap_code" varchar(100);--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "nominal_value" varchar(100);--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "tolerance_plus" varchar(50);--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "tolerance_minus" varchar(50);--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "unit" varchar(20) DEFAULT 'mm' NOT NULL;--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "gdt_symbol" varchar(20);--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "datum_reference" varchar(20);--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "is_critical" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "standard_reference" varchar(200);--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "notes" text;--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "routing_operation_id" uuid;--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "created_at" timestamp DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "updated_at" timestamp DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "document_no" varchar(300);--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "drawing_no" varchar(100);--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "drawing_title" text;--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "drawn_by" varchar(100);--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "checked_by" varchar(100);--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "approved_by_name" varchar(100);--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "issue_date" varchar(50);--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "issue_no" varchar(20);--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "material" varchar(300);--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "scale" varchar(50);--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "company" varchar(200);--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "unit" varchar(10) DEFAULT 'mm' NOT NULL;--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "general_tolerance" varchar(200);--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "balloon_count" integer;--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "notes" text;--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "page_count" integer;--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "method" varchar(10) DEFAULT 'TEXT' NOT NULL;--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "ai_model" varchar(60);--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "part_type" varchar(30);--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "part_description" text;--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "heat_treatment" varchar(300);--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "surface_treatment" varchar(300);--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "general_surface_finish" varchar(100);--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "stock_suggestion" varchar(300);--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "warnings" text;--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "is_parametric" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "variants" jsonb;--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "selected_variant" varchar(50);--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "item_code" varchar(100);--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "default_tolerance" varchar(40);--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "default_angle_tolerance" varchar(40);--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "raw_result" jsonb;--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "extracted_at" timestamp DEFAULT now() NOT NULL;--> statement-breakpoint
-- ── drawings: one item per drawing (NULL = Unassigned), unique drawing no, one primary per item ──
ALTER TABLE "drawings" ALTER COLUMN "item_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "drawings" ADD COLUMN IF NOT EXISTS "drawing_no" varchar(100);--> statement-breakpoint
ALTER TABLE "drawings" ADD COLUMN IF NOT EXISTS "title" varchar(300);--> statement-breakpoint
ALTER TABLE "drawings" ALTER COLUMN "title" TYPE varchar(300);--> statement-breakpoint
ALTER TABLE "drawings" ADD COLUMN IF NOT EXISTS "drawing_type" "drawing_type" DEFAULT 'PART' NOT NULL;--> statement-breakpoint
ALTER TABLE "drawings" ADD COLUMN IF NOT EXISTS "is_primary" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "drawings" ADD COLUMN IF NOT EXISTS "created_at" timestamp DEFAULT now() NOT NULL;--> statement-breakpoint
-- Intermediate many-to-many link (an earlier dev-karan migration): fold it into drawings.item_id, then drop it
DO $$ BEGIN
 IF to_regclass('public.item_drawings') IS NOT NULL THEN
  UPDATE "drawings" d SET "item_id" = x."item_id"
   FROM (SELECT DISTINCT ON ("drawing_id") "drawing_id", "item_id" FROM "item_drawings" ORDER BY "drawing_id", "id") x
   WHERE x."drawing_id" = d."id" AND d."item_id" IS NULL;
  DROP TABLE "item_drawings";
 END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "drawings" DROP COLUMN IF EXISTS "customer_id";--> statement-breakpoint
-- Drawing no: from the AI title block / item when missing, then made unique
UPDATE "drawings" d SET "drawing_no" = COALESCE(
  (SELECT NULLIF(TRIM(e."drawing_no"), '') FROM "drawing_revisions" r JOIN "drawing_extractions" e ON e."revision_id" = r."id"
    WHERE r."drawing_id" = d."id" AND r."is_current" LIMIT 1),
  (SELECT NULLIF(TRIM(i."drawing_no"), '') FROM "items" i WHERE i."id" = d."item_id"),
  (SELECT i."code" FROM "items" i WHERE i."id" = d."item_id"),
  'DRG-' || LEFT(d."id"::text, 8))
 WHERE d."drawing_no" IS NULL OR TRIM(d."drawing_no") = '';--> statement-breakpoint
UPDATE "drawings" d SET "drawing_no" = LEFT(d."drawing_no", 90) || '-' || LEFT(d."id"::text, 8)
 FROM (SELECT "id", ROW_NUMBER() OVER (PARTITION BY "drawing_no" ORDER BY "created_at", "id") AS rn FROM "drawings") x
 WHERE x."id" = d."id" AND x.rn > 1;--> statement-breakpoint
ALTER TABLE "drawings" ALTER COLUMN "drawing_no" SET NOT NULL;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "drawings" ADD CONSTRAINT "drawings_drawing_no_unique" UNIQUE("drawing_no");
EXCEPTION
 WHEN duplicate_object OR duplicate_table THEN null;
END $$;
--> statement-breakpoint
-- Items without a primary drawing: their oldest drawing becomes primary
UPDATE "drawings" d SET "is_primary" = true
 FROM (SELECT DISTINCT ON ("item_id") "id", "item_id" FROM "drawings" WHERE "item_id" IS NOT NULL ORDER BY "item_id", "created_at", "id") p
 WHERE p."id" = d."id"
  AND NOT EXISTS (SELECT 1 FROM "drawings" o WHERE o."item_id" = p."item_id" AND o."is_primary");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "drawings_one_primary_per_item" ON "drawings" ("item_id") WHERE "is_primary";--> statement-breakpoint
UPDATE "items" i SET "drawing_no" = d."drawing_no"
 FROM "drawings" d WHERE d."item_id" = i."id" AND d."is_primary";--> statement-breakpoint
-- ── drawing_revisions: when / how the customer sent it ──
ALTER TABLE "drawing_revisions" ADD COLUMN IF NOT EXISTS "received_date" timestamp;--> statement-breakpoint
ALTER TABLE "drawing_revisions" ADD COLUMN IF NOT EXISTS "customer_ref" varchar(100);--> statement-breakpoint
-- ── item_routings: numeric revision, built-for drawing revision, review flag ──
ALTER TABLE "item_routings" ADD COLUMN IF NOT EXISTS "drawing_revision_id" uuid;--> statement-breakpoint
ALTER TABLE "item_routings" ADD COLUMN IF NOT EXISTS "needs_review" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Text revisions (e.g. '1', 'A', 'AI-2026') become 1, 2, 3 … per item in creation order
DO $$ BEGIN
 IF (SELECT data_type FROM information_schema.columns WHERE table_name = 'item_routings' AND column_name = 'revision') <> 'integer' THEN
  ALTER TABLE "item_routings" ADD COLUMN "revision_num" integer;
  UPDATE "item_routings" r SET "revision_num" = x.rn
   FROM (SELECT "id", ROW_NUMBER() OVER (PARTITION BY "item_id" ORDER BY "created_at", "id") AS rn FROM "item_routings") x
   WHERE x."id" = r."id";
  ALTER TABLE "item_routings" DROP COLUMN "revision";
  ALTER TABLE "item_routings" RENAME COLUMN "revision_num" TO "revision";
  ALTER TABLE "item_routings" ALTER COLUMN "revision" SET DEFAULT 1;
  ALTER TABLE "item_routings" ALTER COLUMN "revision" SET NOT NULL;
 END IF;
END $$;
--> statement-breakpoint
-- Drop routing links to revisions that no longer exist before adding the FK
UPDATE "item_routings" SET "drawing_revision_id" = NULL
 WHERE "drawing_revision_id" IS NOT NULL AND "drawing_revision_id" NOT IN (SELECT "id" FROM "drawing_revisions");--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "item_routings" ADD CONSTRAINT "item_routings_drawing_revision_id_fk" FOREIGN KEY ("drawing_revision_id") REFERENCES "public"."drawing_revisions"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
-- Active routings without a link: built for the item's current primary drawing revision
UPDATE "item_routings" r SET "drawing_revision_id" = rev."id"
 FROM "drawings" d JOIN "drawing_revisions" rev ON rev."drawing_id" = d."id" AND rev."is_current"
 WHERE d."item_id" = r."item_id" AND d."is_primary" AND r."is_active" AND r."drawing_revision_id" IS NULL;--> statement-breakpoint
-- ── nc_programs: link to the routing step the program runs ──
ALTER TABLE "nc_programs" ADD COLUMN IF NOT EXISTS "routing_operation_id" uuid;--> statement-breakpoint
-- ── Foreign keys / unique for the AI tables (skipped when they already exist) ──
DO $$ BEGIN
 ALTER TABLE "drawing_dimensions" ADD CONSTRAINT "drawing_dimensions_revision_id_drawing_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."drawing_revisions"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "drawing_dimensions" ADD CONSTRAINT "drawing_dimensions_gauge_id_gauges_id_fk" FOREIGN KEY ("gauge_id") REFERENCES "public"."gauges"("id") ON DELETE set null ON UPDATE no action;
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
 ALTER TABLE "drawing_extractions" ADD CONSTRAINT "drawing_extractions_revision_id_unique" UNIQUE("revision_id");
EXCEPTION
 WHEN duplicate_object OR duplicate_table THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "nc_programs" ADD CONSTRAINT "nc_programs_routing_operation_id_routing_operations_id_fk" FOREIGN KEY ("routing_operation_id") REFERENCES "public"."routing_operations"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
