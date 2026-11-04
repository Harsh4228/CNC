ALTER TABLE "machine_type_rates" ALTER COLUMN "hourly_rate" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "machine_type_rates" ADD COLUMN "setup_hourly_rate" numeric(10, 2);