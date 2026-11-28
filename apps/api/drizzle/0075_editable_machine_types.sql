CREATE TABLE "machine_types" (
	"code" varchar(30) PRIMARY KEY NOT NULL,
	"name" varchar(60) NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- Every company starts with the types it had as a fixed list; it can add and remove its own from now on
INSERT INTO "machine_types" ("code", "name", "sort_order") VALUES
  ('VMC', 'VMC', 1),
  ('HMC', 'HMC', 2),
  ('VTL', 'VTL', 3),
  ('LATHE', 'Lathe', 4),
  ('TURNING_CENTER', 'Turning Center', 5),
  ('TURN_MILL', 'Turn Mill', 6),
  ('MILLING', 'Milling', 7),
  ('BORING', 'Boring', 8),
  ('DRILLING', 'Drilling', 9),
  ('TAPPING', 'Tapping', 10),
  ('GRINDING', 'Grinding', 11),
  ('EDM', 'EDM', 12),
  ('WIRE_CUT', 'Wire Cut', 13),
  ('SAWING', 'Sawing', 14),
  ('WELDING', 'Welding', 15),
  ('INSPECTION', 'Inspection', 16),
  ('OTHER', 'Other', 17)
ON CONFLICT DO NOTHING;
--> statement-breakpoint
ALTER TABLE "machine_type_rates" ALTER COLUMN "machine_type" SET DATA TYPE varchar(30);--> statement-breakpoint
ALTER TABLE "machines" ALTER COLUMN "machine_type" SET DATA TYPE varchar(30);--> statement-breakpoint
ALTER TABLE "machine_type_rates" ADD CONSTRAINT "machine_type_rates_machine_type_machine_types_code_fk" FOREIGN KEY ("machine_type") REFERENCES "public"."machine_types"("code") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "machines" ADD CONSTRAINT "machines_machine_type_machine_types_code_fk" FOREIGN KEY ("machine_type") REFERENCES "public"."machine_types"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
DROP TYPE "public"."machine_type";