CREATE TABLE "chat_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"status" varchar(20) DEFAULT 'PENDING' NOT NULL,
	"pairing_secret_hash" varchar(100),
	"pairing_expires_at" timestamp,
	"mes_public_key" varchar(100) NOT NULL,
	"mes_private_key" text,
	"peer_public_key" varchar(100),
	"peer_url" varchar(300),
	"peer_company" varchar(100),
	"peer_company_name" varchar(255),
	"link_key" text,
	"confirm_code" varchar(6),
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"scanned_at" timestamp,
	"connected_at" timestamp,
	"connected_by" uuid,
	"revoked_at" timestamp,
	"revoked_by" uuid,
	"last_used_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "chat_quote_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid NOT NULL,
	"kind" varchar(20) NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"sent_at" timestamp,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp DEFAULT now() NOT NULL,
	"last_error" text
);
--> statement-breakpoint
CREATE TABLE "chat_quote_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid NOT NULL,
	"kind" varchar(20) NOT NULL,
	"file_name" varchar(255) NOT NULL,
	"file_path" varchar(500) NOT NULL,
	"size_bytes" integer NOT NULL,
	"sha256" varchar(64) NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chat_quote_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid NOT NULL,
	"direction" varchar(10) NOT NULL,
	"external_id" varchar(100),
	"author" varchar(255),
	"body" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chat_quote_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_no" varchar(50) NOT NULL,
	"link_id" uuid NOT NULL,
	"external_id" varchar(100) NOT NULL,
	"requested_by" varchar(150) NOT NULL,
	"requested_by_name" varchar(255),
	"customer_name" varchar(255) NOT NULL,
	"customer_id" uuid,
	"part_name" varchar(255) NOT NULL,
	"part_no" varchar(100),
	"material" varchar(255),
	"quantities" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"needed_by" date,
	"notes" text,
	"status" varchar(20) DEFAULT 'RECEIVED' NOT NULL,
	"quick_quote_id" uuid,
	"quote_revision" integer DEFAULT -1 NOT NULL,
	"pdf_path" varchar(500),
	"quoted_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "chat_quote_requests_request_no_unique" UNIQUE("request_no")
);
--> statement-breakpoint
ALTER TABLE "chat_quote_events" ADD CONSTRAINT "chat_quote_events_request_id_chat_quote_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."chat_quote_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_quote_files" ADD CONSTRAINT "chat_quote_files_request_id_chat_quote_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."chat_quote_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_quote_messages" ADD CONSTRAINT "chat_quote_messages_request_id_chat_quote_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."chat_quote_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_quote_requests" ADD CONSTRAINT "chat_quote_requests_link_id_chat_links_id_fk" FOREIGN KEY ("link_id") REFERENCES "public"."chat_links"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_quote_requests" ADD CONSTRAINT "chat_quote_requests_customer_id_vendors_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_quote_requests" ADD CONSTRAINT "chat_quote_requests_quick_quote_id_quick_quotes_id_fk" FOREIGN KEY ("quick_quote_id") REFERENCES "public"."quick_quotes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chat_links_status_idx" ON "chat_links" USING btree ("status");--> statement-breakpoint
CREATE INDEX "chat_quote_events_request_idx" ON "chat_quote_events" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX "chat_quote_events_pending_idx" ON "chat_quote_events" USING btree ("sent_at","next_attempt_at");--> statement-breakpoint
CREATE INDEX "chat_quote_files_request_idx" ON "chat_quote_files" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX "chat_quote_files_sha_idx" ON "chat_quote_files" USING btree ("sha256");--> statement-breakpoint
CREATE INDEX "chat_quote_messages_request_idx" ON "chat_quote_messages" USING btree ("request_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_quote_messages_external_idx" ON "chat_quote_messages" USING btree ("request_id","external_id");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_quote_requests_external_idx" ON "chat_quote_requests" USING btree ("link_id","external_id");--> statement-breakpoint
CREATE INDEX "chat_quote_requests_status_idx" ON "chat_quote_requests" USING btree ("status");--> statement-breakpoint
CREATE INDEX "chat_quote_requests_created_idx" ON "chat_quote_requests" USING btree ("created_at");