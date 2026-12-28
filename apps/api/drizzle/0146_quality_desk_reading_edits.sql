CREATE TABLE "piece_measurement_edits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"measurement_id" uuid,
	"piece_id" uuid NOT NULL,
	"job_card_id" uuid,
	"dimension_id" uuid,
	"characteristic" varchar(200) NOT NULL,
	"stage" varchar(8) NOT NULL,
	"old_measured" numeric(14, 6),
	"old_text" varchar(50),
	"old_result" "param_result",
	"new_measured" numeric(14, 6),
	"new_text" varchar(50),
	"new_result" "param_result",
	"reason" varchar(200) NOT NULL,
	"edited_by" uuid,
	"edited_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "piece_measurement_edits" ADD CONSTRAINT "piece_measurement_edits_measurement_id_piece_measurements_id_fk" FOREIGN KEY ("measurement_id") REFERENCES "public"."piece_measurements"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "piece_measurement_edits" ADD CONSTRAINT "piece_measurement_edits_piece_id_production_pieces_id_fk" FOREIGN KEY ("piece_id") REFERENCES "public"."production_pieces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "piece_measurement_edits" ADD CONSTRAINT "piece_measurement_edits_job_card_id_job_cards_id_fk" FOREIGN KEY ("job_card_id") REFERENCES "public"."job_cards"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "piece_measurement_edits" ADD CONSTRAINT "piece_measurement_edits_dimension_id_drawing_dimensions_id_fk" FOREIGN KEY ("dimension_id") REFERENCES "public"."drawing_dimensions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "piece_measurement_edits" ADD CONSTRAINT "piece_measurement_edits_edited_by_users_id_fk" FOREIGN KEY ("edited_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "piece_measurement_edits_piece_idx" ON "piece_measurement_edits" USING btree ("piece_id","edited_at");