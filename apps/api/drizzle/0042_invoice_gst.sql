ALTER TABLE "items" ADD COLUMN "hsn_code" varchar(8);--> statement-breakpoint
ALTER TABLE "invoice_items" ADD COLUMN "hsn_code" varchar(8);--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "cgst_amount" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "sgst_amount" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "igst_amount" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "place_of_supply" varchar(100);