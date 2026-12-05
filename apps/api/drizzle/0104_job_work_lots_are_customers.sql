-- Job-work items received on a goods receipt (Receive Goods) were booked as our own stock. They are the customer's
-- material: the item's customer (else the sender of the GRN). Lots, their ledger lines and the receipts follow.
UPDATE "item_lots" l
SET "owner_type" = 'CUSTOMER', "customer_id" = COALESCE(i."customer_id", r."vendor_id")
FROM "items" i, "item_receipts" r
WHERE i."id" = l."item_id" AND r."id" = l."receipt_id"
  AND l."owner_type" = 'OWN' AND i."item_type" = 'JOB_WORK' AND r."source" = 'VENDOR';
--> statement-breakpoint
UPDATE "item_stock_ledger" s
SET "owner_type" = 'CUSTOMER', "customer_id" = l."customer_id"
FROM "item_lots" l
WHERE s."lot_id" = l."id" AND l."owner_type" = 'CUSTOMER' AND s."owner_type" = 'OWN';
--> statement-breakpoint
-- A receipt holding only such lines becomes the customer's receipt (mixed receipts keep their vendor)
UPDATE "item_receipts" r
SET "source" = 'CUSTOMER',
    "customer_id" = (SELECT l."customer_id" FROM "item_lots" l WHERE l."receipt_id" = r."id" AND l."customer_id" IS NOT NULL LIMIT 1),
    "vendor_id" = NULL
WHERE r."source" = 'VENDOR'
  AND EXISTS (SELECT 1 FROM "item_receipt_lines" rl JOIN "items" i ON i."id" = rl."item_id" WHERE rl."receipt_id" = r."id")
  AND NOT EXISTS (SELECT 1 FROM "item_receipt_lines" rl JOIN "items" i ON i."id" = rl."item_id" WHERE rl."receipt_id" = r."id" AND i."item_type" <> 'JOB_WORK')
  AND EXISTS (SELECT 1 FROM "item_lots" l WHERE l."receipt_id" = r."id" AND l."customer_id" IS NOT NULL);
