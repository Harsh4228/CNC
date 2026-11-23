CREATE TYPE "public"."customer_return_status" AS ENUM('OPEN', 'CLOSED');--> statement-breakpoint
CREATE TABLE "customer_return_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"return_id" uuid NOT NULL,
	"dispatch_item_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"qty_received" numeric(12, 3) NOT NULL,
	"reason" text,
	"ok_qty" numeric(12, 3),
	"rework_qty" numeric(12, 3),
	"scrap_qty" numeric(12, 3),
	"replace_qty" numeric(12, 3),
	"ok_stock_id" uuid,
	"rework_stock_id" uuid,
	"scrap_ledger_id" uuid,
	"decided_by" uuid,
	"decided_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "customer_returns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"return_no" varchar(50) NOT NULL,
	"customer_id" uuid NOT NULL,
	"dn_id" uuid NOT NULL,
	"complaint_id" uuid,
	"received_at" timestamp NOT NULL,
	"customer_ref" varchar(100),
	"vehicle_no" varchar(50),
	"status" "customer_return_status" DEFAULT 'OPEN' NOT NULL,
	"notes" text,
	"created_by" uuid,
	"closed_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "customer_returns_return_no_unique" UNIQUE("return_no")
);
--> statement-breakpoint
ALTER TABLE "customer_return_items" ADD CONSTRAINT "customer_return_items_return_id_customer_returns_id_fk" FOREIGN KEY ("return_id") REFERENCES "public"."customer_returns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_return_items" ADD CONSTRAINT "customer_return_items_dispatch_item_id_dispatch_items_id_fk" FOREIGN KEY ("dispatch_item_id") REFERENCES "public"."dispatch_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_return_items" ADD CONSTRAINT "customer_return_items_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_return_items" ADD CONSTRAINT "customer_return_items_ok_stock_id_finished_goods_id_fk" FOREIGN KEY ("ok_stock_id") REFERENCES "public"."finished_goods"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_return_items" ADD CONSTRAINT "customer_return_items_rework_stock_id_finished_goods_id_fk" FOREIGN KEY ("rework_stock_id") REFERENCES "public"."finished_goods"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_returns" ADD CONSTRAINT "customer_returns_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_returns" ADD CONSTRAINT "customer_returns_dn_id_dispatch_notes_id_fk" FOREIGN KEY ("dn_id") REFERENCES "public"."dispatch_notes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customer_return_items_return_idx" ON "customer_return_items" USING btree ("return_id");--> statement-breakpoint
CREATE INDEX "customer_return_items_dispatch_item_idx" ON "customer_return_items" USING btree ("dispatch_item_id");--> statement-breakpoint
CREATE INDEX "customer_returns_customer_idx" ON "customer_returns" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "customer_returns_dn_idx" ON "customer_returns" USING btree ("dn_id");--> statement-breakpoint
CREATE INDEX "customer_returns_complaint_idx" ON "customer_returns" USING btree ("complaint_id");