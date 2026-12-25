-- Additive and idempotent (IF NOT EXISTS): safe on databases that already ran an earlier local draft of these columns.
ALTER TYPE "public"."attendance_source" ADD VALUE IF NOT EXISTS 'SELF';--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "deleted_at" timestamp;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "deleted_by" uuid;--> statement-breakpoint
ALTER TABLE "attendance" ADD COLUMN IF NOT EXISTS "in_lat" numeric(9, 6);--> statement-breakpoint
ALTER TABLE "attendance" ADD COLUMN IF NOT EXISTS "in_lng" numeric(9, 6);--> statement-breakpoint
ALTER TABLE "attendance" ADD COLUMN IF NOT EXISTS "in_accuracy_m" integer;--> statement-breakpoint
ALTER TABLE "attendance" ADD COLUMN IF NOT EXISTS "out_lat" numeric(9, 6);--> statement-breakpoint
ALTER TABLE "attendance" ADD COLUMN IF NOT EXISTS "out_lng" numeric(9, 6);--> statement-breakpoint
ALTER TABLE "attendance" ADD COLUMN IF NOT EXISTS "out_accuracy_m" integer;