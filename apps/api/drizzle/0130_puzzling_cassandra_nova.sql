CREATE TABLE "nc_prove_out_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"nc_program_version_id" uuid NOT NULL,
	"step" varchar(20) NOT NULL,
	"result" varchar(10) NOT NULL,
	"note" text,
	"measurements" jsonb,
	"done_by_name" varchar(100),
	"done_at" timestamp DEFAULT now() NOT NULL,
	"recorded_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "nc_prove_out_entries" ADD CONSTRAINT "nc_prove_out_entries_nc_program_version_id_nc_program_versions_id_fk" FOREIGN KEY ("nc_program_version_id") REFERENCES "public"."nc_program_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "nc_prove_out_entries_version_idx" ON "nc_prove_out_entries" USING btree ("nc_program_version_id");