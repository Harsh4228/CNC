-- Item stock (receipts, lots, issues, stock ledger) from PR #12 — was 0023_safe_trish_tilby + 0024_wonderful_imperial_guard,
-- renumbered after 0023–0027 of this branch. Idempotent: the shared database already has these objects.
DO $$ BEGIN CREATE TYPE "public"."item_owner" AS ENUM('OWN', 'CUSTOMER'); EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN CREATE TYPE "public"."item_receipt_source" AS ENUM('VENDOR', 'CUSTOMER'); EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN CREATE TYPE "public"."item_txn_type" AS ENUM('RECEIPT', 'ISSUE', 'ADJUSTMENT'); EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "item_issues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lot_id" uuid NOT NULL,
	"wo_id" uuid NOT NULL,
	"qty" numeric(12, 3) NOT NULL,
	"issued_by" uuid,
	"issued_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "item_lots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lot_no" varchar(50) NOT NULL,
	"item_id" uuid NOT NULL,
	"owner_type" "item_owner" NOT NULL,
	"customer_id" uuid,
	"receipt_id" uuid NOT NULL,
	"qty_received" numeric(12, 3) NOT NULL,
	"qty_available" numeric(12, 3) NOT NULL,
	"status" "lot_status" DEFAULT 'AVAILABLE' NOT NULL,
	"storage_location" varchar(255),
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "item_lots_lot_no_unique" UNIQUE("lot_no")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "item_receipt_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"receipt_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"qty_received" numeric(12, 3) NOT NULL,
	"qty_accepted" numeric(12, 3) NOT NULL,
	"qty_rejected" numeric(12, 3) DEFAULT '0' NOT NULL,
	"rejection_reason" text,
	"lot_id" uuid
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "item_receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"receipt_no" varchar(50) NOT NULL,
	"source" "item_receipt_source" NOT NULL,
	"vendor_id" uuid,
	"customer_id" uuid,
	"challan_no" varchar(100) NOT NULL,
	"challan_date" timestamp NOT NULL,
	"vehicle_no" varchar(50),
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "item_receipts_receipt_no_unique" UNIQUE("receipt_no")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "item_stock_ledger" (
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
DO $$ BEGIN ALTER TABLE "item_issues" ADD CONSTRAINT "item_issues_lot_id_item_lots_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."item_lots"("id") ON DELETE no action ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "item_issues" ADD CONSTRAINT "item_issues_wo_id_work_orders_id_fk" FOREIGN KEY ("wo_id") REFERENCES "public"."work_orders"("id") ON DELETE no action ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "item_lots" ADD CONSTRAINT "item_lots_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "item_lots" ADD CONSTRAINT "item_lots_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "item_lots" ADD CONSTRAINT "item_lots_receipt_id_item_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."item_receipts"("id") ON DELETE no action ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "item_receipt_lines" ADD CONSTRAINT "item_receipt_lines_receipt_id_item_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."item_receipts"("id") ON DELETE no action ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "item_receipt_lines" ADD CONSTRAINT "item_receipt_lines_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "item_receipts" ADD CONSTRAINT "item_receipts_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "item_receipts" ADD CONSTRAINT "item_receipts_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "item_stock_ledger" ADD CONSTRAINT "item_stock_ledger_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "item_stock_ledger" ADD CONSTRAINT "item_stock_ledger_lot_id_item_lots_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."item_lots"("id") ON DELETE no action ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "item_stock_ledger" ADD CONSTRAINT "item_stock_ledger_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_issues_wo_idx" ON "item_issues" USING btree ("wo_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_issues_lot_idx" ON "item_issues" USING btree ("lot_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_lots_item_idx" ON "item_lots" USING btree ("item_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_lots_customer_idx" ON "item_lots" USING btree ("customer_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "item_receipts_challan_uq" ON "item_receipts" USING btree ("source",coalesce("vendor_id", "customer_id"),lower("challan_no"));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_stock_ledger_item_idx" ON "item_stock_ledger" USING btree ("item_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_stock_ledger_customer_idx" ON "item_stock_ledger" USING btree ("customer_id");
