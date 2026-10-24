CREATE TYPE "public"."break_type" AS ENUM('LUNCH', 'TEA', 'WASHROOM', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."handover_kind" AS ENUM('OPERATOR_CHANGE', 'SHIFT_CHANGE', 'LATE_START');--> statement-breakpoint
ALTER TYPE "public"."downtime_reason" ADD VALUE 'LUNCH_BREAK';--> statement-breakpoint
ALTER TYPE "public"."downtime_reason" ADD VALUE 'URGENT_JOB';--> statement-breakpoint
ALTER TYPE "public"."downtime_reason" ADD VALUE 'P1_LOT';--> statement-breakpoint
CREATE TABLE "operator_breaks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"operator_id" uuid NOT NULL,
	"machine_id" uuid,
	"shift_id" uuid,
	"task_id" uuid,
	"break_type" "break_type" NOT NULL,
	"started_at" timestamp NOT NULL,
	"ended_at" timestamp,
	"machine_running" boolean DEFAULT true NOT NULL,
	"stop_reason" "downtime_reason",
	"notes" text,
	"recorded_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shift_handovers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "handover_kind" NOT NULL,
	"machine_id" uuid NOT NULL,
	"task_id" uuid,
	"from_operator_id" uuid,
	"to_operator_id" uuid NOT NULL,
	"ended_at" timestamp,
	"started_at" timestamp NOT NULL,
	"mid_cycle" boolean DEFAULT false NOT NULL,
	"notes" text,
	"recorded_by" uuid,
	"notified_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "shifts" ADD COLUMN "break_start" time;--> statement-breakpoint
ALTER TABLE "shifts" ADD COLUMN "break_end" time;--> statement-breakpoint
ALTER TABLE "operator_breaks" ADD CONSTRAINT "operator_breaks_operator_id_employees_id_fk" FOREIGN KEY ("operator_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operator_breaks" ADD CONSTRAINT "operator_breaks_machine_id_machines_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."machines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operator_breaks" ADD CONSTRAINT "operator_breaks_shift_id_shifts_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."shifts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_handovers" ADD CONSTRAINT "shift_handovers_machine_id_machines_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."machines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_handovers" ADD CONSTRAINT "shift_handovers_from_operator_id_employees_id_fk" FOREIGN KEY ("from_operator_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_handovers" ADD CONSTRAINT "shift_handovers_to_operator_id_employees_id_fk" FOREIGN KEY ("to_operator_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "operator_breaks_operator_idx" ON "operator_breaks" USING btree ("operator_id","started_at");--> statement-breakpoint
CREATE INDEX "operator_breaks_machine_idx" ON "operator_breaks" USING btree ("machine_id","started_at");--> statement-breakpoint
CREATE INDEX "operator_breaks_open_idx" ON "operator_breaks" USING btree ("operator_id") WHERE "operator_breaks"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "shift_handovers_machine_idx" ON "shift_handovers" USING btree ("machine_id","started_at");--> statement-breakpoint
CREATE INDEX "shift_handovers_to_idx" ON "shift_handovers" USING btree ("to_operator_id","started_at");--> statement-breakpoint
CREATE INDEX "shift_handovers_from_idx" ON "shift_handovers" USING btree ("from_operator_id","ended_at");