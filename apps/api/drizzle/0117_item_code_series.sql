-- Item codes are now one GJ- series per type: job work GJ-101, GJ-102…; own products GJ-1001, GJ-1002…
-- Items the app numbered itself (GI0001 / GJ0001) are renumbered in the order they were created; part codes somebody
-- typed stay. Copies of the code follow (setting approvals, the part's batch counter) and every change is audited.
-- Batch numbers, drawing numbers and printed papers keep what they were given.
DO $$
DECLARE
  r record;
  n integer;
  n_job integer := 100;
  n_own integer := 1000;
  new_code text;
BEGIN
  FOR r IN SELECT id, code, item_type, customer_part_no FROM items WHERE code ~ '^G[IJ][0-9]{4,}$' ORDER BY created_at, code LOOP
    n := CASE WHEN r.item_type = 'JOB_WORK' THEN n_job ELSE n_own END;
    LOOP
      n := n + 1;
      new_code := 'GJ-' || n;
      EXIT WHEN NOT EXISTS (SELECT 1 FROM items WHERE lower(code) = lower(new_code));
    END LOOP;
    IF r.item_type = 'JOB_WORK' THEN n_job := n; ELSE n_own := n; END IF;

    UPDATE items SET code = new_code WHERE id = r.id;
    UPDATE setting_approvals SET item_code = new_code WHERE item_code = r.code;
    -- Batches of a part without a customer part no. are named after the item code: the count goes on
    IF coalesce(btrim(r.customer_part_no), '') = '' THEN
      UPDATE number_sequences SET entity_type = 'BATCH:' || new_code, prefix = new_code
      WHERE entity_type = 'BATCH:' || r.code
        AND NOT EXISTS (SELECT 1 FROM number_sequences x WHERE x.entity_type = 'BATCH:' || new_code);
    END IF;
    INSERT INTO audit_logs (action, entity_type, entity_id, old_values_json, new_values_json)
    VALUES ('ITEM_CODE_CHANGED', 'item', r.id, json_build_object('code', r.code), json_build_object('code', new_code));
  END LOOP;

  -- The counters go on from the last number given (Admin → Settings → Auto counters shows them)
  UPDATE number_sequences SET prefix = 'GJ-', pad_length = 1, last_number = n_job WHERE entity_type = 'ITEM_GJ';
  IF NOT FOUND AND n_job > 100 THEN
    INSERT INTO number_sequences (entity_type, prefix, pad_length, last_number) VALUES ('ITEM_GJ', 'GJ-', 1, n_job);
  END IF;
  UPDATE number_sequences SET prefix = 'GJ-', pad_length = 1, last_number = n_own WHERE entity_type = 'ITEM_GI';
  IF NOT FOUND AND n_own > 1000 THEN
    INSERT INTO number_sequences (entity_type, prefix, pad_length, last_number) VALUES ('ITEM_GI', 'GJ-', 1, n_own);
  END IF;
END $$;
