// Admin → permanent delete (one or many records of a list). Deactivate stays the everyday action; this removes rows
// for good — test data before a hand-over, a duplicate entered by mistake. Rules:
//   - permission admin.permanentDelete (Admin only by default; privileged, so only an Admin can hand it out) and the
//     user's own password again (X-Confirm-Password, middleware/confirmPassword);
//   - each record goes in its own savepoint: what the record owns (an item's drawings, routing and programs, a
//     machine's costs and PM plans…) goes with it; a record that other records still use (an order, a job card, a
//     ledger row) is NOT deleted and the answer says what uses it — delete those first, or deactivate instead;
//   - every deleted record is audited with its main fields; files on disk are removed after the commit.
import { Request, Response, NextFunction } from 'express'
import { z } from 'zod'
import { returnBatchStockTx } from '@/modules/stores/batchStock'
import { cancelScrapSalesOfInvoice } from '@/modules/dispatch/scrapSale'
import { eq, inArray, sql } from 'drizzle-orm'
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core'
import { db } from '@/config/database'
import { insertIssues, machineInsertSeats, machineToolEvents, toolConsumptionLogs, toolingLedger, toolIssues } from '@/db/schema'
import {
  vendors, machines, items, materials, tools, cuttingInserts, gauges, operations, shifts, scrapTypes,
  costHeads, fixtureAssets, fixtureMaintenanceLog, employees, users, machineCosts, machinePmSchedules,
  employeeCertifications, employeePay, trainingRecords, itemDocuments, itemBom, itemRoutings, routingOperations,
  routingSnapshots, drawings, drawingRevisions, ncPrograms, ncProgramVersions, workInstructions, ppapDocuments,
  ppapRequirements, ncProveOutEntries,
} from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { writeAudit } from '@/services/auditLog'
import { deleteTrackedFile } from '@/platform/uploads'
import { deleteRecordPhotos } from '@/modules/master/recordPhotos'
import type { Db } from '@/modules/engineering/drawingLinks'
import { DOCUMENTS, DOCUMENT_KEYS, planDocumentDelete, planSummary, executeDocumentDelete, type DocumentKey } from './documentDelete'

/** What the owned rows of a record are, deleted before it (files listed for removal after the commit) */
type Cleanup = (tx: Db, id: string) => Promise<string[]>

interface Entity {
  label: string
  table: PgTable
  idCol: PgColumn
  /** How the record is named in messages and the audit log */
  nameCols: Record<string, PgColumn>
  cleanup?: Cleanup
}

const none: Cleanup = async () => []

/** An item and the engineering made for it: routing (steps, tools, gauges, snapshots), drawings and their
 *  revisions (extractions, dimensions, queries go with them), NC programs and work instructions, documents, BOM,
 *  PPAP. Orders, batches, job cards, stock and invoices that use the item stop the delete. */
