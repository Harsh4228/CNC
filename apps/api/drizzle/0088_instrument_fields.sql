ALTER TABLE "gauges" ADD COLUMN "serial_no" varchar(100);--> statement-breakpoint
ALTER TABLE "gauges" ADD COLUMN "make" varchar(100);--> statement-breakpoint
ALTER TABLE "gauges" ADD COLUMN "range_text" varchar(100);--> statement-breakpoint
ALTER TABLE "gauges" ADD COLUMN "price" numeric(12, 2);