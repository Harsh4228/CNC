-- v2 drawing extraction pipeline: one row per AI reading (providers, models, prompt versions, both answers,
-- final result, review flags, limits per size); the extraction points at its run; review flags per dimension.
-- Idempotent (the local DB is built with db:push).
CREATE TABLE IF NOT EXISTS "drawing_extraction_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"revision_id" uuid,
	"file_name" varchar(200),
	"pipeline" varchar(10) DEFAULT 'v2' NOT NULL,
	"status" varchar(20) NOT NULL,
	"extract_provider" varchar(20) NOT NULL,
	"extract_model" varchar(100) NOT NULL,
	"extract_prompt_version" varchar(100) NOT NULL,
	"verify_provider" varchar(20),
	"verify_model" varchar(100),
	"verify_prompt_version" varchar(100),
	"calls" jsonb,
	"draft_result" jsonb,
	"verified_result" jsonb,
	"final_result" jsonb,
	"flags_by_balloon" jsonb,
	"run_flags" jsonb,
	"computed_limits" jsonb,
	"flagged_count" integer DEFAULT 0 NOT NULL,
	"duration_ms" integer,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "drawing_extraction_runs" ADD CONSTRAINT "drawing_extraction_runs_revision_id_drawing_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."drawing_revisions"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "run_id" uuid;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "drawing_extractions" ADD CONSTRAINT "drawing_extractions_run_id_drawing_extraction_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."drawing_extraction_runs"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "review_flags" jsonb;
