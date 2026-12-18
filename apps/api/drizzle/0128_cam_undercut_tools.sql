ALTER TYPE "public"."cam_tool_kind" ADD VALUE 'T_SLOT_CUTTER';--> statement-breakpoint
ALTER TYPE "public"."cam_tool_kind" ADD VALUE 'DOVETAIL_CUTTER';--> statement-breakpoint
ALTER TABLE "cam_tool_specs" ADD COLUMN "neck_diameter_mm" numeric(8, 3);--> statement-breakpoint
ALTER TABLE "cam_tool_specs" ADD COLUMN "head_thickness_mm" numeric(8, 3);--> statement-breakpoint
ALTER TABLE "cam_tool_specs" ADD COLUMN "neck_length_mm" numeric(8, 2);--> statement-breakpoint
ALTER TABLE "cam_tool_specs" ADD COLUMN "flank_angle_deg" numeric(6, 2);