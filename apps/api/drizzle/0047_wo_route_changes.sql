ALTER TABLE "job_cards" ADD COLUMN "skipped_at" timestamp;--> statement-breakpoint
ALTER TABLE "job_cards" ADD COLUMN "skipped_by" uuid;--> statement-breakpoint
ALTER TABLE "job_cards" ADD COLUMN "skip_reason" text;--> statement-breakpoint
ALTER TABLE "job_cards" ADD COLUMN "held_at" timestamp;--> statement-breakpoint
ALTER TABLE "job_cards" ADD COLUMN "hold_reason" text;