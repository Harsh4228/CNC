ALTER TABLE "cam_tool_specs" ADD COLUMN "used_minutes" numeric(10, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "cam_tool_specs" ADD COLUMN "used_reset_at" timestamp;