const itemCleanup: Cleanup = async (tx, id) => {
  const files: string[] = []
  const routings = await tx.select({ id: itemRoutings.id }).from(itemRoutings).where(eq(itemRoutings.itemId, id))
  const routingIds = routings.map(r => r.id)
  const programs = await tx.select({ id: ncPrograms.id }).from(ncPrograms).where(eq(ncPrograms.itemId, id))
  if (programs.length) {
    const ids = programs.map(p => p.id)
    const vers = await tx.select({ f: ncProgramVersions.filePath }).from(ncProgramVersions).where(inArray(ncProgramVersions.ncProgramId, ids))
    files.push(...vers.flatMap(v => (v.f ? [v.f] : [])))
    const verIds = (await tx.select({ id: ncProgramVersions.id }).from(ncProgramVersions).where(inArray(ncProgramVersions.ncProgramId, ids))).map(v => v.id)
    if (verIds.length) await tx.delete(ncProveOutEntries).where(inArray(ncProveOutEntries.ncProgramVersionId, verIds))
    await tx.delete(ncProgramVersions).where(inArray(ncProgramVersions.ncProgramId, ids))
    await tx.delete(ncPrograms).where(inArray(ncPrograms.id, ids))
  }
  await tx.delete(workInstructions).where(eq(workInstructions.itemId, id))
  if (routingIds.length) {
    await tx.delete(routingSnapshots).where(inArray(routingSnapshots.routingId, routingIds))
    // operation tools / gauges and work instructions go with their step (on delete cascade)
    await tx.delete(routingOperations).where(inArray(routingOperations.routingId, routingIds))
    await tx.delete(itemRoutings).where(inArray(itemRoutings.id, routingIds))
  }
  const dwgs = await tx.select({ id: drawings.id }).from(drawings).where(eq(drawings.itemId, id))
  if (dwgs.length) {
    const ids = dwgs.map(d => d.id)
    const revs = await tx.select({ f: drawingRevisions.filePath, m: drawingRevisions.modelFilePath }).from(drawingRevisions).where(inArray(drawingRevisions.drawingId, ids))
    files.push(...revs.flatMap(r => [r.f, r.m].filter((x): x is string => !!x)))
    await tx.update(drawingRevisions).set({ castingRevisionId: null }).where(inArray(drawingRevisions.drawingId, ids))
    await tx.delete(drawingRevisions).where(inArray(drawingRevisions.drawingId, ids))
    await tx.delete(drawings).where(inArray(drawings.id, ids))
  }
  const docs = await tx.select({ f: itemDocuments.filePath }).from(itemDocuments).where(eq(itemDocuments.itemId, id))
  files.push(...docs.map(d => d.f))
  await tx.delete(itemDocuments).where(eq(itemDocuments.itemId, id))
  await tx.delete(itemBom).where(eq(itemBom.itemId, id))
  const ppap = await tx.select({ f: ppapDocuments.filePath }).from(ppapDocuments).where(eq(ppapDocuments.itemId, id))
  files.push(...ppap.flatMap(p => (p.f ? [p.f] : [])))
  await tx.delete(ppapDocuments).where(eq(ppapDocuments.itemId, id))
  await tx.delete(ppapRequirements).where(eq(ppapRequirements.itemId, id))
  return files
}

