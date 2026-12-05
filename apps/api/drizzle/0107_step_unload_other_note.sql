ALTER TABLE "routing_operations" ADD COLUMN "unload_time_min" numeric(10, 4);--> statement-breakpoint
ALTER TABLE "routing_operations" ADD COLUMN "other_cost_note" varchar(255);