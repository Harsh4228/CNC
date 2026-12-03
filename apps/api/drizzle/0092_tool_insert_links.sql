ALTER TABLE "tools" ADD COLUMN "insert_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
-- The link moves to the tool: each tool takes the inserts that listed it as a tool they fit
UPDATE "tools" t SET "insert_ids" = COALESCE((SELECT array_agg(ci."id") FROM "cutting_inserts" ci WHERE t."id" = ANY(ci."fits_tool_ids")), '{}'::uuid[]);--> statement-breakpoint
ALTER TABLE "cutting_inserts" DROP COLUMN "fits_tool_ids";
