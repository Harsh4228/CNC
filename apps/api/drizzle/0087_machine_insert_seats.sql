CREATE TABLE "machine_insert_seats" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"machine_id" uuid NOT NULL,
	"tool_id" uuid NOT NULL,
	"pocket" varchar(20) DEFAULT '' NOT NULL,
	"seat_no" integer DEFAULT 1 NOT NULL,
	"insert_id" uuid NOT NULL,
	"corners_total" integer NOT NULL,
	"corners_used" integer DEFAULT 1 NOT NULL,
	"fitted_at" timestamp DEFAULT now() NOT NULL,
	"fitted_by" uuid,
	"removed_at" timestamp,
	"removed_reason" varchar(20)
);
--> statement-breakpoint
CREATE TABLE "machine_tool_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"type" varchar(10) NOT NULL,
	"machine_id" uuid NOT NULL,
	"task_id" uuid,
	"tool_id" uuid NOT NULL,
	"pocket" varchar(20) DEFAULT '' NOT NULL,
	"seat_no" integer,
	"insert_id" uuid,
	"seat_id" uuid,
	"corners_used_after" integer,
	"new_from_stock" integer DEFAULT 0 NOT NULL,
	"reason" text,
	"employee_id" uuid,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "machine_insert_seats" ADD CONSTRAINT "machine_insert_seats_machine_id_machines_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."machines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "machine_insert_seats" ADD CONSTRAINT "machine_insert_seats_tool_id_tools_id_fk" FOREIGN KEY ("tool_id") REFERENCES "public"."tools"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "machine_insert_seats" ADD CONSTRAINT "machine_insert_seats_insert_id_cutting_inserts_id_fk" FOREIGN KEY ("insert_id") REFERENCES "public"."cutting_inserts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "machine_insert_seats" ADD CONSTRAINT "machine_insert_seats_fitted_by_employees_id_fk" FOREIGN KEY ("fitted_by") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "machine_tool_events" ADD CONSTRAINT "machine_tool_events_machine_id_machines_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."machines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "machine_tool_events" ADD CONSTRAINT "machine_tool_events_task_id_lot_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."lot_tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "machine_tool_events" ADD CONSTRAINT "machine_tool_events_tool_id_tools_id_fk" FOREIGN KEY ("tool_id") REFERENCES "public"."tools"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "machine_tool_events" ADD CONSTRAINT "machine_tool_events_insert_id_cutting_inserts_id_fk" FOREIGN KEY ("insert_id") REFERENCES "public"."cutting_inserts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "machine_tool_events" ADD CONSTRAINT "machine_tool_events_seat_id_machine_insert_seats_id_fk" FOREIGN KEY ("seat_id") REFERENCES "public"."machine_insert_seats"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "machine_tool_events" ADD CONSTRAINT "machine_tool_events_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "machine_insert_seats_active_uq" ON "machine_insert_seats" USING btree ("machine_id","tool_id","pocket","seat_no") WHERE "machine_insert_seats"."removed_at" is null;--> statement-breakpoint
CREATE INDEX "machine_insert_seats_machine_idx" ON "machine_insert_seats" USING btree ("machine_id");--> statement-breakpoint
CREATE INDEX "machine_tool_events_machine_idx" ON "machine_tool_events" USING btree ("machine_id","created_at");--> statement-breakpoint
CREATE INDEX "machine_tool_events_task_idx" ON "machine_tool_events" USING btree ("task_id");