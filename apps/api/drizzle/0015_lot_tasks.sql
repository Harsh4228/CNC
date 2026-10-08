-- Production tasks (docs/production-tasks.md): lot_tasks = pieces of one lot at one operation, on one machine,
-- by one operator. Piece operations and time logs point at their task; a work order may come from a Sales Order
-- line. Written to be safe to run again (IF NOT EXISTS / duplicate_object guards).
DO $$ BEGIN
 CREATE TYPE "public"."first_off_status" AS ENUM('NOT_REQUIRED', 'PENDING', 'REQUESTED', 'APPROVED', 'REJECTED', 'OVERRIDDEN', 'REUSED');
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 CREATE TYPE "public"."lot_task_status" AS ENUM('OPEN', 'ASSIGNED', 'IN_PROGRESS', 'PAUSED', 'DONE', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
ALTER TYPE "public"."piece_op_status" ADD VALUE IF NOT EXISTS 'QUEUED';--> statement-breakpoint
ALTER TYPE "public"."piece_op_status" ADD VALUE IF NOT EXISTS 'AT_VENDOR';--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lot_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_no" varchar(50) NOT NULL,
	"wo_id" uuid NOT NULL,
	"job_card_id" uuid NOT NULL,
	"lot_id" uuid NOT NULL,
	"sequence" integer NOT NULL,
	"machine_id" uuid,
	"operator_id" uuid,
	"queue_rank" integer DEFAULT 0 NOT NULL,
	"status" "lot_task_status" DEFAULT 'OPEN' NOT NULL,
	"planned_qty" integer DEFAULT 0 NOT NULL,
	"qty_ok" integer DEFAULT 0 NOT NULL,
	"qty_rejected" integer DEFAULT 0 NOT NULL,
	"qty_rework" integer DEFAULT 0 NOT NULL,
	"assigned_by" uuid,
	"assigned_at" timestamp,
	"first_off_status" "first_off_status" DEFAULT 'PENDING' NOT NULL,
	"first_off_piece_id" uuid,
	"first_off_requested_at" timestamp,
	"first_off_by" uuid,
	"first_off_at" timestamp,
	"first_off_note" text,
	"first_off_reused_from" uuid,
	"started_at" timestamp,
	"completed_at" timestamp,
	"is_external" boolean DEFAULT false NOT NULL,
	"vendor_id" uuid,
	"challan_no" varchar(100),
	"sent_at" timestamp,
	"sent_qty" integer DEFAULT 0 NOT NULL,
	"expected_return" timestamp,
	"received_at" timestamp,
	"notes" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "lot_tasks_task_no_unique" UNIQUE("task_no")
);
--> statement-breakpoint
ALTER TABLE "work_orders" ADD COLUMN IF NOT EXISTS "so_item_id" uuid;--> statement-breakpoint
ALTER TABLE "job_time_logs" ADD COLUMN IF NOT EXISTS "task_id" uuid;--> statement-breakpoint
ALTER TABLE "piece_operations" ADD COLUMN IF NOT EXISTS "task_id" uuid;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "lot_tasks" ADD CONSTRAINT "lot_tasks_wo_id_work_orders_id_fk" FOREIGN KEY ("wo_id") REFERENCES "public"."work_orders"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "lot_tasks" ADD CONSTRAINT "lot_tasks_job_card_id_job_cards_id_fk" FOREIGN KEY ("job_card_id") REFERENCES "public"."job_cards"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "lot_tasks" ADD CONSTRAINT "lot_tasks_lot_id_production_lots_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."production_lots"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "lot_tasks" ADD CONSTRAINT "lot_tasks_machine_id_machines_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."machines"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "lot_tasks" ADD CONSTRAINT "lot_tasks_operator_id_employees_id_fk" FOREIGN KEY ("operator_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "lot_tasks" ADD CONSTRAINT "lot_tasks_first_off_piece_id_production_pieces_id_fk" FOREIGN KEY ("first_off_piece_id") REFERENCES "public"."production_pieces"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "lot_tasks" ADD CONSTRAINT "lot_tasks_first_off_by_users_id_fk" FOREIGN KEY ("first_off_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "lot_tasks" ADD CONSTRAINT "lot_tasks_first_off_reused_from_lot_tasks_id_fk" FOREIGN KEY ("first_off_reused_from") REFERENCES "public"."lot_tasks"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "lot_tasks" ADD CONSTRAINT "lot_tasks_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lot_tasks_wo_idx" ON "lot_tasks" USING btree ("wo_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lot_tasks_job_idx" ON "lot_tasks" USING btree ("job_card_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lot_tasks_machine_idx" ON "lot_tasks" USING btree ("machine_id","status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lot_tasks_status_idx" ON "lot_tasks" USING btree ("status");--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_so_item_id_so_items_id_fk" FOREIGN KEY ("so_item_id") REFERENCES "public"."so_items"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "job_time_logs" ADD CONSTRAINT "job_time_logs_task_id_lot_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."lot_tasks"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "piece_operations" ADD CONSTRAINT "piece_operations_task_id_lot_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."lot_tasks"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "job_time_logs_task_idx" ON "job_time_logs" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "piece_operations_task_idx" ON "piece_operations" USING btree ("task_id");
