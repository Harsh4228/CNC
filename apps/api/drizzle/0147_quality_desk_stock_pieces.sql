CREATE TABLE "item_lot_piece_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"piece_id" uuid NOT NULL,
	"lot_id" uuid NOT NULL,
	"kind" varchar(10) NOT NULL,
	"reason" varchar(300),
	"detail" jsonb,
	"created_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "item_lot_piece_measurements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"piece_id" uuid NOT NULL,
	"dimension_id" uuid,
	"balloon_no" varchar(10),
	"characteristic" varchar(200) NOT NULL,
	"lower_limit" numeric(14, 6),
	"upper_limit" numeric(14, 6),
	"measured" numeric(14, 6),
	"measured_text" varchar(50),
	"result" "param_result",
	"unit" varchar(20),
	"instrument" varchar(100),
	"measured_by" uuid,
	"measured_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "item_lot_pieces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lot_id" uuid NOT NULL,
	"piece_no" integer NOT NULL,
	"serial_no" varchar(70) NOT NULL,
	"status" varchar(10) DEFAULT 'OK' NOT NULL,
	"reject_reason" varchar(300),
	"inspection_result" varchar(10),
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "item_lot_pieces_serial_no_unique" UNIQUE("serial_no")
);
--> statement-breakpoint
ALTER TABLE "item_lot_piece_events" ADD CONSTRAINT "item_lot_piece_events_piece_id_item_lot_pieces_id_fk" FOREIGN KEY ("piece_id") REFERENCES "public"."item_lot_pieces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_lot_piece_events" ADD CONSTRAINT "item_lot_piece_events_lot_id_item_lots_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."item_lots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_lot_piece_events" ADD CONSTRAINT "item_lot_piece_events_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_lot_piece_measurements" ADD CONSTRAINT "item_lot_piece_measurements_piece_id_item_lot_pieces_id_fk" FOREIGN KEY ("piece_id") REFERENCES "public"."item_lot_pieces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_lot_piece_measurements" ADD CONSTRAINT "item_lot_piece_measurements_dimension_id_drawing_dimensions_id_fk" FOREIGN KEY ("dimension_id") REFERENCES "public"."drawing_dimensions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_lot_piece_measurements" ADD CONSTRAINT "item_lot_piece_measurements_measured_by_users_id_fk" FOREIGN KEY ("measured_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_lot_pieces" ADD CONSTRAINT "item_lot_pieces_lot_id_item_lots_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."item_lots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "item_lot_piece_events_piece_idx" ON "item_lot_piece_events" USING btree ("piece_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "item_lot_piece_measurements_piece_dim_uq" ON "item_lot_piece_measurements" USING btree ("piece_id","dimension_id");--> statement-breakpoint
CREATE UNIQUE INDEX "item_lot_pieces_lot_piece_uq" ON "item_lot_pieces" USING btree ("lot_id","piece_no");