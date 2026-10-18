ALTER TABLE "operation_tools" ADD COLUMN "cost_per_piece" numeric(10, 4);--> statement-breakpoint
ALTER TABLE "tools" ADD COLUMN "cutting_edges" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "tools" ADD COLUMN "is_consumable" boolean DEFAULT true NOT NULL;