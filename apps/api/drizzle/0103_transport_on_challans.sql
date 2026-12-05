ALTER TABLE "material_returns" ADD COLUMN "transporter_id" varchar(15);--> statement-breakpoint
ALTER TABLE "material_returns" ADD COLUMN "lr_no" varchar(100);--> statement-breakpoint
ALTER TABLE "material_returns" ADD COLUMN "distance_km" integer;--> statement-breakpoint
ALTER TABLE "job_work_challans" ADD COLUMN "transporter" varchar(255);--> statement-breakpoint
ALTER TABLE "job_work_challans" ADD COLUMN "transporter_id" varchar(15);--> statement-breakpoint
ALTER TABLE "job_work_challans" ADD COLUMN "lr_no" varchar(100);--> statement-breakpoint
ALTER TABLE "job_work_challans" ADD COLUMN "distance_km" integer;