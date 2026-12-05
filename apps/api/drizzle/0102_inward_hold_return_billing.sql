ALTER TABLE "item_lots" ADD COLUMN "hold_reason" text;--> statement-breakpoint
ALTER TABLE "item_lots" ADD COLUMN "held_at" timestamp;--> statement-breakpoint
ALTER TABLE "item_lots" ADD COLUMN "held_by" uuid;--> statement-breakpoint
ALTER TABLE "item_receipt_lines" ADD COLUMN "qty_on_challan" numeric(12, 3);--> statement-breakpoint
ALTER TABLE "material_returns" ADD COLUMN "receipt_line_id" uuid;--> statement-breakpoint
ALTER TABLE "material_returns" ADD COLUMN "invoice_id" uuid;--> statement-breakpoint
ALTER TABLE "material_returns" ADD CONSTRAINT "material_returns_receipt_line_id_item_receipt_lines_id_fk" FOREIGN KEY ("receipt_line_id") REFERENCES "public"."item_receipt_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "material_returns_receipt_line_idx" ON "material_returns" USING btree ("receipt_line_id");