CREATE TYPE "public"."credit_move_kind" AS ENUM('APPLIED', 'REFUNDED');--> statement-breakpoint
CREATE TABLE "customer_credit_moves" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"batch_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"from_invoice_id" uuid NOT NULL,
	"to_invoice_id" uuid,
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
ALTER TABLE "invoices" ADD COLUMN "adjusted_amount" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "customer_credit_moves" ADD CONSTRAINT "customer_credit_moves_customer_id_vendors_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_credit_moves" ADD CONSTRAINT "customer_credit_moves_from_invoice_id_invoices_id_fk" FOREIGN KEY ("from_invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_credit_moves" ADD CONSTRAINT "customer_credit_moves_to_invoice_id_invoices_id_fk" FOREIGN KEY ("to_invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customer_credit_moves_batch_idx" ON "customer_credit_moves" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "customer_credit_moves_customer_idx" ON "customer_credit_moves" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "customer_credit_moves_from_idx" ON "customer_credit_moves" USING btree ("from_invoice_id");--> statement-breakpoint
CREATE INDEX "customer_credit_moves_to_idx" ON "customer_credit_moves" USING btree ("to_invoice_id");