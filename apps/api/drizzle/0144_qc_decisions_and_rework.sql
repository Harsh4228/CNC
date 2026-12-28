CREATE TABLE "piece_decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"piece_id" uuid NOT NULL,
	"wo_id" uuid NOT NULL,
	"decision" varchar(10) NOT NULL,
	"from_job_card_id" uuid,
	"to_job_card_id" uuid,
	"reason" varchar(200),
	"notes" text,
	"ok_readings" integer DEFAULT 0 NOT NULL,
	"ng_readings" integer DEFAULT 0 NOT NULL,
	"ncr_no" varchar(50),
	"decided_by" uuid,
	"decided_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "piece_measurements" ADD COLUMN "stage" varchar(8) DEFAULT 'PROCESS' NOT NULL;--> statement-breakpoint
ALTER TABLE "piece_decisions" ADD CONSTRAINT "piece_decisions_piece_id_production_pieces_id_fk" FOREIGN KEY ("piece_id") REFERENCES "public"."production_pieces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "piece_decisions" ADD CONSTRAINT "piece_decisions_wo_id_work_orders_id_fk" FOREIGN KEY ("wo_id") REFERENCES "public"."work_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "piece_decisions" ADD CONSTRAINT "piece_decisions_from_job_card_id_job_cards_id_fk" FOREIGN KEY ("from_job_card_id") REFERENCES "public"."job_cards"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "piece_decisions" ADD CONSTRAINT "piece_decisions_to_job_card_id_job_cards_id_fk" FOREIGN KEY ("to_job_card_id") REFERENCES "public"."job_cards"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "piece_decisions" ADD CONSTRAINT "piece_decisions_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "piece_decisions_piece_idx" ON "piece_decisions" USING btree ("piece_id","decided_at");--> statement-breakpoint
CREATE INDEX "piece_decisions_wo_idx" ON "piece_decisions" USING btree ("wo_id");--> statement-breakpoint
-- Readings from an uploaded inspection report are the quality team's (the operator's tablet readings keep PROCESS)
UPDATE "piece_measurements" SET "stage" = 'FINAL' WHERE "source" = 'UPLOAD';
