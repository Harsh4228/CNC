CREATE TABLE "cad_models" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"item_id" uuid,
	"name" varchar(200) NOT NULL,
	"doc" jsonb NOT NULL,
	"step_revision_id" uuid,
	"step_made_at" timestamp,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cad_models" ADD CONSTRAINT "cad_models_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cad_models_item_idx" ON "cad_models" USING btree ("item_id");