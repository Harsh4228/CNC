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
ALTER TABLE "cam_setup_positions" ADD CONSTRAINT "cam_setup_positions_machine_id_cam_machines_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."cam_machines"("id") ON DELETE no action ON UPDATE no action;