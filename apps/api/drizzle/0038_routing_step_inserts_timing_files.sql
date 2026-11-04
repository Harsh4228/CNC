ALTER TABLE "routing_operations" ALTER COLUMN "cycle_time_min" SET DATA TYPE numeric(10, 4);--> statement-breakpoint
ALTER TABLE "operation_tools" ADD COLUMN "insert_id" uuid;--> statement-breakpoint
ALTER TABLE "routing_operations" ADD COLUMN "load_unload_time_min" numeric(10, 4);--> statement-breakpoint
ALTER TABLE "routing_operations" ADD COLUMN "qty_check_every" integer;--> statement-breakpoint
ALTER TABLE "routing_operations" ADD COLUMN "usual_batch" integer;--> statement-breakpoint
ALTER TABLE "routing_operations" ADD COLUMN "input_weight_kg" numeric(10, 3);--> statement-breakpoint
ALTER TABLE "routing_operations" ADD COLUMN "output_weight_kg" numeric(10, 3);--> statement-breakpoint
ALTER TABLE "routing_operations" ADD COLUMN "pocket_count" integer;--> statement-breakpoint
ALTER TABLE "routing_operations" ADD COLUMN "drawing_file" varchar(500);--> statement-breakpoint
ALTER TABLE "routing_operations" ADD COLUMN "setup_sheet_file" varchar(500);--> statement-breakpoint
ALTER TABLE "routing_operations" ADD COLUMN "fixture_photo_file" varchar(500);--> statement-breakpoint
ALTER TABLE "operation_tools" ADD CONSTRAINT "operation_tools_insert_id_cutting_inserts_id_fk" FOREIGN KEY ("insert_id") REFERENCES "public"."cutting_inserts"("id") ON DELETE no action ON UPDATE no action;