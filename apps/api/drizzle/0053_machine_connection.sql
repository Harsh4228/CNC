CREATE TYPE "public"."machine_signal_state" AS ENUM('RUNNING', 'IDLE', 'ALARM', 'OFF');--> statement-breakpoint
ALTER TYPE "public"."downtime_reason" ADD VALUE 'NOT_GIVEN';--> statement-breakpoint
CREATE TABLE "machine_state_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"machine_id" uuid NOT NULL,
	"state" "machine_signal_state" NOT NULL,
	"started_at" timestamp NOT NULL,
	"ended_at" timestamp,
	"spindle_on" boolean DEFAULT false NOT NULL,
	"alarm_code" varchar(50),
	"alarm_text" varchar(255),
	"part_count_start" integer,
	"part_count_end" integer,
	"downtime_log_id" uuid,
	"maintenance_ticket_id" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "machines" ADD COLUMN "connector_key_hash" varchar(64);--> statement-breakpoint
ALTER TABLE "machines" ADD COLUMN "last_signal_at" timestamp;--> statement-breakpoint
ALTER TABLE "machine_state_logs" ADD CONSTRAINT "machine_state_logs_machine_id_machines_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."machines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "machine_state_logs" ADD CONSTRAINT "machine_state_logs_downtime_log_id_downtime_logs_id_fk" FOREIGN KEY ("downtime_log_id") REFERENCES "public"."downtime_logs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "machine_state_logs" ADD CONSTRAINT "machine_state_logs_maintenance_ticket_id_maintenance_tickets_id_fk" FOREIGN KEY ("maintenance_ticket_id") REFERENCES "public"."maintenance_tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "machine_state_logs_machine_open_idx" ON "machine_state_logs" USING btree ("machine_id") WHERE "machine_state_logs"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "machine_state_logs_machine_started_idx" ON "machine_state_logs" USING btree ("machine_id","started_at");--> statement-breakpoint
CREATE INDEX "machine_state_logs_downtime_idx" ON "machine_state_logs" USING btree ("downtime_log_id");--> statement-breakpoint
CREATE INDEX "machine_state_logs_ticket_idx" ON "machine_state_logs" USING btree ("maintenance_ticket_id");