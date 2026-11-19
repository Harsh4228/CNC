CREATE TABLE "machine_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"machine_id" uuid NOT NULL,
	"source" varchar(20) NOT NULL,
	"address" varchar(200),
	"key_hash" varchar(64) NOT NULL,
	"key_hint" varchar(8) NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"last_seen_at" timestamp,
	"last_state" varchar(12),
	"last_program" varchar(60),
	"last_part_count" integer,
	"last_spindle_rpm" integer,
	"last_alarm" text,
	"connector_version" varchar(30),
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "machine_signals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"machine_id" uuid NOT NULL,
	"at" timestamp NOT NULL,
	"state" varchar(12) NOT NULL,
	"program" varchar(60),
	"part_count" integer,
	"spindle_rpm" integer,
	"feed_override" integer,
	"spindle_load" integer,
	"alarm" text,
	"received_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "machine_connections" ADD CONSTRAINT "machine_connections_machine_id_machines_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."machines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "machine_signals" ADD CONSTRAINT "machine_signals_machine_id_machines_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."machines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "machine_connections_machine_uq" ON "machine_connections" USING btree ("machine_id");--> statement-breakpoint
CREATE UNIQUE INDEX "machine_connections_key_uq" ON "machine_connections" USING btree ("key_hash");--> statement-breakpoint
CREATE INDEX "machine_signals_machine_at_idx" ON "machine_signals" USING btree ("machine_id","at");