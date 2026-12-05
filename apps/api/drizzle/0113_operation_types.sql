CREATE TABLE "operation_types" (
	"code" varchar(40) PRIMARY KEY NOT NULL,
	"name" varchar(60) NOT NULL,
	"base_type" "operation_type" NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "operation_types_name_unique" UNIQUE("name")
);
--> statement-breakpoint
ALTER TABLE "operations" ADD COLUMN "type_code" varchar(40);