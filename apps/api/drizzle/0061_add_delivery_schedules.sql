CREATE TABLE "so_delivery_schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"so_item_id" uuid NOT NULL,
	"due_date" date NOT NULL,
	"qty" numeric(12, 3) NOT NULL,
	"notes" varchar(255),
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "so_delivery_schedules" ADD CONSTRAINT "so_delivery_schedules_so_item_id_so_items_id_fk" FOREIGN KEY ("so_item_id") REFERENCES "public"."so_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "so_delivery_schedules_item_date_idx" ON "so_delivery_schedules" USING btree ("so_item_id","due_date");--> statement-breakpoint
CREATE INDEX "so_delivery_schedules_date_idx" ON "so_delivery_schedules" USING btree ("due_date");