CREATE TYPE "public"."cam_list_kind" AS ENUM('VMC', 'LATHE');--> statement-breakpoint
CREATE TABLE "cam_operation_lists" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"revision_id" uuid NOT NULL,
	"name" varchar(150) NOT NULL,
	"kind" "cam_list_kind" NOT NULL,
	"payload" jsonb NOT NULL,
	"features" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"is_template" boolean DEFAULT false NOT NULL,
	"family" varchar(100),
	"item_category" varchar(100),
	"notes" text,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cam_operation_lists" ADD CONSTRAINT "cam_operation_lists_revision_id_drawing_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."drawing_revisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cam_operation_lists" ADD CONSTRAINT "cam_operation_lists_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cam_operation_lists" ADD CONSTRAINT "cam_operation_lists_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cam_operation_lists_rev_idx" ON "cam_operation_lists" USING btree ("revision_id");--> statement-breakpoint
CREATE UNIQUE INDEX "cam_operation_lists_rev_name_idx" ON "cam_operation_lists" USING btree ("revision_id","kind","name");--> statement-breakpoint
CREATE INDEX "cam_operation_lists_template_idx" ON "cam_operation_lists" USING btree ("is_template","family");