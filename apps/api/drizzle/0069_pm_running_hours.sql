ALTER TABLE "machine_pm_schedules" ADD COLUMN "basis" varchar(20) DEFAULT 'DAYS' NOT NULL;--> statement-breakpoint
ALTER TABLE "machine_pm_schedules" ADD COLUMN "frequency_hours" integer;--> statement-breakpoint
ALTER TABLE "machine_pm_schedules" ADD COLUMN "created_at" timestamp DEFAULT now() NOT NULL;