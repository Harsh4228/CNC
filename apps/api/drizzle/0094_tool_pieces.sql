ALTER TABLE "tools" ADD COLUMN "on_machine_id" uuid;--> statement-breakpoint
ALTER TABLE "tools" ADD COLUMN "rejected_at" timestamp;--> statement-breakpoint
ALTER TABLE "tools" ADD COLUMN "rejected_reason" varchar(255);--> statement-breakpoint
ALTER TABLE "tools" ADD COLUMN "rejected_by" uuid;--> statement-breakpoint
ALTER TABLE "machine_tool_events" ADD COLUMN "new_tool_id" uuid;--> statement-breakpoint
ALTER TABLE "tools" ADD CONSTRAINT "tools_on_machine_id_machines_id_fk" FOREIGN KEY ("on_machine_id") REFERENCES "public"."machines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tools" ADD CONSTRAINT "tools_rejected_by_employees_id_fk" FOREIGN KEY ("rejected_by") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "machine_tool_events" ADD CONSTRAINT "machine_tool_events_new_tool_id_tools_id_fk" FOREIGN KEY ("new_tool_id") REFERENCES "public"."tools"("id") ON DELETE no action ON UPDATE no action;