-- Corner / insert / tool changes booked at the machines before usage was always counted were written with qty 0
-- ("none in the crib"), so they never showed as Used. Count each as 1 used: the line becomes -1 and the item's
-- balance goes down by 1 (below 0 = used, not entered — the screens show 0 on the shelf + "N used, not entered").
UPDATE "cutting_inserts" ci SET "current_stock" = ci."current_stock" - x.n
FROM (SELECT "insert_id" AS id, count(*)::int AS n FROM "tooling_ledger"
      WHERE "txn_type" = 'ISSUE' AND "qty" = 0 AND "insert_id" IS NOT NULL AND "reason" LIKE '%none in the crib%' GROUP BY "insert_id") x
WHERE ci."id" = x.id;--> statement-breakpoint
UPDATE "tools" t SET "stock_qty" = t."stock_qty" - x.n
FROM (SELECT "tool_id" AS id, count(*)::int AS n FROM "tooling_ledger"
      WHERE "txn_type" = 'ISSUE' AND "qty" = 0 AND "tool_id" IS NOT NULL AND "reason" LIKE '%none in the crib%' GROUP BY "tool_id") x
WHERE t."id" = x.id;--> statement-breakpoint
UPDATE "tooling_ledger" SET "qty" = -1, "balance_after" = "balance_after" - 1,
  "reason" = replace("reason", 'none in the crib', 'not in the entered stock')
WHERE "txn_type" = 'ISSUE' AND "qty" = 0 AND "reason" LIKE '%none in the crib%';
