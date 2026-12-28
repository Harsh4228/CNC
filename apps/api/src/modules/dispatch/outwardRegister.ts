// Dispatch → Outward register: everything that left the shop, in one list, newest first — finished goods on a dispatch note,
// material sent back on a return challan (customer's material, or rejected / bought goods back to the supplier), scrap
// sold (with its tax invoice), and goods sent out for job work. Each line says which document it left on and which invoice,
// e-way bill and vehicle go with it. Read only: every movement is made on its own screen, this is where they are all seen.
import { sql } from 'drizzle-orm'
import { db } from '@/config/database'

export const OUTWARD_KINDS = ['DISPATCH', 'RETURN', 'SCRAP', 'JOB_WORK'] as const
export type OutwardKind = (typeof OUTWARD_KINDS)[number]

export interface OutwardRow {
  kind: OutwardKind; docId: string; docNo: string; docDate: string; party: string | null; items: string | null
  qty: number; unit: string; amount: number | null; vehicleNo: string | null; ewayBillNo: string | null
  invoiceId: string | null; invoiceNo: string | null; status: string
}

export interface OutwardQuery { from?: string; to?: string; kind?: OutwardKind }
const MAX_ROWS = 1000

export const outwardRegister = async (q: OutwardQuery) => {
  const from = q.from ? sql`${q.from}::date` : sql`'1900-01-01'::date`
  // `to` is a whole day: up to, not including, the day after
  const to = q.to ? sql`(${q.to}::date + 1)` : sql`'2999-01-01'::date`
  const want = (k: OutwardKind) => !q.kind || q.kind === k
  const parts = [
    want('DISPATCH') && sql`
      select 'DISPATCH'::text as kind, dn.id::text as "docId", dn.dn_no::text as "docNo", coalesce(dn.dispatch_date, dn.created_at) as "docDate",
             c.name::text as party,
             (select string_agg(distinct i.code, ', ') from dispatch_items di join items i on i.id = di.item_id where di.dn_id = dn.id)::text as items,
             coalesce(dn.total_qty, 0)::float as qty, 'pcs'::text as unit,
             (select inv.total_amount::float from invoices inv where inv.dn_id = dn.id and inv.status <> 'CANCELLED' order by inv.created_at limit 1) as amount,
             dn.vehicle_no::text as "vehicleNo", dn.eway_bill_no::text as "ewayBillNo",
             (select inv.id::text from invoices inv where inv.dn_id = dn.id and inv.status <> 'CANCELLED' order by inv.created_at limit 1) as "invoiceId",
             (select inv.inv_no::text from invoices inv where inv.dn_id = dn.id and inv.status <> 'CANCELLED' order by inv.created_at limit 1) as "invoiceNo",
             dn.status::text as status
      from dispatch_notes dn join vendors c on c.id = dn.customer_id
      where dn.status in ('DISPATCHED', 'DELIVERED')`,
    want('RETURN') && sql`
      select 'RETURN'::text, mr.id::text, mr.return_no::text, mr.return_date,
             v.name::text, coalesce(i.code, m.code)::text, mr.qty::float, coalesce(i.unit, m.unit, 'pcs')::text,
             (mr.qty * mr.value_per_piece)::float, mr.vehicle_no::text, null::text,
             inv.id::text, inv.inv_no::text,
             (case when mr.return_type = 'SUPPLIER' then 'TO SUPPLIER' else 'TO CUSTOMER' end)::text
      from material_returns mr join vendors v on v.id = mr.customer_id
      left join items i on i.id = mr.item_id left join materials m on m.id = mr.material_id
      left join invoices inv on inv.id = mr.invoice_id and inv.status <> 'CANCELLED'`,
    want('SCRAP') && sql`
      select 'SCRAP'::text, ss.id::text, ss.sale_no::text, ss.sale_date,
             ss.buyer_name::text, st.name::text, ss.qty_kg::float, 'kg'::text,
             ss.amount::float, ss.vehicle_no::text, ss.eway_bill_no::text,
             inv.id::text, inv.inv_no::text,
             (case when ss.cancelled_at is not null then 'CANCELLED' else 'SOLD' end)::text
      from scrap_sales ss join scrap_types st on st.id = ss.scrap_type_id
      left join invoices inv on inv.id = ss.invoice_id`,
    want('JOB_WORK') && sql`
      select 'JOB_WORK'::text, jw.id::text, jw.challan_no::text, jw.challan_date,
             v.name::text, i.code::text, jw.qty_sent::float, coalesce(jw.unit, 'pcs')::text,
             (jw.qty_sent * jw.value_per_piece)::float, jw.vehicle_no::text, null::text,
             null::text, null::text,
             'SENT OUT'::text
      from job_work_challans jw join vendors v on v.id = jw.vendor_id join items i on i.id = jw.item_id`,
  ].filter((p): p is NonNullable<typeof p> => !!p)
  if (!parts.length) return { rows: [] as OutwardRow[], truncated: false, totals: [] as { kind: string; docs: number; qty: number; amount: number }[] }

  const rows = await db.execute(sql`
    select * from (${sql.join(parts, sql` union all `)}) x
    where "docDate" >= ${from} and "docDate" < ${to}
    order by "docDate" desc, "docNo" desc
    limit ${MAX_ROWS + 1}`) as unknown as OutwardRow[]
  const truncated = rows.length > MAX_ROWS
  const list = rows.slice(0, MAX_ROWS).map((r) => ({ ...r, qty: Number(r.qty), amount: r.amount === null ? null : Number(r.amount) }))
  const byKind = new Map<string, { docs: number; qty: number; amount: number }>()
  for (const r of list) {
    if (r.status === 'CANCELLED') continue
    const t = byKind.get(r.kind) ?? { docs: 0, qty: 0, amount: 0 }
    t.docs += 1; t.qty += r.qty; t.amount += r.amount ?? 0
    byKind.set(r.kind, t)
  }
  return {
    rows: list, truncated,
    totals: [...byKind].map(([kind, t]) => ({ kind, docs: t.docs, qty: Math.round(t.qty * 1000) / 1000, amount: Math.round(t.amount * 100) / 100 })),
  }
}
