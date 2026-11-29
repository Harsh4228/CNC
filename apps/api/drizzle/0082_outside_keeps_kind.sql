-- "Outside" is now its own choice (Item → Outside): a setup sent to a vendor keeps its kind in the routing.
-- Setups that were turned into kind OUTSIDE by the Outside tab (not outside-only operations like plating) get their
-- kind back — machine, or in-house hand work — stay sent outside, and a machine setup gets its setting approval back.
UPDATE "routing_operations" AS ro
SET "work_type" = CASE WHEN o."operation_type" IN ('INSPECTION', 'QUALITY_CHECK', 'DEBURRING', 'ASSEMBLY') THEN 'MANUAL' ELSE 'MACHINE' END,
    "is_external" = true,
    "setting_approval_required" = o."operation_type" NOT IN ('INSPECTION', 'QUALITY_CHECK', 'DEBURRING', 'ASSEMBLY')
FROM "operations" AS o
WHERE o."id" = ro."operation_id"
  AND ro."work_type" = 'OUTSIDE'
  AND o."operation_type" <> 'EXTERNAL';

--> statement-breakpoint
-- Already saved back as a machine setup from the routing editor, but still sent outside: setting approval back on
-- (a machine setup sent outside only existed as kind OUTSIDE before, which switched it off)
UPDATE "routing_operations"
SET "setting_approval_required" = true
WHERE "work_type" = 'MACHINE' AND "is_external" = true AND "setting_approval_required" = false;
