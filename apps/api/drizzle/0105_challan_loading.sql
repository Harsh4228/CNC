ALTER TABLE "material_returns" ADD COLUMN "transport_name" varchar(100);--> statement-breakpoint
ALTER TABLE "material_returns" ADD COLUMN "loading_name" varchar(100);--> statement-breakpoint
ALTER TABLE "material_returns" ADD COLUMN "loading_time" varchar(10);--> statement-breakpoint
ALTER TABLE "job_work_challans" ADD COLUMN "transport_name" varchar(100);--> statement-breakpoint
ALTER TABLE "job_work_challans" ADD COLUMN "loading_name" varchar(100);--> statement-breakpoint
ALTER TABLE "job_work_challans" ADD COLUMN "loading_time" varchar(10);