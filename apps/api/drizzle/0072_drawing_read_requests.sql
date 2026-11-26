CREATE TABLE "drawing_read_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"revision_id" uuid NOT NULL,
	"instructions" text,
	"balloons" varchar(300),
	"found" integer,
	"still_missing" varchar(1000),
	"status" varchar(10) DEFAULT 'OK' NOT NULL,
	"error" text,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "drawing_read_requests" ADD CONSTRAINT "drawing_read_requests_revision_id_drawing_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."drawing_revisions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "drawing_read_requests_revision_idx" ON "drawing_read_requests" USING btree ("revision_id");