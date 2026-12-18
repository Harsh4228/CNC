ALTER TYPE "public"."cam_tool_kind" ADD VALUE 'T_SLOT_CUTTER';--> statement-breakpoint
ALTER TYPE "public"."cam_tool_kind" ADD VALUE 'DOVETAIL_CUTTER';--> statement-breakpoint
CREATE TABLE "cam_setup_positions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"setup_name" varchar(150) NOT NULL,
	"kind" varchar(12) DEFAULT 'TOMBSTONE' NOT NULL,
	"machine_id" uuid,
	"position_no" integer NOT NULL,
	"label" varchar(150) NOT NULL,
	"work_offset" varchar(3) NOT NULL,
	"zero_x" numeric(9, 3),
	"zero_y" numeric(9, 3),
	"zero_z" numeric(9, 3),
	"rotary_axis" varchar(1),
	"rotary_angle" numeric(7, 3),
	"notes" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cam_tool_specs" ADD COLUMN "neck_diameter_mm" numeric(8, 3);--> statement-breakpoint
ALTER TABLE "cam_tool_specs" ADD COLUMN "head_thickness_mm" numeric(8, 3);--> statement-breakpoint
ALTER TABLE "cam_tool_specs" ADD COLUMN "neck_length_mm" numeric(8, 2);--> statement-breakpoint
ALTER TABLE "cam_tool_specs" ADD COLUMN "flank_angle_deg" numeric(6, 2);--> statement-breakpoint
ALTER TABLE "cam_tool_specs" ADD COLUMN "used_minutes" numeric(10, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "cam_tool_specs" ADD COLUMN "used_reset_at" timestamp;--> statement-breakpoint
ALTER TABLE "cam_machines" ADD COLUMN "kinematics" jsonb;--> statement-breakpoint
ALTER TABLE "cam_setup_positions" ADD CONSTRAINT "cam_setup_positions_machine_id_cam_machines_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."cam_machines"("id") ON DELETE no action ON UPDATE no action;