CREATE TABLE "insert_issues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"insert_id" uuid NOT NULL,
	"issued_to" uuid NOT NULL,
	"qty" integer NOT NULL,
	"issued_at" timestamp DEFAULT now() NOT NULL,
	"job_card_id" uuid,
	"notes" text,
	"good_returned" integer DEFAULT 0 NOT NULL,
	"scrap_returned" integer DEFAULT 0 NOT NULL,
	"returned_at" timestamp,
	"received_by" uuid,
	"return_notes" text,
	"created_by" uuid
);
--> statement-breakpoint
ALTER TABLE "cutting_inserts" ADD COLUMN "size" varchar(50);--> statement-breakpoint
ALTER TABLE "insert_issues" ADD CONSTRAINT "insert_issues_insert_id_cutting_inserts_id_fk" FOREIGN KEY ("insert_id") REFERENCES "public"."cutting_inserts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insert_issues" ADD CONSTRAINT "insert_issues_issued_to_employees_id_fk" FOREIGN KEY ("issued_to") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insert_issues" ADD CONSTRAINT "insert_issues_job_card_id_job_cards_id_fk" FOREIGN KEY ("job_card_id") REFERENCES "public"."job_cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insert_issues" ADD CONSTRAINT "insert_issues_received_by_employees_id_fk" FOREIGN KEY ("received_by") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "insert_issues_insert_idx" ON "insert_issues" USING btree ("insert_id","issued_at");--> statement-breakpoint
CREATE INDEX "insert_issues_person_idx" ON "insert_issues" USING btree ("issued_to");