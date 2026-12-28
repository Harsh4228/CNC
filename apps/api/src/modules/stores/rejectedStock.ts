// Dispatch → Rejects & Returns (read-only in Stores → Stock → Rejected): what was rejected at goods receipt and is still lying with us (it never counts as stock),
// per receipt line — items (customer's or bought) and raw material (GRN lines) — with what has already gone back.
// Each goes back from here: to the customer (their material) or the supplier (bought), on a return challan.
import { Request, Response, NextFunction } from 'express'
import { sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { success } from '@/utils/response'
import { customerFaultSql } from '@/modules/production/customerFault'

export type RejectedRow = {
  kind: 'ITEM' | 'MATERIAL' | 'BATCH' | 'OWN_BATCH'; lineId: string; code: string; name: string; unit: string | null
  partyId: string | null; partyName: string | null; toSupplier: boolean
  receiptNo: string; challanNo: string | null; receivedAt: string; reason: string | null
  rejected: number; returned: number; pending: number
  /** Bought goods kept as our scrap (case 1) — they are no longer with us either */
  scrapped: number
  /** Kept-as-scrap help: kg per unit (KG material = 1, a piece = its weight) and the material's scrap type */
  kgPerUnit: number | null; scrapTypeId: string | null
  /** BATCH: rejected for a material defect (the customer's fault) and in machining, still with us */
  rejMaterial?: number; rejOther?: number
}

export const listRejected = async (opts: { all?: boolean } = {}): Promise<RejectedRow[]> => {
  const rows = await db.execute(sql`
    select * from (
      -- Items: every inward / GRN item line (GRN item lines are booked here too)
      select 'ITEM' as kind, rl.id as "lineId", i.code, i.name, i.unit,
             coalesce(r.customer_id, r.vendor_id) as "partyId", p.name as "partyName", (r.source <> 'CUSTOMER') as "toSupplier",
             r.receipt_no as "receiptNo", r.challan_no as "challanNo", r.created_at as "receivedAt", rl.rejection_reason as reason,
             rl.qty_rejected::float as rejected,
             coalesce((select sum(mr.qty) from material_returns mr where mr.receipt_line_id = rl.id), 0)::float as returned,
             coalesce((select sum(rs.qty) from reject_scraps rs where rs.receipt_line_id = rl.id), 0)::float as scrapped,
             i.weight_kg::float as "kgPerUnit",
             (select m2.scrap_type_id from materials m2 where m2.id = i.raw_material_id) as "scrapTypeId"
      from item_receipt_lines rl
      join item_receipts r on r.id = rl.receipt_id
      join items i on i.id = rl.item_id
      left join vendors p on p.id = coalesce(r.customer_id, r.vendor_id)
      where rl.qty_rejected > 0
      union all
      -- Raw material rejected on a GRN (item lines are above)
      select 'MATERIAL', gi.id, m.code, m.name, m.unit,
             g.vendor_id, v.name, true,
             g.grn_no, g.challan_no, g.created_at, gi.rejection_reason,
             gi.qty_rejected::float,
             coalesce((select sum(mr.qty) from material_returns mr where mr.gr_item_id = gi.id), 0)::float,
             coalesce((select sum(rs.qty) from reject_scraps rs where rs.gr_item_id = gi.id), 0)::float,
             (case when upper(m.unit) in ('KG', 'KGS') then 1 else m.weight_per_piece_kg end)::float,
             m.scrap_type_id
      from gr_items gi
      join goods_receipts g on g.id = gi.gr_id
      join materials m on m.id = coalesce(gi.material_id, (select pi.material_id from po_items pi where pi.id = gi.po_item_id))
      left join vendors v on v.id = g.vendor_id
      where gi.qty_rejected > 0 and gi.item_id is null
      union all
      -- Batches of the customer's material: pieces rejected in machining / for a material defect, not sent back yet
      select 'BATCH', w.id, i.code, i.name, i.unit,
             cl.customer_id, c.name, false,
             w.wo_no, null, w.created_at, 'Rejected in the batch',
             count(pp.id)::float, 0::float, 0::float, null::float, null::uuid
      from work_orders w
      join items i on i.id = w.item_id
      join lateral (select l.customer_id from item_issues ii join item_lots l on l.id = ii.lot_id
                    where ii.wo_id = w.id and l.owner_type = 'CUSTOMER' and l.customer_id is not null limit 1) cl on true
      left join vendors c on c.id = cl.customer_id
      join production_lots pl on pl.wo_id = w.id
      join production_pieces pp on pp.lot_id = pl.id and pp.status in ('REJECTED', 'SCRAPPED') and pp.return_id is null
      where w.status <> 'CANCELLED'
      group by w.id, i.code, i.name, i.unit, cl.customer_id, c.name
      union all
      -- Batches of OUR material: pieces rejected in machining are our own scrap. Nothing goes back to anyone: the scrap is booked
      -- by weight when the batch completes, so "kept as scrap" = booked; what is still waiting is a batch not completed yet.
      select 'OWN_BATCH', w.id, i.code, i.name, i.unit,
             null::uuid, null::text, false,
             w.wo_no, null, w.created_at, 'Rejected in the batch (our material)',
             count(pp.id)::float, 0::float,
             (case when exists (select 1 from scrap_ledger sl where sl.wo_id = w.id and sl.txn_type = 'PRODUCED' and sl.source = 'REJECTION') then count(pp.id) else 0 end)::float,
             null::float, null::uuid
      from work_orders w
      join items i on i.id = w.item_id
      join production_lots pl on pl.wo_id = w.id
      join production_pieces pp on pp.lot_id = pl.id and pp.status in ('REJECTED', 'SCRAPPED') and pp.return_id is null
      where w.status <> 'CANCELLED'
        and not exists (select 1 from item_issues ii join item_lots l on l.id = ii.lot_id
                        where ii.wo_id = w.id and l.owner_type = 'CUSTOMER' and l.customer_id is not null)
      group by w.id, i.code, i.name, i.unit
    ) x
    order by "receivedAt" desc
    limit 2000`) as unknown as Omit<RejectedRow, 'pending'>[]
  // Batch rows: split into material defects / machining rejects (each is a stage of the return)
  const batchIds = rows.filter(r => r.kind === 'BATCH').map(r => r.lineId)
  const split = batchIds.length ? await db.execute(sql`
    select pl.wo_id as id,
           count(*) filter (where ${customerFaultSql('pp.reject_reason')})::int as m,
           count(*) filter (where not ${customerFaultSql('pp.reject_reason')})::int as o
    from production_pieces pp join production_lots pl on pl.id = pp.lot_id
    where pl.wo_id in ${sql`(${sql.join(batchIds.map(id => sql`${id}`), sql`, `)})`} and pp.status in ('REJECTED', 'SCRAPPED') and pp.return_id is null
    group by pl.wo_id`) as unknown as { id: string; m: number; o: number }[] : []
  const byWo = new Map(split.map(x => [x.id, x]))
  return rows
    .map(r => ({ ...(r.kind === 'BATCH' ? { rejMaterial: Number(byWo.get(r.lineId)?.m ?? 0), rejOther: Number(byWo.get(r.lineId)?.o ?? 0) } : {}), ...r, rejected: Number(r.rejected), returned: Number(r.returned), scrapped: Number(r.scrapped ?? 0),
      pending: Math.max(0, Math.round((Number(r.rejected) - Number(r.returned) - Number(r.scrapped ?? 0)) * 1000) / 1000) }))
    .filter(r => opts.all || r.pending > 0)
}

export const rejectedStockController = {
  /** GET /stores/rejected-stock?all=1 — rejected at receipt and still with us (all=1: also those fully gone back) */
  list: (req: Request, res: Response, next: NextFunction) => {
    listRejected({ all: req.query.all === '1' }).then(rows => success(res, rows)).catch(next)
  },
}
