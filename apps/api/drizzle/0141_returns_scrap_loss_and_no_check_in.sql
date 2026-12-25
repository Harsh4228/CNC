-- Return challans linked to debit / credit notes, rejects kept as scrap, customer material payback (MATERIAL_LOSS);
-- self check-in removed (attendance comes from the devices) so its location columns go.
-- Idempotent (IF [NOT] EXISTS): safe on databases that ran an earlier local draft of these changes.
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
ALTER TABLE "item_receipts" ADD COLUMN IF NOT EXISTS "replacement_for_return_id" uuid;--> statement-breakpoint
ALTER TABLE "credit_notes" ADD COLUMN IF NOT EXISTS "material_return_id" uuid;--> statement-breakpoint
ALTER TABLE "credit_notes" ADD COLUMN IF NOT EXISTS "loss_for_wo_id" uuid;--> statement-breakpoint
ALTER TABLE "debit_notes" ADD COLUMN IF NOT EXISTS "material_return_id" uuid;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reject_scraps_scrap_type_id_scrap_types_id_fk') THEN ALTER TABLE "reject_scraps" ADD CONSTRAINT "reject_scraps_scrap_type_id_scrap_types_id_fk" FOREIGN KEY ("scrap_type_id") REFERENCES "public"."scrap_types"("id") ON DELETE no action ON UPDATE no action; END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reject_scraps_scrap_ledger_id_scrap_ledger_id_fk') THEN ALTER TABLE "reject_scraps" ADD CONSTRAINT "reject_scraps_scrap_ledger_id_scrap_ledger_id_fk" FOREIGN KEY ("scrap_ledger_id") REFERENCES "public"."scrap_ledger"("id") ON DELETE no action ON UPDATE no action; END IF; END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reject_scraps_gr_item_idx" ON "reject_scraps" USING btree ("gr_item_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reject_scraps_receipt_line_idx" ON "reject_scraps" USING btree ("receipt_line_id");--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'credit_notes_material_return_id_material_returns_id_fk') THEN ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_material_return_id_material_returns_id_fk" FOREIGN KEY ("material_return_id") REFERENCES "public"."material_returns"("id") ON DELETE no action ON UPDATE no action; END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'credit_notes_loss_for_wo_id_work_orders_id_fk') THEN ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_loss_for_wo_id_work_orders_id_fk" FOREIGN KEY ("loss_for_wo_id") REFERENCES "public"."work_orders"("id") ON DELETE no action ON UPDATE no action; END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'debit_notes_material_return_id_material_returns_id_fk') THEN ALTER TABLE "debit_notes" ADD CONSTRAINT "debit_notes_material_return_id_material_returns_id_fk" FOREIGN KEY ("material_return_id") REFERENCES "public"."material_returns"("id") ON DELETE no action ON UPDATE no action; END IF; END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_receipts_replacement_idx" ON "item_receipts" USING btree ("replacement_for_return_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "credit_notes_material_return_idx" ON "credit_notes" USING btree ("material_return_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "credit_notes_loss_wo_idx" ON "credit_notes" USING btree ("loss_for_wo_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "debit_notes_material_return_idx" ON "debit_notes" USING btree ("material_return_id");--> statement-breakpoint
ALTER TABLE "attendance" DROP COLUMN IF EXISTS "in_lat";--> statement-breakpoint
ALTER TABLE "attendance" DROP COLUMN IF EXISTS "in_lng";--> statement-breakpoint
ALTER TABLE "attendance" DROP COLUMN IF EXISTS "in_accuracy_m";--> statement-breakpoint
ALTER TABLE "attendance" DROP COLUMN IF EXISTS "out_lat";--> statement-breakpoint
ALTER TABLE "attendance" DROP COLUMN IF EXISTS "out_lng";--> statement-breakpoint
ALTER TABLE "attendance" DROP COLUMN IF EXISTS "out_accuracy_m";