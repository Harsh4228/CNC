ALTER TYPE "public"."scrap_source" ADD VALUE 'OFFCUT';--> statement-breakpoint
CREATE TABLE "bar_cut_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cut_id" uuid NOT NULL,
	"bars" integer NOT NULL,
	"pieces_per_bar" integer NOT NULL,
	"leftover_mm" numeric(9, 1) NOT NULL,
	"leftover_kg" numeric(12, 3) NOT NULL,
	"decision" varchar(10) NOT NULL,
	"remnant_lot_id" uuid
);
--> statement-breakpoint
CREATE TABLE "bar_cuts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cut_no" varchar(50) NOT NULL,
	"material_id" uuid NOT NULL,
	"lot_id" uuid NOT NULL,
	"wo_id" uuid,
	"item_id" uuid,
	"cut_length_mm" numeric(9, 3) NOT NULL,
	"bar_length_mm" numeric(9, 1) NOT NULL,
	"bars_used" integer NOT NULL,
	"pieces_planned" integer NOT NULL,
	"pieces_cut" integer NOT NULL,
	"difference_reason" varchar(300),
	"used_kg" numeric(12, 3) NOT NULL,
	"scrap_kg" numeric(12, 3) DEFAULT '0' NOT NULL,
	"remnant_kg" numeric(12, 3) DEFAULT '0' NOT NULL,
	"place" varchar(100),
	"machine_id" uuid,
	"notes" text,
	"cut_by" uuid,
	"cut_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "bar_cuts_cut_no_unique" UNIQUE("cut_no")
);
--> statement-breakpoint
ALTER TABLE "materials" ADD COLUMN "shape" varchar(20);--> statement-breakpoint
ALTER TABLE "materials" ADD COLUMN "size_mm" numeric(8, 2);--> statement-breakpoint
ALTER TABLE "materials" ADD COLUMN "bar_length_mm" numeric(9, 1);--> statement-breakpoint
ALTER TABLE "materials" ADD COLUMN "kg_per_meter" numeric(9, 4);--> statement-breakpoint
ALTER TABLE "materials" ADD COLUMN "min_remnant_mm" numeric(8, 1);--> statement-breakpoint
ALTER TABLE "material_lots" ADD COLUMN "bar_length_mm" numeric(9, 1);--> statement-breakpoint
ALTER TABLE "material_lots" ADD COLUMN "bars_received" integer;--> statement-breakpoint
ALTER TABLE "material_lots" ADD COLUMN "bars_available" integer;--> statement-breakpoint
ALTER TABLE "material_lots" ADD COLUMN "is_remnant" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "material_lots" ADD COLUMN "parent_lot_id" uuid;--> statement-breakpoint
ALTER TABLE "bar_cut_groups" ADD CONSTRAINT "bar_cut_groups_cut_id_bar_cuts_id_fk" FOREIGN KEY ("cut_id") REFERENCES "public"."bar_cuts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bar_cuts" ADD CONSTRAINT "bar_cuts_material_id_materials_id_fk" FOREIGN KEY ("material_id") REFERENCES "public"."materials"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bar_cuts" ADD CONSTRAINT "bar_cuts_lot_id_material_lots_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."material_lots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bar_cuts_wo_idx" ON "bar_cuts" USING btree ("wo_id");--> statement-breakpoint
CREATE INDEX "bar_cuts_material_idx" ON "bar_cuts" USING btree ("material_id");--> statement-breakpoint
CREATE INDEX "bar_cuts_cut_at_idx" ON "bar_cuts" USING btree ("cut_at");