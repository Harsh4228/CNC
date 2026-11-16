ALTER TABLE "nc_program_versions"
  ADD COLUMN IF NOT EXISTS "setup_plan" jsonb,
  ADD COLUMN IF NOT EXISTS "simulation_status" varchar(10),
  ADD COLUMN IF NOT EXISTS "simulation_tool" varchar(20),
  ADD COLUMN IF NOT EXISTS "simulation_note" text,
  ADD COLUMN IF NOT EXISTS "simulation_screenshot_path" varchar(500),
  ADD COLUMN IF NOT EXISTS "simulation_verified_by" uuid,
  ADD COLUMN IF NOT EXISTS "simulation_verified_at" timestamp,
  ADD COLUMN IF NOT EXISTS "source" varchar(20);

ALTER TABLE "routing_operations"
  ADD COLUMN IF NOT EXISTS "dnc_program_no" varchar(100);

ALTER TABLE "job_cards"
  ADD COLUMN IF NOT EXISTS "nc_program_version_id" uuid;
