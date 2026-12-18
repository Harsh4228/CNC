CREATE TYPE "public"."cam_tool_kind" AS ENUM('END_MILL', 'DRILL', 'TAP', 'REAMER', 'CHAMFER_MILL', 'FACE_MILL', 'TURN_INSERT', 'GROOVE', 'THREAD');--> statement-breakpoint
CREATE TABLE "cam_holders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(150) NOT NULL,
	"holder_type" varchar(60),
	"gauge_length_mm" numeric(8, 2),
	"diameter_mm" numeric(8, 2),
	"max_rpm" integer,
	"notes" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "cam_holders_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "cam_tool_specs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tool_id" uuid NOT NULL,
	"kind" "cam_tool_kind" NOT NULL,
	"diameter_mm" numeric(8, 3),
	"flutes" integer,
	"corner_radius_mm" numeric(8, 3),
	"tip_diameter_mm" numeric(8, 3),
	"stick_out_mm" numeric(8, 2),
	"holder_id" uuid,
	"tool_number" integer,
	"offset_number" integer,
	"cutting_data" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notes" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "cam_tool_specs_tool_id_unique" UNIQUE("tool_id")
);
--> statement-breakpoint
ALTER TABLE "cam_tool_specs" ADD CONSTRAINT "cam_tool_specs_tool_id_tools_id_fk" FOREIGN KEY ("tool_id") REFERENCES "public"."tools"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cam_tool_specs" ADD CONSTRAINT "cam_tool_specs_holder_id_cam_holders_id_fk" FOREIGN KEY ("holder_id") REFERENCES "public"."cam_holders"("id") ON DELETE no action ON UPDATE no action;