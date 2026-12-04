ALTER TYPE "public"."item_txn_type" ADD VALUE 'RETURN';--> statement-breakpoint
ALTER TYPE "public"."fg_status" ADD VALUE 'RETURNED';--> statement-breakpoint
ALTER TYPE "public"."piece_track_status" ADD VALUE 'RETURNED';--> statement-breakpoint
CREATE TABLE "material_return_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"return_id" uuid NOT NULL,
	"stage" varchar(255) NOT NULL,
	"job_card_id" uuid,
	"qty" numeric(12, 3) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "material_returns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"return_no" varchar(100) NOT NULL,
	"return_date" timestamp NOT NULL,
	"customer_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"wo_id" uuid,
	"item_lot_id" uuid,
	"qty" numeric(12, 3) NOT NULL,
	"value_per_piece" numeric(12, 2) DEFAULT '0' NOT NULL,
	"reason" text NOT NULL,
	"vehicle_no" varchar(50),
	"transporter" varchar(255),
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "material_returns_return_no_unique" UNIQUE("return_no")
);
--> statement-breakpoint
ALTER TABLE "production_pieces" ADD COLUMN "return_id" uuid;--> statement-breakpoint
ALTER TABLE "material_return_lines" ADD CONSTRAINT "material_return_lines_return_id_material_returns_id_fk" FOREIGN KEY ("return_id") REFERENCES "public"."material_returns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_return_lines" ADD CONSTRAINT "material_return_lines_job_card_id_job_cards_id_fk" FOREIGN KEY ("job_card_id") REFERENCES "public"."job_cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_returns" ADD CONSTRAINT "material_returns_customer_id_vendors_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_returns" ADD CONSTRAINT "material_returns_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_returns" ADD CONSTRAINT "material_returns_wo_id_work_orders_id_fk" FOREIGN KEY ("wo_id") REFERENCES "public"."work_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_returns" ADD CONSTRAINT "material_returns_item_lot_id_item_lots_id_fk" FOREIGN KEY ("item_lot_id") REFERENCES "public"."item_lots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "material_return_lines_return_idx" ON "material_return_lines" USING btree ("return_id");--> statement-breakpoint
CREATE INDEX "material_returns_customer_idx" ON "material_returns" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "material_returns_wo_idx" ON "material_returns" USING btree ("wo_id");--> statement-breakpoint
CREATE INDEX "material_returns_lot_idx" ON "material_returns" USING btree ("item_lot_id");--> statement-breakpoint
CREATE INDEX "material_returns_item_idx" ON "material_returns" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "material_returns_date_idx" ON "material_returns" USING btree ("return_date");--> statement-breakpoint
ALTER TABLE "production_pieces" ADD CONSTRAINT "production_pieces_return_id_material_returns_id_fk" FOREIGN KEY ("return_id") REFERENCES "public"."material_returns"("id") ON DELETE set null ON UPDATE no action;