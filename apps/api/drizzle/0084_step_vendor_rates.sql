CREATE TABLE "step_vendor_rates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"routing_operation_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"rate_per_piece" numeric(12, 2) NOT NULL,
	"lead_days" integer,
	"notes" text,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "step_vendor_rates" ADD CONSTRAINT "step_vendor_rates_routing_operation_id_routing_operations_id_fk" FOREIGN KEY ("routing_operation_id") REFERENCES "public"."routing_operations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "step_vendor_rates" ADD CONSTRAINT "step_vendor_rates_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "step_vendor_rates_step_vendor_uq" ON "step_vendor_rates" USING btree ("routing_operation_id","vendor_id");