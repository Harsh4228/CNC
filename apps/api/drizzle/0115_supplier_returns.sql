ALTER TABLE "material_returns" ALTER COLUMN "item_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "material_returns" ADD COLUMN "return_type" varchar(20) DEFAULT 'CUSTOMER' NOT NULL;--> statement-breakpoint
ALTER TABLE "material_returns" ADD COLUMN "material_id" uuid;--> statement-breakpoint
ALTER TABLE "material_returns" ADD COLUMN "material_lot_id" uuid;--> statement-breakpoint
ALTER TABLE "material_returns" ADD COLUMN "gr_item_id" uuid;--> statement-breakpoint
ALTER TABLE "material_returns" ADD CONSTRAINT "material_returns_material_id_materials_id_fk" FOREIGN KEY ("material_id") REFERENCES "public"."materials"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_returns" ADD CONSTRAINT "material_returns_material_lot_id_material_lots_id_fk" FOREIGN KEY ("material_lot_id") REFERENCES "public"."material_lots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_returns" ADD CONSTRAINT "material_returns_gr_item_id_gr_items_id_fk" FOREIGN KEY ("gr_item_id") REFERENCES "public"."gr_items"("id") ON DELETE no action ON UPDATE no action;