CREATE TYPE "public"."material_owner" AS ENUM('OWN', 'CUSTOMER');--> statement-breakpoint
ALTER TABLE "materials" ADD COLUMN "owner_type" "material_owner" DEFAULT 'OWN' NOT NULL;--> statement-breakpoint
ALTER TABLE "materials" ADD COLUMN "weight_per_piece_kg" numeric(10, 3);
--> statement-breakpoint
-- Renumber every existing material to MI### (in-house), ordered by the old code. Two passes so the UNIQUE
-- constraint on code can never collide while rows are being renamed.
-- Pass 1 ranks by the OLD code (the subquery sees the pre-update rows) and parks each row under a temp code.
UPDATE "materials" m SET "code" = 'TMP-' || lpad(r.rn::text, 6, '0')
FROM (SELECT "id", row_number() OVER (ORDER BY "code", "id") AS rn FROM "materials") r
WHERE m."id" = r."id";--> statement-breakpoint
-- Pass 2 turns the temp code into MI###
UPDATE "materials" SET "code" = 'MI' || lpad(substring("code" from 5)::int::text, 3, '0');--> statement-breakpoint
-- Next generated MI code continues after the highest renumbered one
INSERT INTO "number_sequences" ("entity_type", "prefix", "last_number", "pad_length")
VALUES ('MATERIAL_MI', 'MI', (SELECT count(*) FROM "materials"), 3)
ON CONFLICT ("entity_type") DO UPDATE SET "last_number" = EXCLUDED."last_number";
