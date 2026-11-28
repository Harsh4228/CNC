CREATE TABLE "record_photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity_type" varchar(20) NOT NULL,
	"entity_id" uuid NOT NULL,
	"file_path" varchar(500) NOT NULL,
	"file_name" varchar(255),
	"is_main" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "record_photos_record_idx" ON "record_photos" USING btree ("entity_type","entity_id");--> statement-breakpoint
-- The one photo tools and cutting inserts had becomes their main photo in the list
INSERT INTO "record_photos" ("entity_type", "entity_id", "file_path", "is_main")
SELECT 'TOOL', "id", "image_url", true FROM "tools" WHERE coalesce("image_url", '') <> '';
--> statement-breakpoint
INSERT INTO "record_photos" ("entity_type", "entity_id", "file_path", "is_main")
SELECT 'INSERT', "id", "image_url", true FROM "cutting_inserts" WHERE coalesce("image_url", '') <> '';
