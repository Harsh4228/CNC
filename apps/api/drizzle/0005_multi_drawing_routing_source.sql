ALTER TABLE "item_routings" ADD COLUMN IF NOT EXISTS "drawing_revision_id" uuid;--> statement-breakpoint
ALTER TABLE "drawings" ADD COLUMN IF NOT EXISTS "drawing_no" varchar(100);--> statement-breakpoint
ALTER TABLE "drawings" ADD COLUMN IF NOT EXISTS "title" varchar(300);--> statement-breakpoint
ALTER TABLE "drawings" ADD COLUMN IF NOT EXISTS "created_at" timestamp DEFAULT now() NOT NULL;--> statement-breakpoint
-- Existing drawings: take drawing no. / title from the current revision's extraction
UPDATE "drawings" d SET "drawing_no" = e."drawing_no", "title" = e."drawing_title"
FROM "drawing_revisions" r JOIN "drawing_extractions" e ON e."revision_id" = r."id"
WHERE r."drawing_id" = d."id" AND r."is_current" = true AND d."drawing_no" IS NULL;
