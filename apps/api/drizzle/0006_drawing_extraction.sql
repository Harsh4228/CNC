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
	"extracted_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "drawing_extractions_revision_id_unique" UNIQUE("revision_id")
);
--> statement-breakpoint
ALTER TABLE "nc_programs" ADD COLUMN "routing_operation_id" uuid;--> statement-breakpoint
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
