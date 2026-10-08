CREATE TYPE "public"."activity_type" AS ENUM('SETUP', 'FIRST_PIECE', 'LOADING', 'CYCLE', 'UNLOADING', 'INSPECTION', 'DEBURRING', 'TOOL_CHANGE', 'WAITING', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."piece_op_status" AS ENUM('IN_PROCESS', 'OK', 'REJECTED', 'REWORK');--> statement-breakpoint
CREATE TYPE "public"."piece_track_status" AS ENUM('IN_PROCESS', 'OK', 'REJECTED', 'REWORK', 'SCRAPPED');--> statement-breakpoint
CREATE TYPE "public"."production_lot_status" AS ENUM('OPEN', 'IN_PROCESS', 'COMPLETED', 'ON_HOLD');--> statement-breakpoint
CREATE TABLE "job_time_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_card_id" uuid NOT NULL,
	"lot_id" uuid,
	"piece_id" uuid,
	"operator_id" uuid,
	"machine_id" uuid,
	"shift_id" uuid,
	"activity" "activity_type" NOT NULL,
	"started_at" timestamp NOT NULL,
	"ended_at" timestamp,
	"duration_sec" numeric(10, 1),
	"end_reason" varchar(20),
	"notes" text
);
--> statement-breakpoint
CREATE TABLE "piece_measurements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"piece_id" uuid NOT NULL,
	"job_card_id" uuid,
	"inspection_id" uuid,
	"dimension_id" uuid,
	"balloon_no" varchar(10),
	"characteristic" varchar(200) NOT NULL,
	"nominal" varchar(100),
	"lower_limit" numeric(14, 6),
	"upper_limit" numeric(14, 6),
	"measured" numeric(14, 6),
	"measured_text" varchar(50),
	"result" "param_result",
	"unit" varchar(20),
	"instrument" varchar(100),
	"source" varchar(10) DEFAULT 'MANUAL' NOT NULL,
	"measured_by" uuid,
	"measured_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "piece_operations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"piece_id" uuid NOT NULL,
	"job_card_id" uuid NOT NULL,
	"status" "piece_op_status" DEFAULT 'IN_PROCESS' NOT NULL,
	"operator_id" uuid,
	"machine_id" uuid,
	"started_at" timestamp DEFAULT now() NOT NULL,
	"completed_at" timestamp,
	"reject_reason" varchar(100),
	"notes" text
);
--> statement-breakpoint
CREATE TABLE "production_lots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lot_no" varchar(50) NOT NULL,
	"wo_id" uuid NOT NULL,
	"material_lot_id" uuid,
	"qty" integer NOT NULL,
	"status" "production_lot_status" DEFAULT 'OPEN' NOT NULL,
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "production_lots_lot_no_unique" UNIQUE("lot_no")
);
--> statement-breakpoint
CREATE TABLE "production_pieces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lot_id" uuid NOT NULL,
	"piece_no" integer NOT NULL,
	"serial_no" varchar(70) NOT NULL,
	"status" "piece_track_status" DEFAULT 'IN_PROCESS' NOT NULL,
	"inspection_result" varchar(10),
	"reject_reason" varchar(100),
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "production_pieces_serial_no_unique" UNIQUE("serial_no")
);
--> statement-breakpoint
ALTER TABLE "job_time_logs" ADD CONSTRAINT "job_time_logs_job_card_id_job_cards_id_fk" FOREIGN KEY ("job_card_id") REFERENCES "public"."job_cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_time_logs" ADD CONSTRAINT "job_time_logs_lot_id_production_lots_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."production_lots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_time_logs" ADD CONSTRAINT "job_time_logs_piece_id_production_pieces_id_fk" FOREIGN KEY ("piece_id") REFERENCES "public"."production_pieces"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_time_logs" ADD CONSTRAINT "job_time_logs_operator_id_employees_id_fk" FOREIGN KEY ("operator_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_time_logs" ADD CONSTRAINT "job_time_logs_machine_id_machines_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."machines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_time_logs" ADD CONSTRAINT "job_time_logs_shift_id_shifts_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."shifts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "piece_measurements" ADD CONSTRAINT "piece_measurements_piece_id_production_pieces_id_fk" FOREIGN KEY ("piece_id") REFERENCES "public"."production_pieces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "piece_measurements" ADD CONSTRAINT "piece_measurements_job_card_id_job_cards_id_fk" FOREIGN KEY ("job_card_id") REFERENCES "public"."job_cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "piece_measurements" ADD CONSTRAINT "piece_measurements_inspection_id_inspections_id_fk" FOREIGN KEY ("inspection_id") REFERENCES "public"."inspections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "piece_measurements" ADD CONSTRAINT "piece_measurements_dimension_id_drawing_dimensions_id_fk" FOREIGN KEY ("dimension_id") REFERENCES "public"."drawing_dimensions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "piece_operations" ADD CONSTRAINT "piece_operations_piece_id_production_pieces_id_fk" FOREIGN KEY ("piece_id") REFERENCES "public"."production_pieces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "piece_operations" ADD CONSTRAINT "piece_operations_job_card_id_job_cards_id_fk" FOREIGN KEY ("job_card_id") REFERENCES "public"."job_cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "piece_operations" ADD CONSTRAINT "piece_operations_operator_id_employees_id_fk" FOREIGN KEY ("operator_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "piece_operations" ADD CONSTRAINT "piece_operations_machine_id_machines_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."machines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_lots" ADD CONSTRAINT "production_lots_wo_id_work_orders_id_fk" FOREIGN KEY ("wo_id") REFERENCES "public"."work_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_lots" ADD CONSTRAINT "production_lots_material_lot_id_material_lots_id_fk" FOREIGN KEY ("material_lot_id") REFERENCES "public"."material_lots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_pieces" ADD CONSTRAINT "production_pieces_lot_id_production_lots_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."production_lots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "job_time_logs_job_idx" ON "job_time_logs" USING btree ("job_card_id");--> statement-breakpoint
CREATE INDEX "job_time_logs_piece_idx" ON "job_time_logs" USING btree ("piece_id");--> statement-breakpoint
CREATE INDEX "piece_measurements_piece_idx" ON "piece_measurements" USING btree ("piece_id");--> statement-breakpoint
CREATE UNIQUE INDEX "piece_operations_piece_job_uq" ON "piece_operations" USING btree ("piece_id","job_card_id");--> statement-breakpoint
CREATE INDEX "piece_operations_job_idx" ON "piece_operations" USING btree ("job_card_id");--> statement-breakpoint
CREATE INDEX "production_lots_wo_idx" ON "production_lots" USING btree ("wo_id");--> statement-breakpoint
CREATE UNIQUE INDEX "production_pieces_lot_piece_uq" ON "production_pieces" USING btree ("lot_id","piece_no");