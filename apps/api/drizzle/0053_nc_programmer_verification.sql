ALTER TABLE "nc_program_versions" ADD COLUMN "setup_plan_approved_by" uuid;--> statement-breakpoint
ALTER TABLE "nc_program_versions" ADD COLUMN "setup_plan_approved_at" timestamp;--> statement-breakpoint
ALTER TABLE "nc_program_versions" ADD COLUMN "simulation_checklist" jsonb;--> statement-breakpoint
ALTER TABLE "nc_program_versions" ADD COLUMN "simulation_machine_id" uuid;--> statement-breakpoint
ALTER TABLE "nc_program_versions" ADD COLUMN "simulation_code_hash" varchar(64);--> statement-breakpoint
ALTER TABLE "nc_program_versions" ADD COLUMN "code_updated_by" uuid;--> statement-breakpoint
ALTER TABLE "nc_program_versions" ADD COLUMN "trial_requested_at" timestamp;--> statement-breakpoint
ALTER TABLE "nc_program_versions" ADD COLUMN "trial_requested_by" uuid;--> statement-breakpoint
ALTER TABLE "nc_program_versions" ADD COLUMN "proven_by_task_id" uuid;