ALTER TABLE "customers" ADD COLUMN "pincode" varchar(6);--> statement-breakpoint
ALTER TABLE "dispatch_notes" ADD COLUMN "eway_bill_date" timestamp;--> statement-breakpoint
ALTER TABLE "dispatch_notes" ADD COLUMN "eway_bill_valid_until" timestamp;--> statement-breakpoint
ALTER TABLE "dispatch_notes" ADD COLUMN "distance_km" integer;--> statement-breakpoint
ALTER TABLE "dispatch_notes" ADD COLUMN "transporter_id" varchar(15);--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "irn" varchar(64);--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "ack_no" varchar(20);--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "ack_date" timestamp;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "signed_qr_code" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "irn_cancelled_at" timestamp;--> statement-breakpoint
ALTER TABLE "credit_notes" ADD COLUMN "irn" varchar(64);--> statement-breakpoint
ALTER TABLE "credit_notes" ADD COLUMN "ack_no" varchar(20);--> statement-breakpoint
ALTER TABLE "credit_notes" ADD COLUMN "ack_date" timestamp;--> statement-breakpoint
ALTER TABLE "credit_notes" ADD COLUMN "signed_qr_code" text;