export const ENTITIES = {
  customers: { label: 'Customer', table: vendors, idCol: vendors.id, nameCols: { code: vendors.code, name: vendors.name }, cleanup: (tx, id) => deleteRecordPhotos(tx, 'vendor', id) },
  vendors: { label: 'Vendor', table: vendors, idCol: vendors.id, nameCols: { code: vendors.code, name: vendors.name }, cleanup: (tx, id) => deleteRecordPhotos(tx, 'vendor', id) },
  machines: {
    label: 'Machine', table: machines, idCol: machines.id, nameCols: { code: machines.code, name: machines.name },
    cleanup: async (tx, id) => {
      await tx.delete(machineCosts).where(eq(machineCosts.machineId, id))
      await tx.delete(machinePmSchedules).where(eq(machinePmSchedules.machineId, id))
      await tx.delete(employeeCertifications).where(eq(employeeCertifications.machineId, id))
      return []
    },
  },
  /** A drawing of the Ballooning module (one that belongs to no item): its revisions, files, dimensions and balloons.
   *  An item's drawing is deleted from the item. */
  ballooning: {
    label: 'Ballooning drawing', table: drawings, idCol: drawings.id, nameCols: { code: drawings.drawingNo, name: drawings.title },
    cleanup: async (tx, id) => {
      const [d] = await tx.select({ itemId: drawings.itemId }).from(drawings).where(eq(drawings.id, id)).limit(1)
      if (d?.itemId) throw new AppError('This drawing belongs to an item — delete it from the item', 409)
      const revs = await tx.select({ f: drawingRevisions.filePath, m: drawingRevisions.modelFilePath }).from(drawingRevisions).where(eq(drawingRevisions.drawingId, id))
      await tx.update(drawingRevisions).set({ castingRevisionId: null }).where(eq(drawingRevisions.drawingId, id))
      await tx.delete(drawingRevisions).where(eq(drawingRevisions.drawingId, id))
      return revs.flatMap(r => [r.f, r.m].filter((x): x is string => !!x))
    },
  },
  items: { label: 'Item', table: items, idCol: items.id, nameCols: { code: items.code, name: items.name }, cleanup: itemCleanup },
  materials: { label: 'Material', table: materials, idCol: materials.id, nameCols: { code: materials.code, name: materials.name } },
  // A tool / insert goes with its own history (stock movements, issues, changes at the machines, wear logs);
  // a routing step that uses it still stops the delete
  tools: {
    label: 'Tool', table: tools, idCol: tools.id, nameCols: { code: tools.code, name: tools.name },
    cleanup: async (tx, id) => {
      await tx.update(machineToolEvents).set({ newToolId: null }).where(eq(machineToolEvents.newToolId, id))
      await tx.delete(machineToolEvents).where(eq(machineToolEvents.toolId, id))
      await tx.delete(machineInsertSeats).where(eq(machineInsertSeats.toolId, id))
      await tx.delete(toolConsumptionLogs).where(eq(toolConsumptionLogs.toolId, id))
      await tx.delete(toolingLedger).where(eq(toolingLedger.toolId, id))
      await tx.delete(toolIssues).where(eq(toolIssues.toolId, id))
      return deleteRecordPhotos(tx, 'tool', id)
    },
  },
  'cutting-inserts': {
    label: 'Cutting insert', table: cuttingInserts, idCol: cuttingInserts.id, nameCols: { code: cuttingInserts.code, name: cuttingInserts.name },
    cleanup: async (tx, id) => {
      await tx.update(machineToolEvents).set({ insertId: null, seatId: null }).where(eq(machineToolEvents.insertId, id))
      const seats = await tx.select({ id: machineInsertSeats.id }).from(machineInsertSeats).where(eq(machineInsertSeats.insertId, id))
      if (seats.length) await tx.update(machineToolEvents).set({ seatId: null }).where(inArray(machineToolEvents.seatId, seats.map(x => x.id)))
      await tx.delete(machineInsertSeats).where(eq(machineInsertSeats.insertId, id))
      await tx.delete(toolingLedger).where(eq(toolingLedger.insertId, id))
      await tx.delete(insertIssues).where(eq(insertIssues.insertId, id))
      // Tools that listed it as an insert they take
      await tx.execute(sql`update tools set insert_ids = array_remove(insert_ids, ${id}::uuid) where ${id}::uuid = any(insert_ids)`)
      return deleteRecordPhotos(tx, 'insert', id)
    },
  },
  gauges: { label: 'Gauge', table: gauges, idCol: gauges.id, nameCols: { code: gauges.code, name: gauges.name } },
  operations: {
    label: 'Operation', table: operations, idCol: operations.id, nameCols: { code: operations.code, name: operations.name },
    cleanup: async (tx, id) => { await tx.delete(employeeCertifications).where(eq(employeeCertifications.operationId, id)); return [] },
  },
  shifts: { label: 'Shift', table: shifts, idCol: shifts.id, nameCols: { name: shifts.name } },
  'scrap-types': { label: 'Scrap type', table: scrapTypes, idCol: scrapTypes.id, nameCols: { code: scrapTypes.code, name: scrapTypes.name } },
  'cost-heads': { label: 'Cost head', table: costHeads, idCol: costHeads.id, nameCols: { code: costHeads.code, name: costHeads.name } },
  fixtures: {
    label: 'Fixture', table: fixtureAssets, idCol: fixtureAssets.id, nameCols: { code: fixtureAssets.code, name: fixtureAssets.name },
    cleanup: async (tx, id) => { await tx.delete(fixtureMaintenanceLog).where(eq(fixtureMaintenanceLog.fixtureId, id)); return [] },
  },
  /** An employee and their login (sessions go with the login). Attendance, salary, production and quality
   *  records keep them: those stop the delete. */
  employees: {
    label: 'Employee', table: employees, idCol: employees.id, nameCols: { code: employees.code, name: employees.name },
    cleanup: async (tx, id) => {
      await tx.delete(employeeCertifications).where(eq(employeeCertifications.employeeId, id))
      await tx.delete(employeePay).where(eq(employeePay.employeeId, id))
      await tx.delete(trainingRecords).where(eq(trainingRecords.employeeId, id))
      await tx.update(employees).set({ userId: null }).where(eq(employees.id, id))
      await tx.delete(users).where(eq(users.employeeId, id))
      return []
    },
  },
  /** A login and the person behind it (Admin → Users): the same as deleting that employee. Sessions go with the login;
   *  attendance, salary, production and quality records keep the person: those stop the delete. */
  users: {
    label: 'User', table: users, idCol: users.id, nameCols: { username: users.username, email: users.email },
    cleanup: async (tx, id) => {
      const [u] = await tx.select({ employeeId: users.employeeId }).from(users).where(eq(users.id, id)).limit(1)
      if (u?.employeeId) {
        const empId = u.employeeId
        await tx.delete(employeeCertifications).where(eq(employeeCertifications.employeeId, empId))
        await tx.delete(employeePay).where(eq(employeePay.employeeId, empId))
        await tx.delete(trainingRecords).where(eq(trainingRecords.employeeId, empId))
        await tx.update(employees).set({ userId: null }).where(eq(employees.id, empId))
        await tx.update(users).set({ employeeId: null }).where(eq(users.id, id))
        await tx.delete(employees).where(eq(employees.id, empId))
      }
      return []
    },
  },
} satisfies Record<string, Entity>

