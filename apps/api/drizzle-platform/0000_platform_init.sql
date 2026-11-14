CREATE TABLE "platform_admins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" varchar(200) NOT NULL,
	"name" varchar(150) NOT NULL,
	"password_hash" varchar(255) NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"token_version" integer DEFAULT 0 NOT NULL,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_admins_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "platform_audit" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"admin_id" uuid,
	"tenant_id" uuid,
	"action" varchar(60) NOT NULL,
	"details" jsonb,
	"ip" varchar(64),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tenants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" varchar(40) NOT NULL,
	"name" varchar(200) NOT NULL,
	"status" varchar(20) DEFAULT 'PENDING' NOT NULL,
	"contact_name" varchar(150) NOT NULL,
	"contact_email" varchar(200) NOT NULL,
	"contact_phone" varchar(30),
	"gst_number" varchar(20),
	"address" text,
	"city" varchar(100),
	"state" varchar(100),
	"country" varchar(100) DEFAULT 'India',
	"message" text,
	"plan" varchar(50) DEFAULT 'TRIAL' NOT NULL,
	"modules" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"max_users" integer,
	"max_machines" integer,
	"access_ends_at" timestamp with time zone,
	"db_name" varchar(63),
	"legacy_root_uploads" boolean DEFAULT false NOT NULL,
	"pending_admin" jsonb,
	"notes" text,
	"status_reason" text,
	"signup_ip" varchar(64),
	"approved_at" timestamp with time zone,
	"approved_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenants_slug_unique" UNIQUE("slug"),
	CONSTRAINT "tenants_db_name_unique" UNIQUE("db_name")
);
--> statement-breakpoint
CREATE INDEX "platform_audit_tenant_idx" ON "platform_audit" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "tenants_status_idx" ON "tenants" USING btree ("status");