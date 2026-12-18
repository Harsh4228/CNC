CREATE TYPE "public"."cam_machine_coord" AS ENUM('NEGATIVE', 'POSITIVE');--> statement-breakpoint
CREATE TYPE "public"."cam_machine_rotary" AS ENUM('NONE', 'A', 'B', 'AB');--> statement-breakpoint
CREATE TABLE "cam_machines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(150) NOT NULL,
	"control" varchar(20) NOT NULL,
	"travel_x" numeric(8, 1) NOT NULL,
	"travel_y" numeric(8, 1) NOT NULL,
	"travel_z" numeric(8, 1) NOT NULL,
	"coord_sign" "cam_machine_coord" DEFAULT 'NEGATIVE' NOT NULL,
	"max_rpm" integer NOT NULL,
	"max_feed" integer NOT NULL,
	"rapid_rate" integer NOT NULL,
	"tool_change_sec" numeric(5, 1) DEFAULT '6' NOT NULL,
	"tool_pockets" integer NOT NULL,
	"rotary" "cam_machine_rotary" DEFAULT 'NONE' NOT NULL,
	"machine_type" varchar(30),
	"notes" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "cam_machines_name_unique" UNIQUE("name")
);
