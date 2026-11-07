ALTER TABLE "gr_items" ADD COLUMN "item_id" uuid;--> statement-breakpoint
ALTER TABLE "po_items" ADD COLUMN "item_id" uuid;--> statement-breakpoint
ALTER TABLE "gr_items" ADD CONSTRAINT "gr_items_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "po_items" ADD CONSTRAINT "po_items_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;