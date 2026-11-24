CREATE TYPE "public"."salary_run_status" AS ENUM('DRAFT', 'FINAL');--> statement-breakpoint
CREATE TYPE "public"."wage_type" AS ENUM('MONTHLY', 'DAILY');--> statement-breakpoint
CREATE TABLE "employee_pay" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid NOT NULL,
	"wage_type" "wage_type" DEFAULT 'MONTHLY' NOT NULL,
	"wage_amount" numeric(12, 2) NOT NULL,
	"ot_rate_per_hour" numeric(10, 2),
	"pf_applicable" boolean DEFAULT false NOT NULL,
	"esi_applicable" boolean DEFAULT false NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "employee_pay_employee_id_unique" UNIQUE("employee_id")
);
--> statement-breakpoint
CREATE TABLE "salary_run_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"wage_type" "wage_type" NOT NULL,
	"wage_amount" numeric(12, 2) DEFAULT '0' NOT NULL,
	"days_in_month" integer NOT NULL,
	"paid_days" numeric(5, 1) NOT NULL,
	"days_worked" numeric(5, 1) NOT NULL,
	"absent_days" numeric(5, 1) DEFAULT '0' NOT NULL,
	"ot_hours" numeric(7, 2) DEFAULT '0' NOT NULL,
	"ot_rate" numeric(12, 2) DEFAULT '0' NOT NULL,
	"basic_earned" numeric(12, 2) DEFAULT '0' NOT NULL,
	"ot_amount" numeric(12, 2) DEFAULT '0' NOT NULL,
	"incentive" numeric(12, 2) DEFAULT '0' NOT NULL,
	"other_addition" numeric(12, 2) DEFAULT '0' NOT NULL,
	"gross" numeric(12, 2) DEFAULT '0' NOT NULL,
	"pf" numeric(12, 2) DEFAULT '0' NOT NULL,
	"esi" numeric(12, 2) DEFAULT '0' NOT NULL,
	"advance" numeric(12, 2) DEFAULT '0' NOT NULL,
	"other_deduction" numeric(12, 2) DEFAULT '0' NOT NULL,
	"net_pay" numeric(12, 2) DEFAULT '0' NOT NULL,
	"notes" varchar(255)
);
--> statement-breakpoint
CREATE TABLE "salary_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"month" integer NOT NULL,
	"year" integer NOT NULL,
	"status" "salary_run_status" DEFAULT 'DRAFT' NOT NULL,
	"total_gross" numeric(14, 2) DEFAULT '0' NOT NULL,
	"total_net" numeric(14, 2) DEFAULT '0' NOT NULL,
	"created_by" uuid,
	"calculated_at" timestamp DEFAULT now() NOT NULL,
	"finalized_by" uuid,
	"finalized_at" timestamp
);
--> statement-breakpoint
ALTER TABLE "employee_pay" ADD CONSTRAINT "employee_pay_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_run_lines" ADD CONSTRAINT "salary_run_lines_run_id_salary_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."salary_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_run_lines" ADD CONSTRAINT "salary_run_lines_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "salary_run_lines_run_employee_uq" ON "salary_run_lines" USING btree ("run_id","employee_id");--> statement-breakpoint
CREATE INDEX "salary_run_lines_employee_idx" ON "salary_run_lines" USING btree ("employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "salary_runs_month_uq" ON "salary_runs" USING btree ("year","month");