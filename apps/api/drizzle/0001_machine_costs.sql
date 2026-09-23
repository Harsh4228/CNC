DO $$ BEGIN
 CREATE TYPE "public"."cost_basis" AS ENUM('PER_HOUR', 'PER_KWH', 'PER_MONTH', 'PER_YEAR');
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 CREATE TYPE "public"."cost_head_category" AS ENUM('ENERGY', 'MAINTENANCE', 'LUBRICATION', 'CONSUMABLE', 'LABOUR', 'OVERHEAD', 'INSURANCE', 'OTHER');
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 CREATE TYPE "public"."machine_control_type" AS ENUM('CNC', 'CONVENTIONAL', 'SEMI_AUTOMATIC', 'MANUAL');
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 CREATE TYPE "public"."piece_status" AS ENUM('UNPROCESSED', 'IN_PROCESS', 'OK', 'REJECTED', 'SCRAPPED');
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
ALTER TYPE "machine_type" ADD VALUE 'HMC';--> statement-breakpoint
ALTER TYPE "machine_type" ADD VALUE 'TURNING_CENTER';--> statement-breakpoint
ALTER TYPE "machine_type" ADD VALUE 'TURN_MILL';--> statement-breakpoint
ALTER TYPE "machine_type" ADD VALUE 'MILLING';--> statement-breakpoint
ALTER TYPE "machine_type" ADD VALUE 'BORING';--> statement-breakpoint
ALTER TYPE "machine_type" ADD VALUE 'TAPPING';--> statement-breakpoint
ALTER TYPE "machine_type" ADD VALUE 'WIRE_CUT';--> statement-breakpoint
ALTER TYPE "machine_type" ADD VALUE 'SAWING';--> statement-breakpoint
ALTER TYPE "wo_status" ADD VALUE 'ON_HOLD';--> statement-breakpoint
ALTER TYPE "fg_status" ADD VALUE 'ON_HOLD';--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cost_heads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(50) NOT NULL,
	"name" varchar(255) NOT NULL,
	"category" "cost_head_category" NOT NULL,
	"basis" "cost_basis" NOT NULL,
	"default_amount" numeric(12, 2) DEFAULT '0' NOT NULL,
	"description" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "cost_heads_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "machine_costs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"machine_id" uuid NOT NULL,
	"cost_head_id" uuid NOT NULL,
	"amount" numeric(12, 2) DEFAULT '0' NOT NULL,
	"notes" text,
	CONSTRAINT "machine_costs_machine_cost_head_unique" UNIQUE("machine_id","cost_head_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lot_pieces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"piece_no" varchar(80) NOT NULL,
	"lot_id" uuid NOT NULL,
	"sequence" integer NOT NULL,
	"status" "piece_status" DEFAULT 'UNPROCESSED' NOT NULL,
	"job_card_id" uuid,
	"processed_by" uuid,
	"machine_id" uuid,
	"processed_at" timestamp,
	"reject_reason" varchar(100),
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "lot_pieces_piece_no_unique" UNIQUE("piece_no")
);
--> statement-breakpoint
ALTER TABLE "machines" ADD COLUMN "control_type" "machine_control_type" DEFAULT 'CNC' NOT NULL;--> statement-breakpoint
ALTER TABLE "machines" ADD COLUMN "controller_make" varchar(100);--> statement-breakpoint
ALTER TABLE "machines" ADD COLUMN "shifts_per_day" integer;--> statement-breakpoint
ALTER TABLE "machines" ADD COLUMN "working_days_per_month" integer;--> statement-breakpoint
ALTER TABLE "machines" ADD COLUMN "installation_date" timestamp;--> statement-breakpoint
ALTER TABLE "machines" ADD COLUMN "number_of_axes" integer;--> statement-breakpoint
ALTER TABLE "machines" ADD COLUMN "spindle_max_rpm" integer;--> statement-breakpoint
ALTER TABLE "machines" ADD COLUMN "spindle_power_kw" numeric(8, 2);--> statement-breakpoint
ALTER TABLE "machines" ADD COLUMN "tool_magazine_capacity" integer;--> statement-breakpoint
ALTER TABLE "machines" ADD COLUMN "x_travel_mm" numeric(10, 2);--> statement-breakpoint
ALTER TABLE "machines" ADD COLUMN "y_travel_mm" numeric(10, 2);--> statement-breakpoint
ALTER TABLE "machines" ADD COLUMN "z_travel_mm" numeric(10, 2);--> statement-breakpoint
ALTER TABLE "machines" ADD COLUMN "table_size" varchar(100);--> statement-breakpoint
ALTER TABLE "machines" ADD COLUMN "max_job_weight_kg" numeric(10, 2);--> statement-breakpoint
ALTER TABLE "machines" ADD COLUMN "max_turning_dia_mm" numeric(10, 2);--> statement-breakpoint
ALTER TABLE "machines" ADD COLUMN "purchase_cost" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "machines" ADD COLUMN "installation_cost" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "machines" ADD COLUMN "useful_life_years" integer;--> statement-breakpoint
ALTER TABLE "machines" ADD COLUMN "salvage_value" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "machines" ADD COLUMN "avg_load_percent" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "machines" ADD COLUMN "hourly_rate" numeric(10, 2);--> statement-breakpoint
ALTER TABLE "machines" ADD COLUMN "notes" text;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "machine_costs" ADD CONSTRAINT "machine_costs_machine_id_machines_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."machines"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "machine_costs" ADD CONSTRAINT "machine_costs_cost_head_id_cost_heads_id_fk" FOREIGN KEY ("cost_head_id") REFERENCES "public"."cost_heads"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "lot_pieces" ADD CONSTRAINT "lot_pieces_lot_id_material_lots_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."material_lots"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
