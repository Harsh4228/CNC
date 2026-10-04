-- drizzle-kit 0.31 records the WHERE of the partial unique index from 0004 (0.21 could not), so its snapshot
-- now matches the schema. Same index as before — dropped and recreated once; safe to run again.
DROP INDEX IF EXISTS "item_routings_one_active_per_item";--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "item_routings_one_active_per_item" ON "item_routings" USING btree ("item_id") WHERE "item_routings"."is_active";
