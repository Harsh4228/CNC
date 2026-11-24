ALTER TABLE "purchase_rfq_lines" ADD COLUMN "line_no" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "credit_note_items" ADD COLUMN "line_no" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "debit_note_items" ADD COLUMN "line_no" integer DEFAULT 0 NOT NULL;