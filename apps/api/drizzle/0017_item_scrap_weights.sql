ALTER TABLE "items" ADD COLUMN "raw_material_id" uuid;--> statement-breakpoint
ALTER TABLE "materials" ADD COLUMN "scrap_rate" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_raw_material_id_materials_id_fk" FOREIGN KEY ("raw_material_id") REFERENCES "public"."materials"("id") ON DELETE no action ON UPDATE no action;