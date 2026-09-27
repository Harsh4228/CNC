ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "tolerance_text" varchar(60);--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "limit_type" varchar(12);--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "tolerance_source" varchar(20);--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "upper_limit" varchar(40);--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "lower_limit" varchar(40);--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "table_column" varchar(40);--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "feature_kind" varchar(10);--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "measuring_instrument" varchar(200);--> statement-breakpoint
ALTER TABLE "drawing_dimensions" ADD COLUMN IF NOT EXISTS "gauge_id" uuid;--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "is_parametric" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "variants" jsonb;--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "selected_variant" varchar(50);--> statement-breakpoint
ALTER TABLE "drawing_extractions" ADD COLUMN IF NOT EXISTS "item_code" varchar(100);--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "drawing_dimensions" ADD CONSTRAINT "drawing_dimensions_gauge_id_gauges_id_fk" FOREIGN KEY ("gauge_id") REFERENCES "public"."gauges"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