export type EntityKey = keyof typeof ENTITIES
export const ENTITY_KEYS = Object.keys(ENTITIES) as EntityKey[]

const ALL_KEYS = [...ENTITY_KEYS, ...DOCUMENT_KEYS] as [EntityKey | DocumentKey, ...(EntityKey | DocumentKey)[]]
const isDocument = (k: string): k is DocumentKey => k in DOCUMENTS
export const permanentDeleteSchema = z.object({
  entity: z.enum(ALL_KEYS),
  ids: z.array(z.string().uuid()).min(1, 'Select at least one record').max(200, 'At most 200 at a time'),
})

/** Table names → words, for "still used by …" */
const USED_BY: Record<string, string> = {
  sales_orders: 'sales orders', so_items: 'sales order lines', quotations: 'quotations', quotation_items: 'quotation lines',
  rfqs: 'enquiries (RFQs)', rfq_items: 'enquiry lines', invoices: 'invoices', invoice_items: 'invoice lines',
  dispatch_notes: 'dispatch notes', dispatch_items: 'dispatch lines', work_orders: 'batches', job_cards: 'job cards',
  purchase_orders: 'purchase orders', po_items: 'purchase order lines', goods_receipts: 'goods receipts',
  gr_items: 'goods receipt lines', material_lots: 'material stock (lots)', stock_ledger: 'the stock ledger',
  material_issues: 'material issues', item_lots: 'item stock (lots)', item_receipts: 'item receipts',
  item_issues: 'item issues', item_stock_ledger: 'the item stock ledger', finished_goods: 'finished goods stock',
  job_work_challans: 'job-work challans', inspections: 'inspections', ncr: 'NCRs', customer_complaints: 'complaints',
  attendance: 'attendance', salary_run_lines: 'salary runs', employee_productivity: 'productivity records',
  piece_logs: 'piece logs', downtime_logs: 'downtime logs', job_card_logs: 'job card logs', job_time_logs: 'timers',
  maintenance_tickets: 'maintenance tickets', tool_issues: 'tool issues', tooling_ledger: 'the tooling ledger',
  scrap_ledger: 'the scrap ledger', scrap_sales: 'scrap sales', machine_state_logs: 'machine state history',
  machine_connections: 'the machine connection', items: 'items', materials: 'materials', routing_operations: 'routing steps',
  machine_costs: 'machine costs', drawing_revisions: 'another drawing (casting link)', lot_tasks: 'production tasks',
  piece_operations: 'piece tracking', credit_notes: 'credit notes', debit_notes: 'debit notes', customer_returns: 'customer returns',
  customer_credit_moves: 'customer credit used or refunded (undo it in Finance → Receivables)',
  vendor_bills: 'vendor bills (Finance → Payables)', vendor_bill_items: 'vendor bills (Finance → Payables)',
  vendor_payments: 'payments to vendors', vendor_credit_moves: 'vendor credit used or refunded (undo it in Finance → Payables)',
  portal_access: 'customer portal access', purchase_rfqs: 'purchase RFQs', purchase_rfq_quotes: 'purchase RFQ quotes',
  so_delivery_schedules: 'delivery schedules', tool_consumption_logs: 'tool consumption', gauge_issues: 'gauge issues',
  gauge_calibrations: 'calibrations', operation_gauges: 'routing steps (gauges)', operation_tools: 'routing steps (tools)',
}

