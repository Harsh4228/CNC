-- The QC gate on the first piece / trial batch is switched off: open tasks waiting for it can record pieces now.
-- Finished / cancelled tasks keep their first-off history.
UPDATE "lot_tasks" SET "first_off_status" = 'NOT_REQUIRED', "trial_qty" = 0, "updated_at" = now()
WHERE "status" NOT IN ('DONE', 'CANCELLED') AND "first_off_status" IN ('PENDING', 'REQUESTED', 'REJECTED');
