CREATE TABLE "item_workspace_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"item_id" uuid NOT NULL,
	"mode" varchar(10) DEFAULT 'OPEN' NOT NULL,
	"revision_id" uuid,
	"step" varchar(20),
	"state" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"notes" text,
	"sent_to_routing_at" timestamp,
	"sent_operation_count" integer,
	"updated_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "item_workspace_drafts" ADD CONSTRAINT "item_workspace_drafts_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "item_workspace_drafts_one_per_item" ON "item_workspace_drafts" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "item_workspace_drafts_revision_idx" ON "item_workspace_drafts" USING btree ("revision_id");