/** The table a foreign-key error names ("… is still referenced from table "sales_orders"") */
const fkTable = (err: unknown): string | null => {
  const e = err as { code?: string; table_name?: string; detail?: string; cause?: { code?: string; table_name?: string; detail?: string } }
  const src = e.code === '23503' ? e : e.cause?.code === '23503' ? e.cause : null
  if (!src) return null
  return src.table_name ?? src.detail?.match(/from table "([^"]+)"/)?.[1] ?? 'other records'
}

/** A document's number for messages, or its id */
const documentName = async (table: string, noCol: string, id: string) => {
  const [r] = await db.execute(sql`select ${sql.identifier(noCol)}::text as no from ${sql.identifier(table)} where id = ${id}`) as unknown as { no: string | null }[]
  return r ? (r.no ?? id) : null
}

const runDocuments = async (req: Request, key: DocumentKey, ids: string[]) => {
  const doc = DOCUMENTS[key]
  const deleted: { id: string; name: string; alsoDeleted: number }[] = []
  const blocked: { id: string; name: string; reason: string }[] = []
  for (const id of ids) {
    const name = await documentName(doc.table, doc.no, id)
    if (!name) { blocked.push({ id, name: id, reason: 'not found (already deleted?)' }); continue }
    try {
      const also = await db.transaction(async (tx) => {
        const plan = await planDocumentDelete(tx, doc.table, [id])
        if (plan.blocked) throw new AppError(plan.blocked, 409)
        const summary = planSummary(plan, doc.table)
        // A scrap sale on an invoice is part of that invoice: deleting only the sale would leave a live invoice for scrap that is
        // back in the books as sold. Delete (or cancel) the invoice instead.
        if (key === 'scrap-sales') {
          const [on] = await tx.execute(sql`select i.inv_no as "invNo" from scrap_sales s join invoices i on i.id = s.invoice_id where s.id = ${id}`) as unknown as { invNo: string }[]
          if (on) throw new AppError(`This sale is on invoice ${on.invNo}. Cancel that invoice (the scrap goes back to stock) or delete the invoice: the sale goes with it.`, 409)
        }
        // Invoices going with it that sold scrap: the scrap goes back to stock first (the ledger is never edited, so a reversing row)
        for (const invId of plan.rows.get('invoices') ?? []) {
          const [inv] = await tx.execute(sql`select inv_no as "invNo" from invoices where id = ${invId}`) as unknown as { invNo: string }[]
          await cancelScrapSalesOfInvoice(tx as never, { id: invId, invNo: inv?.invNo ?? '' }, { userId: req.user!.userId }, 'invoice deleted permanently')
        }
        // Batches going with it: what they still hold goes back to its lots first (stock is never lost with a batch)
        const lotsGoing = new Set(plan.rows.get('item_lots') ?? [])
        for (const woId of plan.rows.get('work_orders') ?? []) {
          const [w] = await tx.execute(sql`select wo_no as "woNo" from work_orders where id = ${woId}`) as unknown as { woNo: string }[]
          await returnBatchStockTx(tx as never, { id: woId, woNo: w?.woNo ?? '' }, `Batch ${w?.woNo ?? ''} deleted permanently: its pieces back to the lot`, req.user!.userId, { writeIssueRow: false, skipLots: lotsGoing })
        }
        await executeDocumentDelete(tx, plan)
        await writeAudit(tx, {
          userId: req.user!.userId, action: 'PERMANENTLY_DELETED', entityType: key, entityId: id,
          oldValues: { number: name, alsoDeleted: summary.map(s => `${s.count} ${s.label}`) }, ipAddress: req.ip ?? null,
        })
        return summary.reduce((n, s) => n + s.count, 0)
      })
      deleted.push({ id, name, alsoDeleted: also })
    } catch (err) {
      if (err instanceof AppError) { blocked.push({ id, name, reason: err.message }); continue }
      const table = fkTable(err)
      if (!table && !(err instanceof Error && err.message.startsWith('Could not delete'))) throw err
      blocked.push({ id, name, reason: table ? `still used by ${USED_BY[table] ?? table.replace(/_/g, ' ')}` : (err as Error).message })
    }
  }
  return { deleted, blocked, label: doc.label }
}

