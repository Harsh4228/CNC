ALTER TABLE "drawings" DROP CONSTRAINT IF EXISTS "drawings_item_id_items_id_fk";
--> statement-breakpoint
ALTER TABLE "drawings" DROP COLUMN IF EXISTS "item_id";