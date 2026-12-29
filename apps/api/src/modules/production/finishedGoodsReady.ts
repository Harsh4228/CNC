// Production → finished goods, the easy way: every batch whose pieces passed their last operation and are not in
// finished goods yet, across all batches, in one list (Dispatch → Finished Goods → Ready to move). Each is
// moved with the same action as on the batch (POST /work-orders/:id/finished-goods), one by one or all.
import { sql } from 'drizzle-orm'
import { db } from '@/config/database'

export const finishedGoodsReady = async () => {
  const rows = await db.execute(sql`
    with last_op as (
      select distinct on (jc.wo_id) jc.wo_id, jc.id as job_card_id, jc.sequence, coalesce(o.name, jc.jc_no) as op_name
      from job_cards jc left join operations o on o.id = jc.operation_id
      where jc.skipped_at is null
      order by jc.wo_id, jc.sequence desc
    ), done as (
      select l.wo_id, count(*)::int as ok
      from last_op l join piece_operations po on po.job_card_id = l.job_card_id and po.status = 'OK'
      join production_pieces pp on pp.id = po.piece_id and pp.status not in ('RETURNED', 'REWORK')
      group by l.wo_id
    )
    select w.id as "woId", w.wo_no as "woNo", w.status, w.qty::float as qty, w.due_date as "dueDate",
           i.id as "itemId", i.code as "itemCode", i.name as "itemName", i.unit,
           coalesce(cs.name, ic.name) as "customerName", so.so_no as "soNo",
           l.op_name as "lastOperation",
           (select string_agg(pl.lot_no, ', ' order by pl.created_at) from production_lots pl where pl.wo_id = w.id) as "batchNo",
           d.ok as "okAtLast",
           coalesce((select sum(fg.qty) from finished_goods fg where fg.wo_id = w.id), 0)::float as moved,
           greatest(d.ok - coalesce((select sum(fg.qty) from finished_goods fg where fg.wo_id = w.id), 0), 0)::int as ready
    from done d
    join work_orders w on w.id = d.wo_id
    join last_op l on l.wo_id = w.id
    join items i on i.id = w.item_id
    left join sales_orders so on so.id = w.so_id
    left join vendors cs on cs.id = so.customer_id
    left join vendors ic on ic.id = i.customer_id
    where w.status in ('RELEASED', 'IN_PROGRESS', 'COMPLETED', 'CLOSED')
      and d.ok > coalesce((select sum(fg.qty) from finished_goods fg where fg.wo_id = w.id), 0)
    order by w.due_date asc nulls last, w.wo_no`) as unknown as Record<string, unknown>[]
  return rows
}
