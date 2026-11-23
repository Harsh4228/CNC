CREATE TYPE "public"."purchase_rfq_status" AS ENUM('OPEN', 'AWARDED', 'CANCELLED');--> statement-breakpoint
CREATE TABLE "purchase_rfq_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rfq_id" uuid NOT NULL,
	"material_id" uuid,
	"item_id" uuid,
	"description" text,
	"qty" numeric(12, 3) NOT NULL,
	"unit" varchar(20),
	"needed_by" timestamp,
	"awarded_vendor_id" uuid,
	"po_item_id" uuid
);
--> statement-breakpoint
CREATE TABLE "purchase_rfq_quotes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rfq_line_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"unit_price" numeric(12, 4) NOT NULL,
	"tax_pct" numeric(5, 2) DEFAULT '18' NOT NULL,
	"lead_days" integer,
	"notes" varchar(255),
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "purchase_rfq_vendors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rfq_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"quote_ref" varchar(100),
	"replied_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "purchase_rfqs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rfq_no" varchar(50) NOT NULL,
	"title" varchar(255) NOT NULL,
	"reply_by" timestamp,
	"status" "purchase_rfq_status" DEFAULT 'OPEN' NOT NULL,
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_rfqs_rfq_no_unique" UNIQUE("rfq_no")
);
--> statement-breakpoint
ALTER TABLE "purchase_rfq_lines" ADD CONSTRAINT "purchase_rfq_lines_rfq_id_purchase_rfqs_id_fk" FOREIGN KEY ("rfq_id") REFERENCES "public"."purchase_rfqs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_rfq_lines" ADD CONSTRAINT "purchase_rfq_lines_material_id_materials_id_fk" FOREIGN KEY ("material_id") REFERENCES "public"."materials"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_rfq_lines" ADD CONSTRAINT "purchase_rfq_lines_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_rfq_lines" ADD CONSTRAINT "purchase_rfq_lines_awarded_vendor_id_vendors_id_fk" FOREIGN KEY ("awarded_vendor_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_rfq_lines" ADD CONSTRAINT "purchase_rfq_lines_po_item_id_po_items_id_fk" FOREIGN KEY ("po_item_id") REFERENCES "public"."po_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_rfq_quotes" ADD CONSTRAINT "purchase_rfq_quotes_rfq_line_id_purchase_rfq_lines_id_fk" FOREIGN KEY ("rfq_line_id") REFERENCES "public"."purchase_rfq_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_rfq_quotes" ADD CONSTRAINT "purchase_rfq_quotes_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_rfq_vendors" ADD CONSTRAINT "purchase_rfq_vendors_rfq_id_purchase_rfqs_id_fk" FOREIGN KEY ("rfq_id") REFERENCES "public"."purchase_rfqs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_rfq_vendors" ADD CONSTRAINT "purchase_rfq_vendors_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "purchase_rfq_lines_rfq_idx" ON "purchase_rfq_lines" USING btree ("rfq_id");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_rfq_quotes_line_vendor_uq" ON "purchase_rfq_quotes" USING btree ("rfq_line_id","vendor_id");--> statement-breakpoint
CREATE INDEX "purchase_rfq_quotes_vendor_idx" ON "purchase_rfq_quotes" USING btree ("vendor_id");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_rfq_vendors_uq" ON "purchase_rfq_vendors" USING btree ("rfq_id","vendor_id");--> statement-breakpoint
CREATE INDEX "purchase_rfq_vendors_vendor_idx" ON "purchase_rfq_vendors" USING btree ("vendor_id");