-- Batches deleted permanently took their item issues with them but never gave the pieces back to the lot: the lot
-- stayed short. The stock ledger still has those batches' movements (ISSUE minus, returns plus), so what each lot
-- lost is exactly minus their sum. Give it back (lots first, while the ledger still shows the loss), then write one
-- ADJUSTMENT per lot and batch with the same batch reference — the sum becomes zero, so this never repeats.
UPDATE item_lots il SET qty_available = il.qty_available + s.q,
  status = CASE WHEN il.status = 'DEPLETED' THEN 'AVAILABLE' ELSE il.status END
FROM (
  SELECT lot_id, sum(q) AS q FROM (
    SELECT l.lot_id, -sum(l.qty) AS q FROM item_stock_ledger l
    WHERE l.reference_type = 'WORK_ORDER' AND l.reference_id IS NOT NULL AND l.lot_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM work_orders w WHERE w.id = l.reference_id)
    GROUP BY l.lot_id, l.reference_id HAVING -sum(l.qty) > 0
  ) per_batch GROUP BY lot_id
) s
WHERE il.id = s.lot_id;
--> statement-breakpoint
INSERT INTO item_stock_ledger (item_id, lot_id, owner_type, customer_id, txn_type, qty, balance_after, reference_type, reference_id, reference_no, notes)
SELECT x.item_id, x.lot_id, x.owner_type, x.customer_id, 'ADJUSTMENT', x.q,
  (SELECT coalesce(sum(il.qty_available), 0) FROM item_lots il WHERE il.item_id = x.item_id),
  'WORK_ORDER', x.reference_id, x.reference_no, 'Batch ' || coalesce(x.reference_no, '') || ' was deleted permanently: its pieces back to the lot'
FROM (
  SELECT l.lot_id, l.item_id, l.owner_type, l.customer_id, l.reference_id, max(l.reference_no) AS reference_no, -sum(l.qty) AS q
  FROM item_stock_ledger l
  WHERE l.reference_type = 'WORK_ORDER' AND l.reference_id IS NOT NULL AND l.lot_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM work_orders w WHERE w.id = l.reference_id)
  GROUP BY l.lot_id, l.item_id, l.owner_type, l.customer_id, l.reference_id
  HAVING -sum(l.qty) > 0
) x;
