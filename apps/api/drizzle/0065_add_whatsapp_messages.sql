CREATE TABLE "whatsapp_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event" varchar(40) NOT NULL,
	"to_phone" varchar(20) NOT NULL,
	"template" varchar(100) NOT NULL,
	"params" jsonb,
	"status" varchar(10) DEFAULT 'QUEUED' NOT NULL,
	"provider_message_id" varchar(120),
	"error" varchar(500),
	"dedupe_key" varchar(200) NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"sent_at" timestamp,
	CONSTRAINT "whatsapp_messages_dedupe_key_unique" UNIQUE("dedupe_key")
);
--> statement-breakpoint
CREATE INDEX "whatsapp_messages_created_idx" ON "whatsapp_messages" USING btree ("created_at");