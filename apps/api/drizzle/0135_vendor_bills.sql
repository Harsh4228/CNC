CREATE TYPE "public"."vendor_bill_status" AS ENUM('OPEN', 'PARTIALLY_PAID', 'PAID', 'CANCELLED');--> statement-breakpoint
CREATE TABLE "vendor_bill_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bill_id" uuid NOT NULL,
	"line_no" integer DEFAULT 0 NOT NULL,
	"gr_item_id" uuid,
	"po_item_id" uuid,
	"material_id" uuid,
	"item_id" uuid,
	"description" text NOT NULL,
	"hsn_code" varchar(8),
	"unit" varchar(20),
	"qty" numeric(12, 3) NOT NULL,
	"unit_price" numeric(12, 4) NOT NULL,
	"tax_pct" numeric(5, 2) NOT NULL,
	"amount" numeric(14, 2) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vendor_bills" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bill_no" varchar(50) NOT NULL,
	"vendor_id" uuid NOT NULL,
	"vendor_bill_no" varchar(100) NOT NULL,
	"bill_date" timestamp NOT NULL,
	"due_date" timestamp,
	"po_id" uuid,
	"gr_id" uuid,
	"subtotal" numeric(14, 2) DEFAULT '0' NOT NULL,
	"tax_amount" numeric(14, 2) DEFAULT '0' NOT NULL,
	"cgst_amount" numeric(14, 2) DEFAULT '0' NOT NULL,
	"sgst_amount" numeric(14, 2) DEFAULT '0' NOT NULL,
	"igst_amount" numeric(14, 2) DEFAULT '0' NOT NULL,
	"round_off" numeric(14, 2) DEFAULT '0' NOT NULL,
	"total_amount" numeric(14, 2) DEFAULT '0' NOT NULL,
	"paid_amount" numeric(14, 2) DEFAULT '0' NOT NULL,
	"debited_amount" numeric(14, 2) DEFAULT '0' NOT NULL,
	"adjusted_amount" numeric(14, 2) DEFAULT '0' NOT NULL,
	"status" "vendor_bill_status" DEFAULT 'OPEN' NOT NULL,
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"cancelled_at" timestamp,
	"cancelled_by" uuid,
	CONSTRAINT "vendor_bills_bill_no_unique" UNIQUE("bill_no")
);
--> statement-breakpoint
CREATE TABLE "vendor_credit_moves" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"batch_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"from_bill_id" uuid NOT NULL,
	"to_bill_id" uuid,
	"kind" "credit_move_kind" NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"move_date" timestamp NOT NULL,
	"payment_mode" "payment_mode",
	"reference_no" varchar(100),
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"cancelled_at" timestamp,
	"cancelled_by" uuid
);
--> statement-breakpoint
CREATE TABLE "vendor_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bill_id" uuid NOT NULL,
	"payment_date" timestamp NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"payment_mode" "payment_mode" NOT NULL,
	"reference_no" varchar(100),
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "debit_notes" ADD COLUMN "vendor_bill_id" uuid;--> statement-breakpoint
ALTER TABLE "vendor_bill_items" ADD CONSTRAINT "vendor_bill_items_bill_id_vendor_bills_id_fk" FOREIGN KEY ("bill_id") REFERENCES "public"."vendor_bills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bill_items" ADD CONSTRAINT "vendor_bill_items_gr_item_id_gr_items_id_fk" FOREIGN KEY ("gr_item_id") REFERENCES "public"."gr_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bill_items" ADD CONSTRAINT "vendor_bill_items_po_item_id_po_items_id_fk" FOREIGN KEY ("po_item_id") REFERENCES "public"."po_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bill_items" ADD CONSTRAINT "vendor_bill_items_material_id_materials_id_fk" FOREIGN KEY ("material_id") REFERENCES "public"."materials"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bill_items" ADD CONSTRAINT "vendor_bill_items_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bills" ADD CONSTRAINT "vendor_bills_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bills" ADD CONSTRAINT "vendor_bills_po_id_purchase_orders_id_fk" FOREIGN KEY ("po_id") REFERENCES "public"."purchase_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bills" ADD CONSTRAINT "vendor_bills_gr_id_goods_receipts_id_fk" FOREIGN KEY ("gr_id") REFERENCES "public"."goods_receipts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_credit_moves" ADD CONSTRAINT "vendor_credit_moves_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_credit_moves" ADD CONSTRAINT "vendor_credit_moves_from_bill_id_vendor_bills_id_fk" FOREIGN KEY ("from_bill_id") REFERENCES "public"."vendor_bills"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_credit_moves" ADD CONSTRAINT "vendor_credit_moves_to_bill_id_vendor_bills_id_fk" FOREIGN KEY ("to_bill_id") REFERENCES "public"."vendor_bills"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_payments" ADD CONSTRAINT "vendor_payments_bill_id_vendor_bills_id_fk" FOREIGN KEY ("bill_id") REFERENCES "public"."vendor_bills"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "vendor_bill_items_bill_idx" ON "vendor_bill_items" USING btree ("bill_id");--> statement-breakpoint
CREATE INDEX "vendor_bill_items_gr_item_idx" ON "vendor_bill_items" USING btree ("gr_item_id");--> statement-breakpoint
CREATE INDEX "vendor_bills_vendor_idx" ON "vendor_bills" USING btree ("vendor_id");--> statement-breakpoint
CREATE INDEX "vendor_bills_vendor_no_idx" ON "vendor_bills" USING btree ("vendor_id","vendor_bill_no");--> statement-breakpoint
CREATE INDEX "vendor_bills_po_idx" ON "vendor_bills" USING btree ("po_id");--> statement-breakpoint
CREATE INDEX "vendor_bills_gr_idx" ON "vendor_bills" USING btree ("gr_id");--> statement-breakpoint
CREATE INDEX "vendor_bills_status_idx" ON "vendor_bills" USING btree ("status");--> statement-breakpoint
CREATE INDEX "vendor_credit_moves_batch_idx" ON "vendor_credit_moves" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "vendor_credit_moves_vendor_idx" ON "vendor_credit_moves" USING btree ("vendor_id");--> statement-breakpoint
CREATE INDEX "vendor_credit_moves_from_idx" ON "vendor_credit_moves" USING btree ("from_bill_id");--> statement-breakpoint
CREATE INDEX "vendor_credit_moves_to_idx" ON "vendor_credit_moves" USING btree ("to_bill_id");--> statement-breakpoint
CREATE INDEX "vendor_payments_bill_idx" ON "vendor_payments" USING btree ("bill_id");--> statement-breakpoint
ALTER TABLE "debit_notes" ADD CONSTRAINT "debit_notes_vendor_bill_id_vendor_bills_id_fk" FOREIGN KEY ("vendor_bill_id") REFERENCES "public"."vendor_bills"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "debit_notes_vendor_bill_idx" ON "debit_notes" USING btree ("vendor_bill_id");