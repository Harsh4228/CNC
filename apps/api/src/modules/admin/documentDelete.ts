// Permanent delete of documents (enquiries, quotations, orders, work orders, receipts, invoices, tickets…) together
// with everything that came from them. The rows to delete are found from the database's own foreign keys (so a new
// table is covered without changing this file): every row that points at the document — directly or through other
// such rows — goes with it, deepest first. Master data (customers, items, machines, people…) is never deleted this
// way: if a master row would have to go, the document is refused and the reason is named.
// A preview lists what would be deleted before the user types the password.
import { sql } from 'drizzle-orm'
import type { Db } from '@/modules/engineering/drawingLinks'

/** Top-level documents a list screen shows, with the column that holds their number */
export const DOCUMENTS = {
  rfqs: { label: 'Enquiry (RFQ)', table: 'rfqs', no: 'rfq_no' },
  quotations: { label: 'Quotation', table: 'quotations', no: 'quot_no' },
  'sales-orders': { label: 'Sales order', table: 'sales_orders', no: 'so_no' },
  complaints: { label: 'Customer complaint', table: 'customer_complaints', no: 'complaint_no' },
  'work-orders': { label: 'Work order', table: 'work_orders', no: 'wo_no' },
  'material-requests': { label: 'Material request', table: 'material_requests', no: 'request_no' },
  'purchase-rfqs': { label: 'Purchase RFQ', table: 'purchase_rfqs', no: 'rfq_no' },
  'purchase-orders': { label: 'Purchase order', table: 'purchase_orders', no: 'po_no' },
  'goods-receipts': { label: 'Goods receipt', table: 'goods_receipts', no: 'grn_no' },
  'material-lots': { label: 'Material lot', table: 'material_lots', no: 'lot_no' },
  'material-issues': { label: 'Material issue', table: 'material_issues', no: 'issue_no' },
  'item-receipts': { label: 'Item receipt', table: 'item_receipts', no: 'receipt_no' },
  'dispatch-notes': { label: 'Dispatch note', table: 'dispatch_notes', no: 'dn_no' },
  invoices: { label: 'Invoice', table: 'invoices', no: 'inv_no' },
  payments: { label: 'Payment', table: 'payments', no: 'reference_no' },
  'customer-returns': { label: 'Customer return', table: 'customer_returns', no: 'return_no' },
  'credit-notes': { label: 'Credit note', table: 'credit_notes', no: 'note_no' },
  'debit-notes': { label: 'Debit note', table: 'debit_notes', no: 'note_no' },
  'job-work-challans': { label: 'Job-work challan', table: 'job_work_challans', no: 'challan_no' },
  'maintenance-tickets': { label: 'Maintenance ticket', table: 'maintenance_tickets', no: 'ticket_no' },
  inspections: { label: 'Inspection', table: 'inspections', no: 'inspection_no' },
  ncrs: { label: 'NCR', table: 'ncr', no: 'ncr_no' },
  capas: { label: 'CAPA', table: 'capa', no: 'capa_no' },
  'setting-approvals': { label: 'Setting approval', table: 'setting_approvals', no: 'approval_no' },
  'safety-incidents': { label: 'Safety incident', table: 'safety_incidents', no: 'incident_no' },
  'scrap-sales': { label: 'Scrap sale', table: 'scrap_sales', no: 'sale_no' },
  drawings: { label: 'Drawing', table: 'drawings', no: 'drawing_no' },
} as const
export type DocumentKey = keyof typeof DOCUMENTS
export const DOCUMENT_KEYS = Object.keys(DOCUMENTS) as DocumentKey[]

/** Master data and settings: never deleted as part of a document */
const PROTECTED = new Set([
  'customers', 'vendors', 'machines', 'items', 'materials', 'tools', 'cutting_inserts', 'gauges', 'operations', 'shifts',
  'scrap_types', 'cost_heads', 'fixture_assets', 'employees', 'users', 'roles', 'role_permissions', 'item_routings',
  'routing_operations', 'routing_snapshots', 'nc_programs', 'nc_program_versions', 'work_instructions',
  'work_instruction_versions', 'system_configs', 'number_sequences', 'machine_type_rates', 'machine_costs',
  'machine_pm_schedules', 'spare_parts', 'reject_reasons', 'shop_costs', 'item_bom', 'item_documents',
  'machine_connections', 'portal_access', 'employee_pay', 'employee_certifications',
])

interface Fk { child: string; childCol: string; parentCol: string; onDelete: string }

