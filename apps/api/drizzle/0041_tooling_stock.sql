CREATE TYPE "public"."tooling_txn_type" AS ENUM('OPENING', 'RECEIPT', 'ISSUE', 'RETURN', 'ADJUSTMENT', 'COUNT', 'SCRAP');--> statement-breakpoint
CREATE TABLE "tooling_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tool_id" uuid,
	"insert_id" uuid,
	"txn_type" "tooling_txn_type" NOT NULL,
	"qty" integer NOT NULL,
	"balance_after" integer NOT NULL,
	"job_card_id" uuid,
	"employee_id" uuid,
	"tool_issue_id" uuid,
	"vendor_id" uuid,
	"challan_no" varchar(100),
	"unit_price" numeric(12, 2),
	"reason" text,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cutting_inserts" ADD COLUMN "max_stock_qty" integer;--> statement-breakpoint
ALTER TABLE "cutting_inserts" ADD COLUMN "storage_location" varchar(100);--> statement-breakpoint
ALTER TABLE "tools" ADD COLUMN "stock_qty" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "tools" ADD COLUMN "min_stock_qty" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "tools" ADD COLUMN "max_stock_qty" integer;--> statement-breakpoint
ALTER TABLE "tools" ADD COLUMN "storage_location" varchar(100);--> statement-breakpoint
ALTER TABLE "tooling_ledger" ADD CONSTRAINT "tooling_ledger_tool_id_tools_id_fk" FOREIGN KEY ("tool_id") REFERENCES "public"."tools"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tooling_ledger" ADD CONSTRAINT "tooling_ledger_insert_id_cutting_inserts_id_fk" FOREIGN KEY ("insert_id") REFERENCES "public"."cutting_inserts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tooling_ledger" ADD CONSTRAINT "tooling_ledger_job_card_id_job_cards_id_fk" FOREIGN KEY ("job_card_id") REFERENCES "public"."job_cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tooling_ledger" ADD CONSTRAINT "tooling_ledger_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tooling_ledger" ADD CONSTRAINT "tooling_ledger_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tooling_ledger_tool_idx" ON "tooling_ledger" USING btree ("tool_id","created_at");--> statement-breakpoint
CREATE INDEX "tooling_ledger_insert_idx" ON "tooling_ledger" USING btree ("insert_id","created_at");--> statement-breakpoint
CREATE INDEX "tooling_ledger_job_idx" ON "tooling_ledger" USING btree ("job_card_id");--> statement-breakpoint
-- Insert stock already entered becomes the opening balance of the new ledger, so every balance has a history.
INSERT INTO "tooling_ledger" ("insert_id", "txn_type", "qty", "balance_after", "reason")
SELECT "id", 'OPENING', "current_stock", "current_stock", 'Opening stock when the tooling ledger started'
FROM "cutting_inserts" WHERE "current_stock" <> 0;
