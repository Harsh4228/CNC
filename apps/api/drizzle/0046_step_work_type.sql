ALTER TABLE "routing_operations" ADD COLUMN "work_type" varchar(10) DEFAULT 'MACHINE' NOT NULL;--> statement-breakpoint
ALTER TABLE "routing_operations" ADD COLUMN "vendor_days" integer;--> statement-breakpoint
ALTER TABLE "job_cards" ADD COLUMN "work_type" varchar(10) DEFAULT 'MACHINE' NOT NULL;--> statement-breakpoint
UPDATE "routing_operations" ro SET "work_type" = CASE
  WHEN ro."is_external" THEN 'OUTSIDE'
  WHEN o."operation_type" IN ('INSPECTION', 'QUALITY_CHECK', 'DEBURRING', 'ASSEMBLY') THEN 'MANUAL'
  ELSE 'MACHINE' END
FROM "operations" o WHERE o."id" = ro."operation_id";--> statement-breakpoint
UPDATE "routing_operations" SET "work_type" = 'OUTSIDE' WHERE "is_external" AND "work_type" <> 'OUTSIDE';--> statement-breakpoint
UPDATE "job_cards" jc SET "work_type" = CASE
  WHEN jc."is_external" THEN 'OUTSIDE'
  WHEN o."operation_type" IN ('INSPECTION', 'QUALITY_CHECK', 'DEBURRING', 'ASSEMBLY') THEN 'MANUAL'
  ELSE 'MACHINE' END
FROM "operations" o WHERE o."id" = jc."operation_id";
