ALTER TABLE "invoice_items" ALTER COLUMN "item_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "invoices" ALTER COLUMN "so_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "scrap_sales" ADD COLUMN "invoice_id" uuid;--> statement-breakpoint
ALTER TABLE "scrap_sales" ADD COLUMN "transporter" varchar(255);--> statement-breakpoint
ALTER TABLE "scrap_sales" ADD COLUMN "transporter_id" varchar(15);--> statement-breakpoint
ALTER TABLE "scrap_sales" ADD COLUMN "lr_no" varchar(100);--> statement-breakpoint
ALTER TABLE "scrap_sales" ADD COLUMN "distance_km" integer;--> statement-breakpoint
ALTER TABLE "scrap_sales" ADD COLUMN "eway_bill_no" varchar(100);--> statement-breakpoint
ALTER TABLE "scrap_sales" ADD COLUMN "eway_bill_date" timestamp;--> statement-breakpoint
ALTER TABLE "scrap_sales" ADD COLUMN "eway_bill_valid_until" timestamp;--> statement-breakpoint
ALTER TABLE "scrap_sales" ADD COLUMN "cancelled_at" timestamp;--> statement-breakpoint
ALTER TABLE "scrap_types" ADD COLUMN "hsn_code" varchar(8);--> statement-breakpoint
ALTER TABLE "scrap_types" ADD COLUMN "gst_rate" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "invoice_items" ADD COLUMN "scrap_type_id" uuid;--> statement-breakpoint
ALTER TABLE "scrap_sales" ADD CONSTRAINT "scrap_sales_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_scrap_type_id_scrap_types_id_fk" FOREIGN KEY ("scrap_type_id") REFERENCES "public"."scrap_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "scrap_sales_invoice_idx" ON "scrap_sales" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "invoice_items_scrap_type_idx" ON "invoice_items" USING btree ("scrap_type_id");--> statement-breakpoint
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_item_or_scrap" CHECK ("invoice_items"."item_id" is not null or "invoice_items"."scrap_type_id" is not null);