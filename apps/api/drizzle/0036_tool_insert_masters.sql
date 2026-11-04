ALTER TABLE "cutting_inserts" ADD COLUMN "make" varchar(100);--> statement-breakpoint
ALTER TABLE "cutting_inserts" ADD COLUMN "image_url" varchar(500);--> statement-breakpoint
ALTER TABLE "tools" ADD COLUMN "make" varchar(100);--> statement-breakpoint
ALTER TABLE "tools" ADD COLUMN "image_url" varchar(500);--> statement-breakpoint
-- Tools no longer have cutting edges: life becomes "parts one tool makes". Life is multiplied by the old edge count,
-- so every tool's cost per piece stays exactly the same (price / edges / pieces-per-edge = price / total pieces).
-- The step overrides (operation_tools) move the same way. 0037 then drops the column.
UPDATE "operation_tools" ot SET "expected_life_pieces" = ot."expected_life_pieces" * t."cutting_edges"
FROM "tools" t WHERE ot."tool_id" = t."id" AND t."cutting_edges" > 1 AND ot."expected_life_pieces" IS NOT NULL;--> statement-breakpoint
UPDATE "tools" SET "total_life" = "total_life" * "cutting_edges", "current_life_remaining" = "current_life_remaining" * "cutting_edges"
WHERE "cutting_edges" > 1;
