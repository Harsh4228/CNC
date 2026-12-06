-- One number for a batch: the work order takes its batch no. (its own lot_no, else its first production lot's no.)
-- as its number. Skipped where that no. is already some other work order's number or is shared by two work orders.
WITH cand AS (
  SELECT w.id, COALESCE(w.lot_no, (SELECT pl.lot_no FROM production_lots pl WHERE pl.wo_id = w.id ORDER BY pl.created_at LIMIT 1)) AS batch_no
  FROM work_orders w
), ok AS (
  SELECT c.id, c.batch_no FROM cand c
  WHERE c.batch_no IS NOT NULL AND c.batch_no <> ''
    AND (SELECT count(*) FROM cand c2 WHERE c2.batch_no = c.batch_no) = 1
    AND NOT EXISTS (SELECT 1 FROM work_orders o WHERE o.wo_no = c.batch_no AND o.id <> c.id)
)
UPDATE work_orders w SET wo_no = ok.batch_no FROM ok WHERE ok.id = w.id AND w.wo_no <> ok.batch_no;
