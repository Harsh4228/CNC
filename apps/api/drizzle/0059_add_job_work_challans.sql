CREATE TYPE "public"."job_work_challan_status" AS ENUM('OPEN', 'CLOSED');--> statement-breakpoint
CREATE TABLE "job_work_challans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"challan_no" varchar(100) NOT NULL,
	"challan_date" timestamp NOT NULL,
	"vendor_id" uuid NOT NULL,
	"task_id" uuid,
	"wo_id" uuid,
	"job_card_id" uuid,
	"item_id" uuid NOT NULL,
	"process" varchar(255),
	"hsn_code" varchar(8),
	"unit" varchar(20) DEFAULT 'NOS' NOT NULL,
	"qty_sent" numeric(12, 3) NOT NULL,
	"qty_received" numeric(12, 3) DEFAULT '0' NOT NULL,
	"qty_rejected" numeric(12, 3) DEFAULT '0' NOT NULL,
	"value_per_piece" numeric(12, 2) DEFAULT '0' NOT NULL,
	"tax_pct" numeric(5, 2) DEFAULT '18' NOT NULL,
	"expected_return" timestamp,
	"vehicle_no" varchar(50),
	"status" "job_work_challan_status" DEFAULT 'OPEN' NOT NULL,
	"closed_at" timestamp,
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "job_work_challans_challan_no_unique" UNIQUE("challan_no")
);
--> statement-breakpoint
CREATE TABLE "job_work_receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"challan_id" uuid NOT NULL,
	"received_at" timestamp NOT NULL,
	"ok_qty" numeric(12, 3) DEFAULT '0' NOT NULL,
	"rejected_qty" numeric(12, 3) DEFAULT '0' NOT NULL,
	"vendor_challan_no" varchar(100),
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "job_work_challans" ADD CONSTRAINT "job_work_challans_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_work_challans" ADD CONSTRAINT "job_work_challans_task_id_lot_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."lot_tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_work_challans" ADD CONSTRAINT "job_work_challans_wo_id_work_orders_id_fk" FOREIGN KEY ("wo_id") REFERENCES "public"."work_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_work_challans" ADD CONSTRAINT "job_work_challans_job_card_id_job_cards_id_fk" FOREIGN KEY ("job_card_id") REFERENCES "public"."job_cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_work_challans" ADD CONSTRAINT "job_work_challans_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_work_receipts" ADD CONSTRAINT "job_work_receipts_challan_id_job_work_challans_id_fk" FOREIGN KEY ("challan_id") REFERENCES "public"."job_work_challans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "job_work_challans_vendor_idx" ON "job_work_challans" USING btree ("vendor_id");--> statement-breakpoint
CREATE INDEX "job_work_challans_task_idx" ON "job_work_challans" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "job_work_challans_wo_idx" ON "job_work_challans" USING btree ("wo_id");--> statement-breakpoint
CREATE INDEX "job_work_challans_date_idx" ON "job_work_challans" USING btree ("challan_date");--> statement-breakpoint
CREATE INDEX "job_work_receipts_challan_idx" ON "job_work_receipts" USING btree ("challan_id");--> statement-breakpoint
CREATE INDEX "job_work_receipts_date_idx" ON "job_work_receipts" USING btree ("received_at");