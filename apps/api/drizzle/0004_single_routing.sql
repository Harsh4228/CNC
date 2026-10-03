-- One routing per item, edited in place (no routing revisions).
-- Keep only the newest active routing of each item active; older rows stay (job cards point at their steps).
UPDATE "item_routings" r SET "is_active" = false
WHERE r."is_active" AND EXISTS (
  SELECT 1 FROM "item_routings" n
  WHERE n."item_id" = r."item_id" AND n."is_active" AND (n."created_at", n."id") > (r."created_at", r."id")
);--> statement-breakpoint
ALTER TABLE "item_routings" ADD COLUMN IF NOT EXISTS "updated_at" timestamp DEFAULT now() NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "item_routings_one_active_per_item" ON "item_routings" ("item_id") WHERE "is_active";--> statement-breakpoint
ALTER TABLE "item_routings" DROP COLUMN IF EXISTS "revision";--> statement-breakpoint
ALTER TABLE "quotation_items" DROP COLUMN IF EXISTS "routing_revision";
