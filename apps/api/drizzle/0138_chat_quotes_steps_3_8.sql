CREATE TABLE "chat_quote_charges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid NOT NULL,
	"kind" varchar(20) NOT NULL,
	"revision" integer NOT NULL,
	"amount_inr" numeric(12, 2) NOT NULL,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_usage" ADD COLUMN "ref" varchar(80);--> statement-breakpoint
ALTER TABLE "chat_quote_requests" ADD COLUMN "reading_status" varchar(12) DEFAULT 'NONE' NOT NULL;--> statement-breakpoint
ALTER TABLE "chat_quote_requests" ADD COLUMN "reading" jsonb;--> statement-breakpoint
ALTER TABLE "chat_quote_requests" ADD COLUMN "reading_error" text;--> statement-breakpoint
ALTER TABLE "chat_quote_requests" ADD COLUMN "drawing_approved_at" timestamp;--> statement-breakpoint
ALTER TABLE "chat_quote_requests" ADD COLUMN "drawing_approved_by" uuid;--> statement-breakpoint
ALTER TABLE "chat_quote_requests" ADD COLUMN "geometry" jsonb;--> statement-breakpoint
ALTER TABLE "chat_quote_requests" ADD COLUMN "plan_status" varchar(12) DEFAULT 'NONE' NOT NULL;--> statement-breakpoint
ALTER TABLE "chat_quote_requests" ADD COLUMN "plan" jsonb;--> statement-breakpoint
ALTER TABLE "chat_quote_requests" ADD COLUMN "plan_error" text;--> statement-breakpoint
ALTER TABLE "chat_quote_requests" ADD COLUMN "routing_approved_at" timestamp;--> statement-breakpoint
ALTER TABLE "chat_quote_requests" ADD COLUMN "routing_approved_by" uuid;--> statement-breakpoint
ALTER TABLE "chat_quote_requests" ADD COLUMN "status_before_question" varchar(20);--> statement-breakpoint
ALTER TABLE "chat_quote_requests" ADD COLUMN "files_removed_at" timestamp;--> statement-breakpoint
ALTER TABLE "chat_quote_charges" ADD CONSTRAINT "chat_quote_charges_request_id_chat_quote_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."chat_quote_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_quote_charges_once_idx" ON "chat_quote_charges" USING btree ("request_id","kind");--> statement-breakpoint
CREATE INDEX "chat_quote_charges_created_idx" ON "chat_quote_charges" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "ai_usage_ref_idx" ON "ai_usage" USING btree ("ref");