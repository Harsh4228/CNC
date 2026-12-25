CREATE TABLE "chat_quote_uploads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid NOT NULL,
	"kind" varchar(20) NOT NULL,
	"file_name" varchar(255) NOT NULL,
	"size_bytes" integer NOT NULL,
	"status" varchar(12) DEFAULT 'PENDING' NOT NULL,
	"expires_at" timestamp NOT NULL,
	"file_id" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"done_at" timestamp
);
--> statement-breakpoint
ALTER TABLE "chat_quote_uploads" ADD CONSTRAINT "chat_quote_uploads_request_id_chat_quote_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."chat_quote_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_quote_uploads" ADD CONSTRAINT "chat_quote_uploads_file_id_chat_quote_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."chat_quote_files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chat_quote_uploads_request_idx" ON "chat_quote_uploads" USING btree ("request_id");