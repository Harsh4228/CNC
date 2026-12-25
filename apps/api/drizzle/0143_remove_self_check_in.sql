-- Self check-in removed (attendance comes from the devices): its location columns go. Idempotent.
ALTER TABLE "attendance" DROP COLUMN IF EXISTS "in_lat";--> statement-breakpoint
ALTER TABLE "attendance" DROP COLUMN IF EXISTS "in_lng";--> statement-breakpoint
ALTER TABLE "attendance" DROP COLUMN IF EXISTS "in_accuracy_m";--> statement-breakpoint
ALTER TABLE "attendance" DROP COLUMN IF EXISTS "out_lat";--> statement-breakpoint
ALTER TABLE "attendance" DROP COLUMN IF EXISTS "out_lng";--> statement-breakpoint
ALTER TABLE "attendance" DROP COLUMN IF EXISTS "out_accuracy_m";