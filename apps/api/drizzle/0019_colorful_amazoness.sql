CREATE TYPE "public"."grn_source" AS ENUM('PO', 'DIRECT');--> statement-breakpoint
ALTER TABLE "goods_receipts" ALTER COLUMN "po_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "gr_items" ALTER COLUMN "po_item_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD COLUMN "source" "grn_source" DEFAULT 'PO' NOT NULL;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD COLUMN "challan_date" timestamp;--> statement-breakpoint
ALTER TABLE "gr_items" ADD COLUMN "material_id" uuid;--> statement-breakpoint
ALTER TABLE "gr_items" ADD COLUMN "unit" varchar(20);--> statement-breakpoint
ALTER TABLE "gr_items" ADD CONSTRAINT "gr_items_material_id_materials_id_fk" FOREIGN KEY ("material_id") REFERENCES "public"."materials"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "goods_receipts_direct_challan_uq" ON "goods_receipts" USING btree ("vendor_id",lower("challan_no")) WHERE "goods_receipts"."source" = 'DIRECT';