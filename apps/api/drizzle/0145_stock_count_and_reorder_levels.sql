CREATE TABLE "stock_count_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"count_id" uuid NOT NULL,
	"kind" varchar(12) NOT NULL,
	"ref_id" uuid NOT NULL,
	"code" varchar(60) NOT NULL,
	"name" varchar(255) NOT NULL,
	"lot_no" varchar(50),
	"unit" varchar(20) NOT NULL,
	"system_qty" numeric(12, 3) NOT NULL,
	"counted_qty" numeric(12, 3),
	"note" varchar(200),
	"counted_by" uuid,
	"counted_at" timestamp,
	"adjusted_qty" numeric(12, 3)
);
--> statement-breakpoint
CREATE TABLE "stock_counts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"count_no" varchar(50) NOT NULL,
	"scope" varchar(10) NOT NULL,
	"status" varchar(10) DEFAULT 'OPEN' NOT NULL,
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"posted_by" uuid,
	"posted_at" timestamp,
	CONSTRAINT "stock_counts_count_no_unique" UNIQUE("count_no")
);
--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "reorder_level" numeric(12, 3);--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "reorder_qty" numeric(12, 3);--> statement-breakpoint
ALTER TABLE "materials" ADD COLUMN "reorder_level" numeric(12, 3);--> statement-breakpoint
ALTER TABLE "materials" ADD COLUMN IF NOT EXISTS "reorder_qty" numeric(12, 3);--> statement-breakpoint
ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_count_id_stock_counts_id_fk" FOREIGN KEY ("count_id") REFERENCES "public"."stock_counts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_counted_by_users_id_fk" FOREIGN KEY ("counted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_posted_by_users_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_count_lines_count_idx" ON "stock_count_lines" USING btree ("count_id");--> statement-breakpoint
CREATE INDEX "stock_counts_status_idx" ON "stock_counts" USING btree ("status");