export const permanentDeleteController = {
  /**
   * POST /admin/permanent-delete/preview { entity, ids } — what would go with these documents (no password: nothing
   * changes). Master data: an empty list (each record goes alone; in-use ones are kept).
   */
  preview: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { entity: key, ids } = req.body as z.infer<typeof permanentDeleteSchema>
      if (!isDocument(key)) { success(res, { alsoDeleted: [], blocked: null }); return }
      const doc = DOCUMENTS[key]
      const plan = await planDocumentDelete(db, doc.table, ids)
      success(res, { alsoDeleted: plan.blocked ? [] : planSummary(plan, doc.table), blocked: plan.blocked })
    } catch (err) { next(err) }
  },

  /** POST /admin/permanent-delete { entity, ids } — X-Confirm-Password required */
  run: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { entity: key, ids } = req.body as z.infer<typeof permanentDeleteSchema>
      if (isDocument(key)) {
        const r = await runDocuments(req, key, ids)
        const msg = `${r.deleted.length} ${r.label.toLowerCase()}${r.deleted.length === 1 ? '' : 's'} deleted permanently`
          + (r.blocked.length ? ` · ${r.blocked.length} not deleted` : '')
        success(res, { deleted: r.deleted, blocked: r.blocked }, msg)
        return
      }
      const entity: Entity = ENTITIES[key]
      const userId = req.user!.userId
      if (key === 'users' && ids.includes(userId)) throw new AppError('You cannot delete yourself — unselect your own account', 400)
      if (key === 'employees') {
        const [me] = await db.select({ employeeId: users.employeeId }).from(users).where(eq(users.id, userId)).limit(1)
        if (me?.employeeId && ids.includes(me.employeeId)) throw new AppError('You cannot delete yourself — unselect your own employee', 400)
      }

      const deleted: { id: string; name: string }[] = []
      const blocked: { id: string; name: string; reason: string }[] = []
      const files: string[] = []
      for (const id of ids) {
        const [row] = await db.select(entity.nameCols).from(entity.table).where(eq(entity.idCol, id)).limit(1) as Record<string, unknown>[]
        if (!row) { blocked.push({ id, name: id, reason: 'not found (already deleted?)' }); continue }
        const name = [row.code, row.name].filter(Boolean).join(' – ') || id
        try {
          await db.transaction(async (tx) => {
            const owned = await (entity.cleanup ?? none)(tx, id)
            await tx.delete(entity.table).where(eq(entity.idCol, id))
            await writeAudit(tx, {
              userId, action: 'PERMANENTLY_DELETED', entityType: key, entityId: id, oldValues: row, ipAddress: req.ip ?? null,
            })
            files.push(...owned)
          })
          deleted.push({ id, name })
        } catch (err) {
          // A rule of the record itself (for example a drawing that belongs to an item): kept, with its reason
          if (err instanceof AppError) { blocked.push({ id, name, reason: err.message }); continue }
          const table = fkTable(err)
          if (!table) throw err
          blocked.push({ id, name, reason: `still used by ${USED_BY[table] ?? table.replace(/_/g, ' ')}` })
        }
      }
      for (const f of files) await deleteTrackedFile(f)

      const msg = `${deleted.length} ${entity.label.toLowerCase()}${deleted.length === 1 ? '' : 's'} deleted permanently`
        + (blocked.length ? ` · ${blocked.length} not deleted (in use — delete what uses them first, or deactivate)` : '')
      success(res, { deleted, blocked }, msg)
    } catch (err) { next(err) }
  },
}
