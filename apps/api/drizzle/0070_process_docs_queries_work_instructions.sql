CREATE TABLE "drawing_queries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"revision_id" uuid NOT NULL,
	"balloon_no" varchar(20),
	"question" text NOT NULL,
	"raised_by" uuid,
	"raised_at" timestamp DEFAULT now() NOT NULL,
	"answer" text,
	"answered_by" uuid,
	"answered_at" timestamp,
	"status" varchar(10) DEFAULT 'OPEN' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "work_instruction_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"work_instruction_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"status" varchar(12) DEFAULT 'DRAFT' NOT NULL,
	"setup_notes" text,
	"input_condition" text,
	"steps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"machine_settings" text,
	"safety_notes" text,
	"change_note" text,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp,
	"released_by" uuid,
	"released_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "work_instructions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"item_id" uuid NOT NULL,
	"routing_operation_id" uuid NOT NULL,
	"wi_no" varchar(120) NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "job_cards" ADD COLUMN "work_instruction_version_id" uuid;--> statement-breakpoint
ALTER TABLE "drawing_queries" ADD CONSTRAINT "drawing_queries_revision_id_drawing_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."drawing_revisions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_instruction_versions" ADD CONSTRAINT "work_instruction_versions_work_instruction_id_work_instructions_id_fk" FOREIGN KEY ("work_instruction_id") REFERENCES "public"."work_instructions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_instructions" ADD CONSTRAINT "work_instructions_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_instructions" ADD CONSTRAINT "work_instructions_routing_operation_id_routing_operations_id_fk" FOREIGN KEY ("routing_operation_id") REFERENCES "public"."routing_operations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "drawing_queries_revision_idx" ON "drawing_queries" USING btree ("revision_id");--> statement-breakpoint
CREATE INDEX "work_instruction_versions_wi_idx" ON "work_instruction_versions" USING btree ("work_instruction_id");--> statement-breakpoint
CREATE UNIQUE INDEX "work_instruction_versions_uq" ON "work_instruction_versions" USING btree ("work_instruction_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "work_instructions_step_uq" ON "work_instructions" USING btree ("routing_operation_id");--> statement-breakpoint
CREATE INDEX "work_instructions_item_idx" ON "work_instructions" USING btree ("item_id");