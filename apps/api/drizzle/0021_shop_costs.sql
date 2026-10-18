CREATE TABLE "shop_costs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(255) NOT NULL,
	"category" varchar(30) DEFAULT 'OTHER' NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"frequency" varchar(10) DEFAULT 'MONTHLY' NOT NULL,
	"notes" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "quotation_items" ADD COLUMN "overhead_cost" numeric(12, 4);