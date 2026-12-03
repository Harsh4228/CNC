ALTER TABLE "gauges" ADD COLUMN "image_url" varchar(500);--> statement-breakpoint
ALTER TABLE "gauges" ADD COLUMN "calibration_sent_to" varchar(255);--> statement-breakpoint
ALTER TABLE "gauges" ADD COLUMN "calibration_sent_at" timestamp;