/** Foreign keys of the company database: parent table → the columns that point at it */
const fkGraph = async (tx: Db) => {
  const rows = await tx.execute(sql`
    select cl.relname as child, pcl.relname as parent, a.attname as child_col, pa.attname as parent_col, c.confdeltype as on_delete
    from pg_constraint c
    join pg_class cl on cl.oid = c.conrelid
    join pg_class pcl on pcl.oid = c.confrelid
    join pg_namespace n on n.oid = cl.relnamespace and n.nspname = 'public'
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    join pg_attribute pa on pa.attrelid = c.confrelid and pa.attnum = c.confkey[1]
    where c.contype = 'f' and array_length(c.conkey, 1) = 1`) as unknown as { child: string; parent: string; child_col: string; parent_col: string; on_delete: string }[]
  const byParent = new Map<string, Fk[]>()
  for (const r of rows) {
    const list = byParent.get(r.parent) ?? []
    list.push({ child: r.child, childCol: r.child_col, parentCol: r.parent_col, onDelete: r.on_delete })
    byParent.set(r.parent, list)
  }
  const idTables = await tx.execute(sql`
    select table_name from information_schema.columns where table_schema = 'public' and column_name = 'id'`) as unknown as { table_name: string }[]
  return { byParent, hasId: new Set(idTables.map(t => t.table_name)) }
}

const ident = (name: string) => sql.identifier(name)

export interface DeletePlan {
  /** table → row ids to delete (the document's own table included) */
  rows: Map<string, string[]>
  /** Rows of tables without an id column, deleted by their foreign key */
  leaves: { table: string; col: string; ids: string[] }[]
  /** Why it cannot be deleted (a master row points at it) */
  blocked: string | null
}

/** Everything that would be deleted with these documents (read-only) */
export const planDocumentDelete = async (tx: Db, table: string, ids: string[]): Promise<DeletePlan> => {
  const { byParent, hasId } = await fkGraph(tx)
  const rows = new Map<string, Set<string>>([[table, new Set(ids)]])
  const leaves: DeletePlan['leaves'] = []
  const queue: [string, string[]][] = [[table, ids]]
  while (queue.length) {
    const [parent, parentIds] = queue.shift()!
    for (const fk of byParent.get(parent) ?? []) {
      // Set null / set default: the database takes care of them
      if (fk.onDelete === 'n' || fk.onDelete === 'd' || fk.parentCol !== 'id') continue
      if (!hasId.has(fk.child)) {
        const [{ n }] = await tx.execute(sql`select count(*)::int as n from ${ident(fk.child)} where ${ident(fk.childCol)} in ${parentIds}`) as unknown as { n: number }[]
        if (n) leaves.push({ table: fk.child, col: fk.childCol, ids: parentIds })
        continue
      }
      const found = await tx.execute(sql`select id::text as id from ${ident(fk.child)} where ${ident(fk.childCol)} in ${parentIds}`) as unknown as { id: string }[]
      if (!found.length) continue
      if (PROTECTED.has(fk.child)) {
        return { rows: new Map(), leaves: [], blocked: `${found.length} ${fk.child.replace(/_/g, ' ')} record(s) point at it — master data is never deleted with a document` }
      }
      const seen = rows.get(fk.child) ?? new Set<string>()
      const fresh = found.map(f => f.id).filter(id => !seen.has(id))
      if (!fresh.length) continue
      fresh.forEach(id => seen.add(id))
      rows.set(fk.child, seen)
      queue.push([fk.child, fresh])
    }
  }
  return { rows: new Map([...rows].map(([t, s]) => [t, [...s]])), leaves, blocked: null }
}

/** Rows per table, the document's own table left out — for the preview */
export const planSummary = (plan: DeletePlan, ownTable: string) =>
  [...plan.rows].filter(([t]) => t !== ownTable).map(([t, ids]) => ({ table: t, label: t.replace(/_/g, ' '), count: ids.length }))
    .concat(plan.leaves.map(l => ({ table: l.table, label: l.table.replace(/_/g, ' '), count: 0 })))
    .sort((a, b) => b.count - a.count)

/**
 * Deletes the plan: leaf rows first, then every table whose rows nothing else in the plan still points at, round
 * after round (each attempt in a savepoint, so a table that must wait is simply tried again next round).
 */
export const executeDocumentDelete = async (tx: Db, plan: DeletePlan) => {
  for (const l of plan.leaves) await tx.execute(sql`delete from ${ident(l.table)} where ${ident(l.col)} in ${l.ids}`)
  const pending = new Map(plan.rows)
  for (let round = 0; pending.size && round < 50; round++) {
    let progress = false
    for (const [table, ids] of [...pending]) {
      try {
        await tx.transaction(async (sp) => {
          for (let i = 0; i < ids.length; i += 500) await sp.execute(sql`delete from ${ident(table)} where id in ${ids.slice(i, i + 500)}`)
        })
        pending.delete(table)
        progress = true
      } catch (err) {
        const code = (err as { code?: string; cause?: { code?: string } }).code ?? (err as { cause?: { code?: string } }).cause?.code
        if (code !== '23503') throw err
      }
    }
    if (!progress) break
  }
  if (pending.size) throw new Error(`Could not delete: ${[...pending.keys()].join(', ')} are still used by other records`)
}
