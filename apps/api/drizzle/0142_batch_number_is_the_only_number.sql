-- A batch has one number: its batch number (<part code>-<count>-<quantity>, utils/numberSequence.ts nextBatchNumber).
-- Batches that still carry an old work order number (WO-26-00001) get it here, in wo_no and lot_no alike:
--   1. their own batch number (lot_no) when they have one;
--   2. else the number their pieces already carry (first production lot), unless another batch has it;
--   3. else the next number of the part.
-- The old number is kept in audit_logs. Safe to run again: a batch whose two numbers are the same is left alone.
DO $$
DECLARE
  todo uuid[];
  r record;
  part text;
  n integer;
  batch_no text;
BEGIN
  SELECT array_agg(id) INTO todo FROM work_orders WHERE coalesce(btrim(lot_no), '') = '' OR wo_no <> lot_no;
  IF todo IS NULL THEN RETURN; END IF;

  CREATE TEMP TABLE batch_renumber ON COMMIT DROP AS
    SELECT w.id, w.wo_no AS old_no, nullif(btrim(w.lot_no), '') AS own_no, w.qty, w.item_id, w.created_at,
      (SELECT pl.lot_no FROM production_lots pl WHERE pl.wo_id = w.id ORDER BY pl.created_at, pl.lot_no LIMIT 1) AS pieces_no
    FROM work_orders w WHERE w.id = ANY (todo);

  -- Free the old numbers first: one batch's new number can be another one's old number
  UPDATE work_orders SET wo_no = 'tmp-' || id, lot_no = nullif(btrim(lot_no), '') WHERE id = ANY (todo);

  FOR r IN SELECT * FROM batch_renumber ORDER BY (own_no IS NULL), (pieces_no IS NULL), created_at, id LOOP
    batch_no := r.own_no;
    IF batch_no IS NULL AND r.pieces_no IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM work_orders o WHERE o.id <> r.id AND lower(r.pieces_no) IN (lower(o.wo_no), lower(o.lot_no))
    ) THEN
      batch_no := r.pieces_no;
    END IF;
    IF batch_no IS NULL THEN
      SELECT coalesce(nullif(left(regexp_replace(coalesce(nullif(btrim(i.customer_part_no), ''), i.code), '\s+', '', 'g'), 36), ''), 'PART')
        INTO part FROM items i WHERE i.id = r.item_id;
      part := coalesce(part, 'PART');
      LOOP
        INSERT INTO number_sequences (entity_type, prefix, last_number, pad_length) VALUES ('BATCH:' || part, left(part, 20), 1, 1)
          ON CONFLICT (entity_type) DO UPDATE SET last_number = number_sequences.last_number + 1
          RETURNING last_number INTO n;
        batch_no := part || '-' || n || '-' || r.qty::float8::text;
        EXIT WHEN NOT EXISTS (SELECT 1 FROM work_orders o WHERE lower(batch_no) IN (lower(o.wo_no), lower(o.lot_no)))
          AND NOT EXISTS (SELECT 1 FROM production_lots pl WHERE lower(pl.lot_no) = lower(batch_no));
      END LOOP;
    END IF;
    UPDATE work_orders SET wo_no = batch_no, lot_no = batch_no WHERE id = r.id;
    IF r.old_no <> batch_no THEN
      INSERT INTO audit_logs (action, entity_type, entity_id, old_values_json, new_values_json)
        VALUES ('BATCH_RENUMBERED', 'work_order', r.id, json_build_object('number', r.old_no), json_build_object('number', batch_no));
    END IF;
  END LOOP;
END $$;
--> statement-breakpoint
-- The stock ledger keeps its own copy of the number it was issued to
UPDATE item_stock_ledger l SET reference_no = w.wo_no
  FROM work_orders w WHERE l.reference_type = 'WORK_ORDER' AND l.reference_id = w.id AND l.reference_no IS DISTINCT FROM w.wo_no;
