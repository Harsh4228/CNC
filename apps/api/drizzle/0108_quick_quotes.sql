CREATE TYPE "public"."quick_quote_status" AS ENUM('DRAFT', 'SENT', 'WON', 'LOST');--> statement-breakpoint
CREATE TABLE "quick_quote_steps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"quote_id" uuid NOT NULL,
	"sequence" integer NOT NULL,
	"name" varchar(255) NOT NULL,
	"machine_id" uuid,
	"setup_min" numeric(10, 2),
	"cycle_min" numeric(10, 4),
	"load_min" numeric(10, 4),
	"unload_min" numeric(10, 4),
	"other_cost" numeric(12, 2),
	"other_cost_note" varchar(255)
);
--> statement-breakpoint
CREATE TABLE "quick_quotes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"quote_no" varchar(50) NOT NULL,
	"lead_name" varchar(255) NOT NULL,
	"customer_id" uuid,
	"contact_name" varchar(255),
	"contact_phone" varchar(50),
	"contact_email" varchar(255),
	"lead_address" text,
	"item_name" varchar(255) NOT NULL,
	"part_no" varchar(100),
	"drawing_no" varchar(100),
	"material" varchar(255),
	"qty" integer DEFAULT 1 NOT NULL,
	"material_cost_per_piece" numeric(12, 2) DEFAULT '0' NOT NULL,
	"other_cost_per_piece" numeric(12, 2) DEFAULT '0' NOT NULL,
	"other_cost_note" varchar(255),
	"margin_pct" numeric(6, 2) DEFAULT '20' NOT NULL,
	"validity_days" integer DEFAULT 15 NOT NULL,
	"notes" text,
	"status" "quick_quote_status" DEFAULT 'DRAFT' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "quick_quotes_quote_no_unique" UNIQUE("quote_no")
);
--> statement-breakpoint
ALTER TABLE "quick_quote_steps" ADD CONSTRAINT "quick_quote_steps_quote_id_quick_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quick_quotes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quick_quote_steps" ADD CONSTRAINT "quick_quote_steps_machine_id_machines_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."machines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quick_quotes" ADD CONSTRAINT "quick_quotes_customer_id_vendors_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "quick_quote_steps_quote_idx" ON "quick_quote_steps" USING btree ("quote_id");--> statement-breakpoint
CREATE INDEX "quick_quote_steps_machine_idx" ON "quick_quote_steps" USING btree ("machine_id");--> statement-breakpoint
CREATE INDEX "quick_quotes_created_idx" ON "quick_quotes" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "quick_quotes_customer_idx" ON "quick_quotes" USING btree ("customer_id");