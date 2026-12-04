CREATE TABLE "po_amendments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"po_id" uuid NOT NULL,
	"amendment_no" integer NOT NULL,
	"reason" text NOT NULL,
	"changes" jsonb NOT NULL,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "gr_items" ADD COLUMN "qty_excess" numeric(12, 3) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "po_items" ADD COLUMN "qty_short_closed" numeric(12, 3) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "po_items" ADD COLUMN "short_close_reason" text;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "amendment_no" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "close_reason" text;--> statement-breakpoint
ALTER TABLE "po_amendments" ADD CONSTRAINT "po_amendments_po_id_purchase_orders_id_fk" FOREIGN KEY ("po_id") REFERENCES "public"."purchase_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "po_amendments_po_idx" ON "po_amendments" USING btree ("po_id");