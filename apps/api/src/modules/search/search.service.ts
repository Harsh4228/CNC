// Top bar → Search (Ctrl+K): one box that finds any record by its number, code or name — items, drawings,
// orders, lots, machines, people… Each kind is searched only when the user's role may open it
// (modules/access/permissions.ts), and every query runs on the company's own database (db).
import { sql, type SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import { hasAnyPermission } from '@/modules/access/rolePermissions'

export interface SearchHit {
  kind: string
  id: string
  title: string
  subtitle: string | null
  status: string | null
  href: string
}

interface Source {
  kind: string
  /** Any of these opens it */
  permissions: string[]
  /** Rows of { id, title, subtitle, status, href } matching the pattern (already %…%) */
  query: (p: string, limit: number) => SQL
}

const like = (p: string, ...cols: SQL[]) => sql.join(cols.map(c => sql`${c} ilike ${p}`), sql` or `)

// href: a detail page when the record has one, else its list opened with the search filled in (?q=)
const list = (path: string, no: SQL) => sql`${sql.raw(`'${path}?q='`)} || ${no}`

export const SOURCES: Source[] = [
  {
    kind: 'Item', permissions: ['items.view'],
    query: (p, n) => sql`select i.id, i.code as title,
        concat_ws(' · ', i.name, 'Cust ' || nullif(i.customer_part_no, ''),
          'Drg ' || nullif(i.drawing_no, '') || coalesce(' Rev ' || (select r.revision from drawings d join drawing_revisions r
            on r.drawing_id = d.id and r.is_current = true where d.item_id = i.id and d.is_primary = true order by r.created_at desc limit 1), ''),
          v.name) as subtitle, i.status,
        '/master/items/' || i.id as href
      from items i left join vendors v on v.id = i.customer_id
      where ${like(p, sql`i.code`, sql`i.name`, sql`i.customer_part_no`, sql`i.drawing_no`, sql`i.description`, sql`i.hsn_code`)}
      order by i.code limit ${n}`,
  },
  {
    kind: 'Drawing', permissions: ['engineering.view', 'items.view'],
    query: (p, n) => sql`select d.id, d.drawing_no as title, concat_ws(' · ', d.title, i.code) as subtitle, null as status,
        coalesce('/master/items/' || d.item_id, '/engineering/drawings?q=' || d.drawing_no) as href
      from drawings d left join items i on i.id = d.item_id
      where ${like(p, sql`d.drawing_no`, sql`d.title`)}
      order by d.drawing_no limit ${n}`,
  },
  {
    kind: 'Vendor / customer', permissions: ['vendors.view'],
    query: (p, n) => sql`select id, name as title, concat_ws(' · ', code, vendor_type, gst_number) as subtitle,
        case when is_active then null else 'INACTIVE' end as status, '/master/vendors/' || id as href
      from vendors where ${like(p, sql`code`, sql`name`, sql`gst_number`, sql`email`)}
      order by name limit ${n}`,
  },
  {
    kind: 'Machine', permissions: ['machines.view'],
    query: (p, n) => sql`select id, code as title, concat_ws(' · ', name, serial_no) as subtitle,
        case when is_active then null else 'INACTIVE' end as status, '/master/machines/' || id as href
      from machines where ${like(p, sql`code`, sql`name`, sql`serial_no`)}
      order by code limit ${n}`,
  },
  {
    kind: 'Employee', permissions: ['hr.view', 'hr.employees'],
    query: (p, n) => sql`select id, name as title, concat_ws(' · ', code, department) as subtitle,
        case when is_active then null else 'INACTIVE' end as status, '/hr/employees/' || id as href
      from employees where ${like(p, sql`code`, sql`name`, sql`email`)}
      order by name limit ${n}`,
  },
  {
    kind: 'Operation', permissions: ['operations.view'],
    query: (p, n) => sql`select id, code as title, name as subtitle, null as status, '/master/operations/' || id || '/edit' as href
      from operations where ${like(p, sql`code`, sql`name`)} order by code limit ${n}`,
  },
  {
    kind: 'Material', permissions: ['materials.view'],
    query: (p, n) => sql`select id, code as title, name as subtitle, null as status, '/master/materials/' || id || '/edit' as href
      from materials where ${like(p, sql`code`, sql`name`)} order by code limit ${n}`,
  },
  {
    kind: 'Tool', permissions: ['tools.view'],
    query: (p, n) => sql`select id, code as title, name as subtitle, null as status, '/master/tools/' || id || '/edit' as href
      from tools where ${like(p, sql`code`, sql`name`)} order by code limit ${n}`,
  },
  {
    kind: 'Cutting insert', permissions: ['tools.view'],
    query: (p, n) => sql`select id, code as title, name as subtitle, null as status, '/master/cutting-inserts/' || id || '/edit' as href
      from cutting_inserts where ${like(p, sql`code`, sql`name`)} order by code limit ${n}`,
  },
  {
    kind: 'Gauge', permissions: ['gauges.view'],
    query: (p, n) => sql`select id, code as title, concat_ws(' · ', name, certificate_no) as subtitle, null as status,
        '/master/gauges/' || id || '/edit' as href
      from gauges where ${like(p, sql`code`, sql`name`, sql`certificate_no`)} order by code limit ${n}`,
  },
  {
    kind: 'Customer RFQ', permissions: ['sales.view'],
    query: (p, n) => sql`select r.id, r.rfq_no as title, v.name as subtitle, r.status, '/sales/rfq/' || r.id as href
      from rfqs r left join vendors v on v.id = r.customer_id
      where ${like(p, sql`r.rfq_no`, sql`v.name`)} order by r.rfq_no desc limit ${n}`,
  },
  {
    kind: 'Quotation', permissions: ['sales.view'],
    query: (p, n) => sql`select q.id, q.quot_no as title, v.name as subtitle, q.status, '/sales/quotations/' || q.id as href
      from quotations q left join vendors v on v.id = q.customer_id
      where ${like(p, sql`q.quot_no`, sql`v.name`)} order by q.quot_no desc limit ${n}`,
  },
  {
    kind: 'Sales order', permissions: ['sales.view'],
    query: (p, n) => sql`select s.id, s.so_no as title, concat_ws(' · ', v.name, 'PO ' || nullif(s.customer_po_no, '')) as subtitle,
        s.status, '/sales/orders/' || s.id as href
      from sales_orders s left join vendors v on v.id = s.customer_id
      where ${like(p, sql`s.so_no`, sql`s.customer_po_no`, sql`v.name`)} order by s.so_no desc limit ${n}`,
  },
  {
    kind: 'Complaint', permissions: ['complaints.view'],
    query: (p, n) => sql`select c.id, c.complaint_no as title, concat_ws(' · ', v.name, left(c.description, 80)) as subtitle,
        c.status, ${list('/sales/complaints', sql`c.complaint_no`)} as href
      from customer_complaints c left join vendors v on v.id = c.customer_id
      where ${like(p, sql`c.complaint_no`, sql`c.description`)} order by c.complaint_no desc limit ${n}`,
  },
  {
    kind: 'Purchase order', permissions: ['procurement.view'],
    query: (p, n) => sql`select o.id, o.po_no as title, v.name as subtitle, o.status, '/procurement/purchase-orders/' || o.id as href
      from purchase_orders o left join vendors v on v.id = o.vendor_id
      where ${like(p, sql`o.po_no`, sql`v.name`)} order by o.po_no desc limit ${n}`,
  },
  {
    kind: 'Purchase RFQ', permissions: ['procurement.view'],
    query: (p, n) => sql`select id, rfq_no as title, title as subtitle, status, '/procurement/rfqs/' || id as href
      from purchase_rfqs where ${like(p, sql`rfq_no`, sql`title`)} order by rfq_no desc limit ${n}`,
  },
  {
    kind: 'Goods receipt', permissions: ['procurement.view'],
    query: (p, n) => sql`select g.id, g.grn_no as title, concat_ws(' · ', v.name, 'Challan ' || nullif(g.challan_no, '')) as subtitle,
        null as status, ${list('/procurement/grn', sql`g.grn_no`)} as href
      from goods_receipts g left join vendors v on v.id = g.vendor_id
      where ${like(p, sql`g.grn_no`, sql`g.challan_no`, sql`g.vehicle_no`, sql`v.name`)} order by g.grn_no desc limit ${n}`,
  },
  {
    kind: 'Batch', permissions: ['production.view'],
    query: (p, n) => sql`select w.id, w.wo_no as title, concat_ws(' · ', i.code, i.name) as subtitle,
        w.status, '/production/work-orders/' || w.id as href
      from work_orders w left join items i on i.id = w.item_id
      where ${like(p, sql`w.wo_no`, sql`w.lot_no`, sql`i.code`)} order by w.wo_no desc limit ${n}`,
  },
  {
    // Pieces added to a batch later under their own number (the batch's own number is found as the Batch above)
    kind: 'Lot', permissions: ['production.view'],
    query: (p, n) => sql`select l.id, l.lot_no as title, concat_ws(' · ', w.wo_no, i.code) as subtitle, l.status,
        coalesce('/production/work-orders/' || l.wo_id, '/quality/pieces?q=' || l.lot_no) as href
      from production_lots l left join work_orders w on w.id = l.wo_id left join items i on i.id = w.item_id
      where l.lot_no is distinct from w.wo_no and ${like(p, sql`l.lot_no`)} order by l.lot_no desc limit ${n}`,
  },
  {
    kind: 'Piece', permissions: ['quality.view', 'production.view'],
    query: (p, n) => sql`select pc.id, pc.serial_no as title, concat_ws(' · ', 'Batch ' || l.lot_no, 'Piece ' || pc.piece_no) as subtitle,
        null as status, ${list('/quality/pieces', sql`pc.serial_no`)} as href
      from production_pieces pc left join production_lots l on l.id = pc.lot_id
      where ${like(p, sql`pc.serial_no`)} order by pc.serial_no limit ${n}`,
  },
  {
    kind: 'Job card', permissions: ['production.view'],
    query: (p, n) => sql`select j.id, j.jc_no as title, m.code as subtitle, j.status, '/production/job-cards/' || j.id as href
      from job_cards j left join machines m on m.id = j.machine_id
      where ${like(p, sql`j.jc_no`)} order by j.jc_no desc limit ${n}`,
  },
  {
    kind: 'Inspection', permissions: ['quality.view'],
    query: (p, n) => sql`select id, inspection_no as title, null as subtitle, status, ${list('/quality/inspections', sql`inspection_no`)} as href
      from inspections where ${like(p, sql`inspection_no`)} order by inspection_no desc limit ${n}`,
  },
  {
    kind: 'NCR', permissions: ['quality.view'],
    query: (p, n) => sql`select id, ncr_no as title, left(description, 80) as subtitle, null as status, '/quality/ncr/' || id as href
      from ncr where ${like(p, sql`ncr_no`, sql`description`)} order by ncr_no desc limit ${n}`,
  },
  {
    kind: 'CAPA', permissions: ['quality.view'],
    query: (p, n) => sql`select id, capa_no as title, null as subtitle, status, ${list('/quality/capa', sql`capa_no`)} as href
      from capa where ${like(p, sql`capa_no`)} order by capa_no desc limit ${n}`,
  },
  {
    kind: 'NC program', permissions: ['engineering.view'],
    query: (p, n) => sql`select id, program_no as title, left(description, 80) as subtitle, null as status,
        ${list('/engineering/nc-programs', sql`program_no`)} as href
      from nc_programs where ${like(p, sql`program_no`, sql`description`)} order by program_no limit ${n}`,
  },
  {
    kind: 'Fixture', permissions: ['toolroom.view'],
    query: (p, n) => sql`select id, code as title, name as subtitle, status, '/toolroom/fixtures/' || id || '/edit' as href
      from fixture_assets where ${like(p, sql`code`, sql`name`)} order by code limit ${n}`,
  },
  {
    kind: 'Maintenance ticket', permissions: ['maintenance.view'],
    query: (p, n) => sql`select t.id, t.ticket_no as title, concat_ws(' · ', m.code, left(t.description, 60)) as subtitle, t.status,
        '/maintenance/tickets/' || t.id as href
      from maintenance_tickets t left join machines m on m.id = t.machine_id
      where ${like(p, sql`t.ticket_no`, sql`t.description`)} order by t.ticket_no desc limit ${n}`,
  },
  {
    kind: 'Spare part', permissions: ['maintenance.view'],
    query: (p, n) => sql`select id, code as title, concat_ws(' · ', name, part_no) as subtitle, null as status,
        ${list('/maintenance/spare-parts', sql`code`)} as href
      from spare_parts where ${like(p, sql`code`, sql`name`, sql`part_no`)} order by code limit ${n}`,
  },
  {
    kind: 'Dispatch note', permissions: ['dispatch.view'],
    query: (p, n) => sql`select d.id, d.dn_no as title, concat_ws(' · ', v.name, d.vehicle_no) as subtitle, d.status,
        ${list('/dispatch/notes', sql`d.dn_no`)} as href
      from dispatch_notes d left join vendors v on v.id = d.customer_id
      where ${like(p, sql`d.dn_no`, sql`d.vehicle_no`, sql`d.lr_no`, sql`d.eway_bill_no`)} order by d.dn_no desc limit ${n}`,
  },
  {
    kind: 'Invoice', permissions: ['dispatch.view', 'finance.view'],
    query: (p, n) => sql`select x.id, x.inv_no as title, v.name as subtitle, x.status, ${list('/dispatch/invoices', sql`x.inv_no`)} as href
      from invoices x left join vendors v on v.id = x.customer_id
      where ${like(p, sql`x.inv_no`)} order by x.inv_no desc limit ${n}`,
  },
  {
    kind: 'Customer return', permissions: ['dispatch.view'],
    query: (p, n) => sql`select r.id, r.return_no as title, v.name as subtitle, r.status, '/dispatch/customer-returns/' || r.id as href
      from customer_returns r left join vendors v on v.id = r.customer_id
      where ${like(p, sql`r.return_no`)} order by r.return_no desc limit ${n}`,
  },
  {
    kind: 'Scrap sale', permissions: ['scrap.view'],
    query: (p, n) => sql`select id, sale_no as title, buyer_name as subtitle, null as status, ${list('/scrap/sales', sql`sale_no`)} as href
      from scrap_sales where ${like(p, sql`sale_no`, sql`buyer_name`)} order by sale_no desc limit ${n}`,
  },
]

/** Escape % and _ so a typed "GJ_01" is searched as written */
export const likePattern = (q: string) => `%${q.trim().replace(/[\\%_]/g, c => `\\${c}`)}%`

export async function globalSearch(role: string, q: string, perKind = 6): Promise<SearchHit[]> {
  const p = likePattern(q)
  const allowed = SOURCES.filter(s => hasAnyPermission(role, s.permissions))
  const results = await Promise.all(allowed.map(async s => {
    // One kind failing (e.g. a column a module does not have yet) must not empty the whole search
    try {
      const rows = await db.execute(s.query(p, perKind)) as unknown as Omit<SearchHit, 'kind'>[]
      return rows.map(r => ({ ...r, id: String(r.id), kind: s.kind }))
    } catch (err) {
      console.error(`[search] ${s.kind}:`, (err as Error).message)
      return []
    }
  }))
  return results.flat()
}

export const searchKinds = () => SOURCES.map(s => s.kind)
