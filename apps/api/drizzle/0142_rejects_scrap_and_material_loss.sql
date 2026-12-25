-- Additive and idempotent (IF NOT EXISTS).
ALTER TYPE "public"."credit_note_reason" ADD VALUE IF NOT EXISTS 'MATERIAL_LOSS';--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "reject_scraps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"gr_item_id" uuid,
	"receipt_line_id" uuid,
	"qty" numeric(12, 3) NOT NULL,
	"qty_kg" numeric(12, 3) NOT NULL,
	"scrap_type_id" uuid NOT NULL,
	"scrap_ledger_id" uuid NOT NULL,
	"debit_vendor" boolean NOT NULL,
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "credit_notes" ADD COLUMN IF NOT EXISTS "loss_for_wo_id" uuid;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reject_scraps_scrap_type_id_scrap_types_id_fk') THEN ALTER TABLE "reject_scraps" ADD CONSTRAINT "reject_scraps_scrap_type_id_scrap_types_id_fk" FOREIGN KEY ("scrap_type_id") REFERENCES "public"."scrap_types"("id") ON DELETE no action ON UPDATE no action; END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reject_scraps_scrap_ledger_id_scrap_ledger_id_fk') THEN ALTER TABLE "reject_scraps" ADD CONSTRAINT "reject_scraps_scrap_ledger_id_scrap_ledger_id_fk" FOREIGN KEY ("scrap_ledger_id") REFERENCES "public"."scrap_ledger"("id") ON DELETE no action ON UPDATE no action; END IF; END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reject_scraps_gr_item_idx" ON "reject_scraps" USING btree ("gr_item_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reject_scraps_receipt_line_idx" ON "reject_scraps" USING btree ("receipt_line_id");--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'credit_notes_loss_for_wo_id_work_orders_id_fk') THEN ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_loss_for_wo_id_work_orders_id_fk" FOREIGN KEY ("loss_for_wo_id") REFERENCES "public"."work_orders"("id") ON DELETE no action ON UPDATE no action; END IF; END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "credit_notes_loss_wo_idx" ON "credit_notes" USING btree ("loss_for_wo_id");