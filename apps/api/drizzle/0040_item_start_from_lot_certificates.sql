CREATE TYPE "public"."item_start_from" AS ENUM('BAR', 'BOUGHT', 'CUSTOMER');--> statement-breakpoint
ALTER TABLE "material_issues" ALTER COLUMN "job_card_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "start_from" "item_start_from";--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "bought_price_per_piece" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "material_issues" ADD COLUMN "wo_id" uuid;--> statement-breakpoint
ALTER TABLE "material_lots" ADD COLUMN "certificate_file" varchar(500);--> statement-breakpoint
ALTER TABLE "item_lots" ADD COLUMN "supplier_lot_no" varchar(100);--> statement-breakpoint
ALTER TABLE "item_lots" ADD COLUMN "certificate_file" varchar(500);