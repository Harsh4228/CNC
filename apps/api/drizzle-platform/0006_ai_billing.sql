CREATE TABLE "ai_prices" (
	"model" varchar(80) PRIMARY KEY NOT NULL,
	"provider" varchar(20) DEFAULT 'claude' NOT NULL,
	"input_per_mtok" numeric(12, 4) NOT NULL,
	"output_per_mtok" numeric(12, 4) NOT NULL,
	"cache_read_per_mtok" numeric(12, 4) DEFAULT '0' NOT NULL,
	"cache_write_per_mtok" numeric(12, 4) DEFAULT '0' NOT NULL,
	"adjust_pct" numeric(7, 2) DEFAULT '0' NOT NULL,
	"note" varchar(200),
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "ai_adjust_pct" numeric(7, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "ai_monthly_cap_inr" numeric(12, 2);