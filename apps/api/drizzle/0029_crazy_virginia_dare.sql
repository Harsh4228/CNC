CREATE TYPE "public"."scrap_source" AS ENUM('MACHINING', 'REJECTION');--> statement-breakpoint
CREATE TYPE "public"."scrap_txn_type" AS ENUM('PRODUCED', 'SOLD', 'ADJUSTMENT');--> statement-breakpoint
CREATE TABLE "scrap_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scrap_type_id" uuid NOT NULL,
	"txn_type" "scrap_txn_type" NOT NULL,
	"source" "scrap_source",
	"qty_kg" numeric(12, 3) NOT NULL,
	"balance_after" numeric(12, 3) NOT NULL,
	"wo_id" uuid,
	"so_id" uuid,
	"item_id" uuid,
	"sale_id" uuid,
	"pieces" numeric(12, 3),
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scrap_sales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sale_no" varchar(50) NOT NULL,
	"scrap_type_id" uuid NOT NULL,
	"customer_id" uuid,
	"buyer_name" varchar(255) NOT NULL,
	"buyer_phone" varchar(20),
	"buyer_address" text,
	"vehicle_no" varchar(50),
	"qty_kg" numeric(12, 3) NOT NULL,
	"rate_per_kg" numeric(12, 2) NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"sale_date" timestamp NOT NULL,
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "scrap_sales_sale_no_unique" UNIQUE("sale_no")
);
--> statement-breakpoint
CREATE TABLE "scrap_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(20) NOT NULL,
	"name" varchar(100) NOT NULL,
	"rate_per_kg" numeric(12, 2),
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "scrap_types_code_unique" UNIQUE("code")
);
--> statement-breakpoint
ALTER TABLE "materials" ADD COLUMN "scrap_type_id" uuid;--> statement-breakpoint
ALTER TABLE "scrap_ledger" ADD CONSTRAINT "scrap_ledger_scrap_type_id_scrap_types_id_fk" FOREIGN KEY ("scrap_type_id") REFERENCES "public"."scrap_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scrap_ledger" ADD CONSTRAINT "scrap_ledger_wo_id_work_orders_id_fk" FOREIGN KEY ("wo_id") REFERENCES "public"."work_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scrap_ledger" ADD CONSTRAINT "scrap_ledger_so_id_sales_orders_id_fk" FOREIGN KEY ("so_id") REFERENCES "public"."sales_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scrap_ledger" ADD CONSTRAINT "scrap_ledger_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scrap_sales" ADD CONSTRAINT "scrap_sales_scrap_type_id_scrap_types_id_fk" FOREIGN KEY ("scrap_type_id") REFERENCES "public"."scrap_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scrap_sales" ADD CONSTRAINT "scrap_sales_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "scrap_ledger_type_idx" ON "scrap_ledger" USING btree ("scrap_type_id","created_at");--> statement-breakpoint
CREATE INDEX "scrap_ledger_wo_idx" ON "scrap_ledger" USING btree ("wo_id");--> statement-breakpoint
CREATE INDEX "scrap_ledger_so_idx" ON "scrap_ledger" USING btree ("so_id");--> statement-breakpoint
CREATE UNIQUE INDEX "scrap_ledger_produced_once" ON "scrap_ledger" USING btree ("wo_id","source") WHERE "scrap_ledger"."txn_type" = 'PRODUCED' and "scrap_ledger"."wo_id" is not null;--> statement-breakpoint
CREATE INDEX "scrap_sales_type_idx" ON "scrap_sales" USING btree ("scrap_type_id");--> statement-breakpoint
CREATE INDEX "scrap_sales_date_idx" ON "scrap_sales" USING btree ("sale_date");--> statement-breakpoint
-- Move the per-material scrap price onto scrap types. One type per distinct price among the materials that have one,
-- named after the first such material; those materials then point at it. Safe to re-run (only touches materials with no type yet).
DO $$
DECLARE r record; new_id uuid; n int;
BEGIN
  SELECT coalesce((SELECT last_number FROM number_sequences WHERE entity_type = 'SCRAP_TYPE'), 0) INTO n;
  FOR r IN
    SELECT scrap_rate, min(name) AS name FROM materials
    WHERE scrap_rate IS NOT NULL AND scrap_type_id IS NULL GROUP BY scrap_rate ORDER BY scrap_rate
  LOOP
    n := n + 1;
    INSERT INTO scrap_types (code, name, rate_per_kg) VALUES ('SC' || lpad(n::text, 3, '0'), r.name || ' scrap', r.scrap_rate) RETURNING id INTO new_id;
    UPDATE materials SET scrap_type_id = new_id WHERE scrap_rate = r.scrap_rate AND scrap_type_id IS NULL;
  END LOOP;
  INSERT INTO number_sequences (entity_type, prefix, last_number, pad_length) VALUES ('SCRAP_TYPE', 'SC', n, 3)
  ON CONFLICT (entity_type) DO UPDATE SET last_number = GREATEST(number_sequences.last_number, EXCLUDED.last_number);
END $$;
