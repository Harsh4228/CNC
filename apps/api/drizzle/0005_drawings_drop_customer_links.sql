DROP TABLE "item_drawings";--> statement-breakpoint
ALTER TABLE "drawings" DROP CONSTRAINT "drawings_customer_id_customers_id_fk";
--> statement-breakpoint
ALTER TABLE "drawings" DROP COLUMN IF EXISTS "customer_id";