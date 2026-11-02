CREATE TYPE "public"."material_request_status" AS ENUM('PENDING', 'ISSUED', 'REJECTED', 'CANCELLED');--> statement-breakpoint
CREATE TABLE "material_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_no" varchar(50) NOT NULL,
	"task_id" uuid,
	"job_card_id" uuid NOT NULL,
	"wo_id" uuid NOT NULL,
	"material_id" uuid NOT NULL,
	"qty_requested" numeric(12, 3) NOT NULL,
	"reason" varchar(30) NOT NULL,
	"notes" text,
	"status" "material_request_status" DEFAULT 'PENDING' NOT NULL,
	"requested_by" uuid,
	"requested_by_employee" uuid,
	"requested_at" timestamp DEFAULT now() NOT NULL,
	"issued_material_id" uuid,
	"qty_issued" numeric(12, 3),
	"issued_lot_id" uuid,
	"issue_id" uuid,
	"decided_by" uuid,
	"decided_at" timestamp,
	"decision_note" text,
	CONSTRAINT "material_requests_request_no_unique" UNIQUE("request_no")
);
--> statement-breakpoint
ALTER TABLE "material_requests" ADD CONSTRAINT "material_requests_task_id_lot_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."lot_tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_requests" ADD CONSTRAINT "material_requests_job_card_id_job_cards_id_fk" FOREIGN KEY ("job_card_id") REFERENCES "public"."job_cards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_requests" ADD CONSTRAINT "material_requests_wo_id_work_orders_id_fk" FOREIGN KEY ("wo_id") REFERENCES "public"."work_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_requests" ADD CONSTRAINT "material_requests_material_id_materials_id_fk" FOREIGN KEY ("material_id") REFERENCES "public"."materials"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_requests" ADD CONSTRAINT "material_requests_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_requests" ADD CONSTRAINT "material_requests_requested_by_employee_employees_id_fk" FOREIGN KEY ("requested_by_employee") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_requests" ADD CONSTRAINT "material_requests_issued_material_id_materials_id_fk" FOREIGN KEY ("issued_material_id") REFERENCES "public"."materials"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_requests" ADD CONSTRAINT "material_requests_issued_lot_id_material_lots_id_fk" FOREIGN KEY ("issued_lot_id") REFERENCES "public"."material_lots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_requests" ADD CONSTRAINT "material_requests_issue_id_material_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."material_issues"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_requests" ADD CONSTRAINT "material_requests_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "material_requests_status_idx" ON "material_requests" USING btree ("status","requested_at");--> statement-breakpoint
CREATE INDEX "material_requests_employee_idx" ON "material_requests" USING btree ("requested_by_employee");--> statement-breakpoint
CREATE INDEX "material_requests_task_idx" ON "material_requests" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "material_requests_job_card_idx" ON "material_requests" USING btree ("job_card_id");