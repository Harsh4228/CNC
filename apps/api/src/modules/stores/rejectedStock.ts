// Stores → Stock → Rejected: what was rejected at goods receipt and is still lying with us (it never counts as stock),
// per receipt line — items (customer's or bought) and raw material (GRN lines) — with what has already gone back.
// Each goes back from here: to the customer (their material) or the supplier (bought), on a return challan.
import { Request, Response, NextFunction } from 'express'
import { sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { success } from '@/utils/response'

export type RejectedRow = {
  kind: 'ITEM' | 'MATERIAL'; lineId: string; code: string; name: string; unit: string | null
  partyId: string | null; partyName: string | null; toSupplier: boolean
  receiptNo: string; challanNo: string | null; receivedAt: string; reason: string | null
  rejected: number; returned: number; pending: number
}

export const listRejected = async (opts: { all?: boolean } = {}): Promise<RejectedRow[]> => {
  const rows = await db.execute(sql`
    select * from (
      -- Items: every inward / GRN item line (GRN item lines are booked here too)
      select 'ITEM' as kind, rl.id as "lineId", i.code, i.name, i.unit,
             coalesce(r.customer_id, r.vendor_id) as "partyId", p.name as "partyName", (r.source <> 'CUSTOMER') as "toSupplier",
             r.receipt_no as "receiptNo", r.challan_no as "challanNo", r.created_at as "receivedAt", rl.rejection_reason as reason,
             rl.qty_rejected::float as rejected,
             coalesce((select sum(mr.qty) from material_returns mr where mr.receipt_line_id = rl.id), 0)::float as returned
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
             coalesce((select sum(mr.qty) from material_returns mr where mr.gr_item_id = gi.id), 0)::float
      from gr_items gi
      join goods_receipts g on g.id = gi.gr_id
      join materials m on m.id = coalesce(gi.material_id, (select pi.material_id from po_items pi where pi.id = gi.po_item_id))
      left join vendors v on v.id = g.vendor_id
      where gi.qty_rejected > 0 and gi.item_id is null
    ) x
    order by "receivedAt" desc
    limit 2000`) as unknown as Omit<RejectedRow, 'pending'>[]
  return rows
    .map(r => ({ ...r, rejected: Number(r.rejected), returned: Number(r.returned), pending: Math.max(0, Math.round((Number(r.rejected) - Number(r.returned)) * 1000) / 1000) }))
    .filter(r => opts.all || r.pending > 0)
}

export const rejectedStockController = {
  /** GET /stores/rejected-stock?all=1 — rejected at receipt and still with us (all=1: also those fully gone back) */
  list: (req: Request, res: Response, next: NextFunction) => {
    listRejected({ all: req.query.all === '1' }).then(rows => success(res, rows)).catch(next)
  },
}
