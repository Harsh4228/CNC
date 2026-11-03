CREATE TYPE "public"."insert_shape" AS ENUM('C', 'D', 'R', 'S', 'T', 'V', 'W', 'K', 'B');--> statement-breakpoint
CREATE TABLE "cutting_inserts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(100) NOT NULL,
	"name" varchar(255) NOT NULL,
	"shape" "insert_shape",
	"inscribed_circle_mm" numeric(6, 2),
	"thickness_mm" numeric(6, 2),
	"corner_radius_mm" numeric(6, 2),
	"cutting_edges" integer DEFAULT 4 NOT NULL,
	"grade" varchar(100),
	"coating" varchar(100),
	"material" varchar(100),
	"vendor_id" uuid,
	"price_per_insert" numeric(10, 2) DEFAULT '0' NOT NULL,
	"pieces_per_edge" integer,
	"current_stock" integer DEFAULT 0 NOT NULL,
	"min_stock_qty" integer DEFAULT 5 NOT NULL,
	"notes" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "cutting_inserts_code_unique" UNIQUE("code")
);
--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "tablet_pin" varchar(60);--> statement-breakpoint
ALTER TABLE "machines" ADD COLUMN "tablet_pin" varchar(60);--> statement-breakpoint
ALTER TABLE "cutting_inserts" ADD CONSTRAINT "cutting_inserts_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;