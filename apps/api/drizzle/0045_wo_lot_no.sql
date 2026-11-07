ALTER TABLE "work_orders" ADD COLUMN "lot_no" varchar(50);--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_lot_no_unique" UNIQUE("lot_no");