// Reports → Production time: how much operator time went into an item, a lot, a batch or a piece (or by operator),
// from the job timers (job_time_logs). Each row splits the time by what the operator was doing — setting, machining
// (cycle), loading / unloading, inspection, tool change, waiting, other — with the pieces made and minutes per piece.
// A timer still running counts up to now.
import { Request, Response, NextFunction } from 'express'
import { z } from 'zod'
import { sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { success } from '@/utils/response'

export const productionTimeQuery = z.object({
  groupBy: z.enum(['item', 'lot', 'batch', 'piece', 'operator']).default('batch'),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  itemId: z.string().uuid().optional(),
  woId: z.string().uuid().optional(),
  operatorId: z.string().uuid().optional(),
})
type Q = z.infer<typeof productionTimeQuery>

const KEY: Record<Q['groupBy'], string> = {
  item: 't.item_id::text',
  lot: "coalesce(t.lots, 'No stock lot')",
  batch: 't.wo_id::text',
  piece: "coalesce(t.piece_id::text, 'batch:' || t.wo_id::text)",
  operator: "coalesce(t.operator_id::text, 'none')",
}

export const productionTime = async (q: Q) => {
  const key = sql.raw(KEY[q.groupBy])
  const rows = await db.execute(sql`
    with t as (
      select l.activity, l.operator_id, l.piece_id, w.id as wo_id, w.wo_no, w.item_id, i.code as item_code, i.name as item_name,
             e.name as operator_name, pp.piece_no, jc.sequence as setup,
             (select string_agg(distinct il.lot_no, ', ') from item_issues ii join item_lots il on il.id = ii.lot_id where ii.wo_id = w.id) as lots,
             coalesce(l.duration_sec::float, extract(epoch from (coalesce(l.ended_at, now()) - l.started_at))) / 60.0 as min
      from job_time_logs l
      join job_cards jc on jc.id = l.job_card_id
      join work_orders w on w.id = jc.wo_id
      join items i on i.id = w.item_id
      left join employees e on e.id = l.operator_id
      left join production_pieces pp on pp.id = l.piece_id
      where true
        ${q.from ? sql`and l.started_at >= ${q.from}::date` : sql``}
        ${q.to ? sql`and l.started_at < ${q.to}::date + 1` : sql``}
        ${q.itemId ? sql`and w.item_id = ${q.itemId}` : sql``}
        ${q.woId ? sql`and w.id = ${q.woId}` : sql``}
        ${q.operatorId ? sql`and l.operator_id = ${q.operatorId}` : sql``}
    )
    select ${key} as key,
      min(t.item_code) as "itemCode", min(t.item_name) as "itemName",
      string_agg(distinct t.wo_no, ', ') as batches, string_agg(distinct t.lots, ', ') as lots,
      string_agg(distinct t.operator_name, ', ') as operators,
      min(t.piece_no) as "pieceNo", string_agg(distinct 'Setup ' || t.setup, ', ') as setups,
      count(distinct t.piece_id) filter (where t.activity = 'CYCLE')::int as pieces,
      round(sum(t.min) filter (where t.activity in ('SETUP', 'FIRST_PIECE'))::numeric, 1)::float as "settingMin",
      round(sum(t.min) filter (where t.activity = 'CYCLE')::numeric, 1)::float as "cycleMin",
      round(sum(t.min) filter (where t.activity in ('LOADING', 'UNLOADING'))::numeric, 1)::float as "loadMin",
      round(sum(t.min) filter (where t.activity = 'INSPECTION')::numeric, 1)::float as "inspectionMin",
      round(sum(t.min) filter (where t.activity = 'TOOL_CHANGE')::numeric, 1)::float as "toolChangeMin",
      round(sum(t.min) filter (where t.activity = 'WAITING')::numeric, 1)::float as "waitingMin",
      round(sum(t.min) filter (where t.activity in ('DEBURRING', 'OTHER'))::numeric, 1)::float as "otherMin",
      round(sum(t.min)::numeric, 1)::float as "totalMin",
      min(t.wo_id::text) as "woId", min(t.item_id::text) as "itemId"
    from t
    group by ${key}
    order by sum(t.min) desc
    limit 1000`) as unknown as Record<string, unknown>[]
  return rows.map(r => {
    const n = (v: unknown) => Number(v ?? 0)
    const pieces = n(r.pieces)
    return { ...r, settingMin: n(r.settingMin), cycleMin: n(r.cycleMin), loadMin: n(r.loadMin), inspectionMin: n(r.inspectionMin),
      toolChangeMin: n(r.toolChangeMin), waitingMin: n(r.waitingMin), otherMin: n(r.otherMin), totalMin: n(r.totalMin), pieces,
      perPieceMin: pieces ? Math.round((n(r.totalMin) / pieces) * 10) / 10 : null }
  })
}

export const productionTimeController = {
  /** GET /reports/production-time — operator time by item / lot / batch / piece / operator */
  list: (req: Request, res: Response, next: NextFunction) => {
    productionTime(req.query as unknown as Q).then(rows => success(res, rows)).catch(next)
  },
}
