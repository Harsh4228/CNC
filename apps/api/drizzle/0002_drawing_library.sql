CREATE TABLE IF NOT EXISTS "item_drawings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"item_id" uuid NOT NULL,
	"drawing_id" uuid NOT NULL,
	CONSTRAINT "item_drawings_unique" UNIQUE("item_id","drawing_id")
);
--> statement-breakpoint
-- drawing_no added nullable, backfilled from the owning item below, then made NOT NULL
ALTER TABLE "drawings" ADD COLUMN "drawing_no" varchar(100);--> statement-breakpoint
ALTER TABLE "drawings" ADD COLUMN "title" varchar(255);--> statement-breakpoint
ALTER TABLE "drawings" ADD COLUMN "customer_id" uuid;--> statement-breakpoint
ALTER TABLE "drawings" ADD COLUMN "created_at" timestamp DEFAULT now() NOT NULL;--> statement-breakpoint
-- ── Data migration (hand-written): existing per-item drawings become library entries ──
-- drawing_no = the item's drawing no (or item code); suffixed with the item code if two items share one
UPDATE "drawings" d SET
	"drawing_no" = CASE
		WHEN (SELECT count(*) FROM "items" i2 WHERE i2."drawing_no" = i."drawing_no") > 1 THEN coalesce(i."drawing_no", i."code") || '-' || i."code"
		ELSE coalesce(nullif(trim(i."drawing_no"), ''), i."code")
	END,
	"title" = i."name",
	"customer_id" = i."customer_id"
FROM "items" i WHERE i."id" = d."item_id";--> statement-breakpoint
UPDATE "drawings" SET "drawing_no" = 'DRG-' || left("id"::text, 8) WHERE "drawing_no" IS NULL;--> statement-breakpoint
ALTER TABLE "drawings" ALTER COLUMN "drawing_no" SET NOT NULL;--> statement-breakpoint
INSERT INTO "item_drawings" ("item_id", "drawing_id")
	SELECT "item_id", "id" FROM "drawings" WHERE "item_id" IS NOT NULL
ON CONFLICT DO NOTHING;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "item_drawings" ADD CONSTRAINT "item_drawings_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "item_drawings" ADD CONSTRAINT "item_drawings_drawing_id_drawings_id_fk" FOREIGN KEY ("drawing_id") REFERENCES "public"."drawings"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "drawings" ADD CONSTRAINT "drawings_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
ALTER TABLE "drawings" ADD CONSTRAINT "drawings_drawing_no_unique" UNIQUE("drawing_no");