ALTER TABLE "routing_operations" ADD COLUMN IF NOT EXISTS "dnc_program_no" varchar(100);--> statement-breakpoint
ALTER TABLE "nc_program_versions" ADD COLUMN IF NOT EXISTS "setup_plan" jsonb;--> statement-breakpoint
ALTER TABLE "nc_program_versions" ADD COLUMN IF NOT EXISTS "simulation_status" varchar(10);--> statement-breakpoint
ALTER TABLE "nc_program_versions" ADD COLUMN IF NOT EXISTS "simulation_tool" varchar(20);--> statement-breakpoint
ALTER TABLE "nc_program_versions" ADD COLUMN IF NOT EXISTS "simulation_note" text;--> statement-breakpoint
ALTER TABLE "nc_program_versions" ADD COLUMN IF NOT EXISTS "simulation_screenshot_path" varchar(500);--> statement-breakpoint
ALTER TABLE "nc_program_versions" ADD COLUMN IF NOT EXISTS "simulation_verified_by" uuid;--> statement-breakpoint
ALTER TABLE "nc_program_versions" ADD COLUMN IF NOT EXISTS "simulation_verified_at" timestamp;--> statement-breakpoint
ALTER TABLE "nc_program_versions" ADD COLUMN IF NOT EXISTS "source" varchar(20);--> statement-breakpoint
ALTER TABLE "job_cards" ADD COLUMN IF NOT EXISTS "nc_program_version_id" uuid;
