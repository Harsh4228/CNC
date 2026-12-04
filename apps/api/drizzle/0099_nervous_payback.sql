ALTER TABLE "goods_receipts" ADD COLUMN "transport_name" varchar(100);--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD COLUMN "transporter" varchar(100);--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD COLUMN "loading_name" varchar(100);--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD COLUMN "arrival_time" varchar(10);