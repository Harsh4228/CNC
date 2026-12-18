CREATE TABLE "cam_model_edits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"revision_id" uuid NOT NULL,
	"stock" jsonb,
	"features" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"fixtures" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cam_model_edits" ADD CONSTRAINT "cam_model_edits_revision_id_drawing_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."drawing_revisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cam_model_edits" ADD CONSTRAINT "cam_model_edits_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cam_model_edits_rev_idx" ON "cam_model_edits" USING btree ("revision_id");--> statement-breakpoint
CREATE INDEX "cam_model_edits_updated_idx" ON "cam_model_edits" USING btree ("updated_at");