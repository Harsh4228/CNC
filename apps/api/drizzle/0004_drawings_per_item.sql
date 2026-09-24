DO $$ BEGIN
 CREATE TYPE "public"."drawing_type" AS ENUM('PART', 'ASSEMBLY', 'PROCESS', 'INSPECTION');
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
ALTER TABLE "item_routings" ADD COLUMN "drawing_revision_id" uuid;--> statement-breakpoint
ALTER TABLE "item_routings" ADD COLUMN "needs_review" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "drawing_revisions" ADD COLUMN "received_date" timestamp;--> statement-breakpoint
ALTER TABLE "drawing_revisions" ADD COLUMN "customer_ref" varchar(100);--> statement-breakpoint
ALTER TABLE "drawings" ADD COLUMN "item_id" uuid;--> statement-breakpoint
ALTER TABLE "drawings" ADD COLUMN "drawing_type" "drawing_type" DEFAULT 'PART' NOT NULL;--> statement-breakpoint
ALTER TABLE "drawings" ADD COLUMN "is_primary" boolean DEFAULT false NOT NULL;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "drawings" ADD CONSTRAINT "drawings_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
-- ── Hand-written ─────────────────────────────────────────────────────────────
-- FK kept out of the Drizzle schema (circular import master ↔ engineering)
DO $$ BEGIN
 ALTER TABLE "item_routings" ADD CONSTRAINT "item_routings_drawing_revision_id_fk" FOREIGN KEY ("drawing_revision_id") REFERENCES "public"."drawing_revisions"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
-- A drawing now belongs to one item: take the first item it was linked to via item_drawings
UPDATE "drawings" d SET "item_id" = x."item_id"
	FROM (SELECT DISTINCT ON ("drawing_id") "drawing_id", "item_id" FROM "item_drawings" ORDER BY "drawing_id", "id") x
	WHERE x."drawing_id" = d."id";
--> statement-breakpoint
-- Each item's oldest drawing becomes its primary drawing
UPDATE "drawings" d SET "is_primary" = true
	FROM (SELECT DISTINCT ON ("item_id") "id" FROM "drawings" WHERE "item_id" IS NOT NULL ORDER BY "item_id", "created_at", "id") p
	WHERE p."id" = d."id";
--> statement-breakpoint
-- At most one primary drawing per item
CREATE UNIQUE INDEX IF NOT EXISTS "drawings_one_primary_per_item" ON "drawings" ("item_id") WHERE "is_primary";
--> statement-breakpoint
-- items.drawing_no mirrors the primary drawing
UPDATE "items" i SET "drawing_no" = d."drawing_no"
	FROM "drawings" d WHERE d."item_id" = i."id" AND d."is_primary";
--> statement-breakpoint
-- Active routings are taken as built for their item's current primary drawing revision
UPDATE "item_routings" r SET "drawing_revision_id" = rev."id"
	FROM "drawings" d JOIN "drawing_revisions" rev ON rev."drawing_id" = d."id" AND rev."is_current"
	WHERE d."item_id" = r."item_id" AND d."is_primary" AND r."is_active";
