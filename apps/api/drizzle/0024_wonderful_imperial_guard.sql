CREATE TYPE "public"."item_txn_type" AS ENUM('RECEIPT', 'ISSUE', 'ADJUSTMENT');--> statement-breakpoint
CREATE TABLE "item_stock_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"item_id" uuid NOT NULL,
	"lot_id" uuid,
	"owner_type" "item_owner" NOT NULL,
	"customer_id" uuid,
	"txn_type" "item_txn_type" NOT NULL,
	"qty" numeric(12, 3) NOT NULL,
	"balance_after" numeric(12, 3) NOT NULL,
	"reference_type" varchar(30),
	"reference_id" uuid,
	"reference_no" varchar(50),
	"challan_no" varchar(100),
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "item_stock_ledger" ADD CONSTRAINT "item_stock_ledger_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_stock_ledger" ADD CONSTRAINT "item_stock_ledger_lot_id_item_lots_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."item_lots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_stock_ledger" ADD CONSTRAINT "item_stock_ledger_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "item_stock_ledger_item_idx" ON "item_stock_ledger" USING btree ("item_id","created_at");--> statement-breakpoint
CREATE INDEX "item_stock_ledger_customer_idx" ON "item_stock_ledger" USING btree ("customer_id");