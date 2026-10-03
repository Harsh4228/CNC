-- Roles & permissions: roles become a table (built-in + custom ones), users.role references it.
-- Idempotent: every step can re-run.
CREATE TABLE IF NOT EXISTS "role_permissions" (
	"role_code" varchar(30) NOT NULL,
	"permission" varchar(60) NOT NULL,
	CONSTRAINT "role_permissions_role_code_permission_pk" PRIMARY KEY("role_code","permission")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "roles" (
	"code" varchar(30) PRIMARY KEY NOT NULL,
	"name" varchar(60) NOT NULL,
	"id_prefix" varchar(3) NOT NULL,
	"description" text,
	"is_system" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "roles_id_prefix_unique" UNIQUE("id_prefix")
);
--> statement-breakpoint
-- The built-in roles (they existed as the "role" enum); permissions are filled in by the API at start-up
-- (modules/access/access.service.ts syncCatalog) with the access each role had before
INSERT INTO "roles" ("code", "name", "id_prefix", "is_system") VALUES
 ('ADMIN', 'Admin', 'ADI', true),
 ('MANAGER', 'Manager', 'MNI', true),
 ('OPERATOR', 'Operator', 'OPI', true),
 ('QUALITY', 'Quality', 'QAI', true),
 ('STORE_KEEPER', 'Store Keeper', 'SKI', true),
 ('FINANCE', 'Finance', 'FNI', true),
 ('HR', 'HR', 'HRI', true),
 ('SAFETY', 'Safety', 'SFI', true),
 ('CUSTOMER', 'Customer (portal)', 'CUS', true)
ON CONFLICT ("code") DO NOTHING;
--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "role" SET DATA TYPE varchar(30) USING "role"::text;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_code_roles_code_fk" FOREIGN KEY ("role_code") REFERENCES "public"."roles"("code") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "users" ADD CONSTRAINT "users_role_roles_code_fk" FOREIGN KEY ("role") REFERENCES "public"."roles"("code") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;

--> statement-breakpoint
DROP TYPE IF EXISTS "public"."role";