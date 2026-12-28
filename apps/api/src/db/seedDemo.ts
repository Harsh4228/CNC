/**
 * Demo seed — creates complete test data so the operator panel can be tested end-to-end.
 * Works with whatever items / machines already exist in the DB (no hardcoded codes).
 *
 * What it does (safe to re-run — skips anything already present):
 *   1.  Operator + QC user accounts for EMP001 / EMP002 / EMP003  (password: Demo@123)
 *   2.  Approve every active item routing that isn't approved yet
 *   3.  Raw-material lots with stock (for operator material-issuance panel)
 *   4.  Item receipts + lots for every released item that has no stock yet
 *   5.  For each released item that has an approved routing and no open WO:
 *         • Create a PLANNED batch (qty 10)
 *         • Issue the item stock to it
 *         • Release it  →  job cards, production lot, 10 pieces, 1 task per op
 *   6.  Assign the first machining task of each new WO to a machine + operator
 *   7.  Leave one task IN_PROGRESS on VMC-001 (for a live-board demo)
 *
 * Run with:  cd apps/api && bun run src/db/seedDemo.ts
 */

import { drizzle }  from 'drizzle-orm/postgres-js'
import postgres     from 'postgres'
import { withSsl }  from '../config/dbSsl'
import bcrypt       from 'bcryptjs'
import { and, asc, eq, inArray, notInArray, isNull } from 'drizzle-orm'
import * as schema  from './schema'
import { generateNumber, nextBatchNumber, partCodeOf } from '../utils/numberSequence'

const DATABASE_URL = process.env.DATABASE_URL
if (!DATABASE_URL) { console.error('ERROR: DATABASE_URL not set'); process.exit(1) }

const client = postgres(DATABASE_URL, withSsl({ max: 5, connection: { TimeZone: 'UTC' } }))
const rootDb = drizzle(client, { schema })
type Tx = Parameters<Parameters<typeof rootDb.transaction>[0]>[0]
let db: Tx

function log(msg: string) { console.log(`[demo] ${msg}`) }
async function hashPw(p: string) { return bcrypt.hash(p, 12) }
async function first<T>(rows: T[]): Promise<T | null> { return rows[0] ?? null }

// ─── release helper ───────────────────────────────────────────────────────────
// Mimics workOrder.controller.ts → release, without the HTTP checks.

const NO_SETUP_TYPES = ['INSPECTION', 'QUALITY_CHECK', 'DEBURRING', 'ASSEMBLY']

async function releaseWO(woId: string, woNo: string, qty: number, routingId: string, adminUserId: string) {
  // 1. job cards from routing steps
  const steps = await db
    .select({
      id: schema.routingOperations.id,
      operationId: schema.routingOperations.operationId,
      sequence: schema.routingOperations.sequence,
      isExternal: schema.routingOperations.isExternal,
      vendorId: schema.routingOperations.vendorId,
      operationType: schema.operations.operationType,
    })
    .from(schema.routingOperations)
    .leftJoin(schema.operations, eq(schema.routingOperations.operationId, schema.operations.id))
    .where(eq(schema.routingOperations.routingId, routingId))
    .orderBy(asc(schema.routingOperations.sequence))

  if (!steps.length) { log(`  ⚠ Routing ${routingId} has no steps — skipping.`); return null }

  type JcRow = { id: string; sequence: number; isExternal: boolean; vendorId: string | null; operationType: string | null }
  const jcRows: JcRow[] = []

  for (const s of steps) {
    const jcNo = await generateNumber('JOB_CARD', db)
    const [jc] = await db.insert(schema.jobCards).values({
      jcNo, woId,
      operationId: s.operationId!,
      routingOperationId: s.id,
      sequence: s.sequence,
      plannedQty: String(qty),
      status: 'PENDING',
      isExternal: s.isExternal ?? false,
      vendorId: s.vendorId ?? null,
      qrCode: `QR-${jcNo}`,
    }).returning({ id: schema.jobCards.id })
    jcRows.push({ id: jc.id, sequence: s.sequence, isExternal: s.isExternal ?? false, vendorId: s.vendorId ?? null, operationType: s.operationType ?? null })
  }

  // 2. production lot: its pieces carry the batch's own number
  const [lot] = await db.insert(schema.productionLots).values({
    lotNo: woNo, woId, qty, status: 'OPEN', createdBy: adminUserId,
  }).returning({ id: schema.productionLots.id, lotNo: schema.productionLots.lotNo })

  // 3. pieces
  const pieceRows = Array.from({ length: qty }, (_, i) => ({
    lotId: lot.id, pieceNo: i + 1, serialNo: `${lot.lotNo}-${String(i + 1).padStart(3, '0')}`,
  }))
  const pieceIds: string[] = []
  for (let i = 0; i < pieceRows.length; i += 500) {
    const ins = await db.insert(schema.productionPieces).values(pieceRows.slice(i, i + 500)).returning({ id: schema.productionPieces.id })
    pieceIds.push(...ins.map(p => p.id))
  }

  // 4. lot tasks + piece_operations
  type TaskRow = { id: string; jobCardId: string; sequence: number; isExternal: boolean; operationType: string | null }
  const taskRows: TaskRow[] = []

  for (const jc of jcRows) {
    const firstOff: schema.LotTask['firstOffStatus'] =
      jc.isExternal || (jc.operationType && NO_SETUP_TYPES.includes(jc.operationType))
        ? 'NOT_REQUIRED' : 'PENDING'

    const taskNo = await generateNumber('LOT_TASK', db)
    const [task] = await db.insert(schema.lotTasks).values({
      taskNo, woId,
      jobCardId: jc.id,
      lotId: lot.id,
      sequence: jc.sequence,
      status: 'OPEN',
      plannedQty: qty,
      firstOffStatus: firstOff,
      isExternal: jc.isExternal,
      vendorId: jc.vendorId,
    }).returning({ id: schema.lotTasks.id })

    taskRows.push({ id: task.id, jobCardId: jc.id, sequence: jc.sequence, isExternal: jc.isExternal, operationType: jc.operationType })

    const opRows = pieceIds.map(pid => ({ pieceId: pid, jobCardId: jc.id, taskId: task.id, status: 'QUEUED' as const }))
    for (let i = 0; i < opRows.length; i += 500) await db.insert(schema.pieceOperations).values(opRows.slice(i, i + 500))
  }

  // 5. WO → RELEASED
  await db.update(schema.workOrders).set({ status: 'RELEASED' }).where(eq(schema.workOrders.id, woId))

  log(`  Released ${woNo}: ${jcRows.length} ops, lot ${lot.lotNo}, ${qty} pcs, ${taskRows.length} tasks.`)
  return { lot, pieceIds, taskRows }
}

// ─── main ─────────────────────────────────────────────────────────────────────

async function seedDemo() {
  await rootDb.transaction(async (tx) => {
    db = tx
    log('Starting demo seed...')
    log('')

    // ── Load all base data ────────────────────────────────────────────────────
    const [allEmployees, allMachines, allMaterials, allItems, allRoutings, allVendors, allUsers] = await Promise.all([
      db.select().from(schema.employees),
      db.select().from(schema.machines).where(eq(schema.machines.isActive, true)),
      db.select().from(schema.materials),
      db.select().from(schema.items).where(eq(schema.items.status, 'RELEASED')),
      db.select().from(schema.itemRoutings).where(eq(schema.itemRoutings.isActive, true)),
      db.select().from(schema.vendors).where(eq(schema.vendors.isActive, true)),
      db.select().from(schema.users),
    ])

    const adminUser = allUsers.find(u => u.role === 'ADMIN')
    if (!adminUser) { log('ERROR: Run the base seed first (bun run src/db/seed.ts)'); process.exit(1) }

    const byCode = <T extends { code: string }>(arr: T[]) => (c: string) => arr.find(x => x.code === c)
    const emp     = byCode(allEmployees)
    const machine = byCode(allMachines)
    const mat     = byCode(allMaterials)

    const vmcMachines    = allMachines.filter(m => m.machineType === 'VMC' || m.machineType === 'MILLING')
    const latheMachines  = allMachines.filter(m => m.machineType === 'LATHE')
    const drillMachines  = allMachines.filter(m => m.machineType === 'DRILLING')
    const anyMachine     = (type: string | null) => {
      if (!type) return allMachines[0] ?? null
      const pool = allMachines.filter(m => m.machineType === type)
      return pool[0] ?? allMachines[0] ?? null
    }

    // pick operators (prefer EMP001/EMP002, fall back to any active operator)
    const op1 = emp('EMP001') ?? emp('OPI900001') ?? allEmployees.find(e => e.isActive) ?? null
    const op2 = emp('EMP002') ?? emp('OPI900002') ?? allEmployees.find(e => e.isActive && e.id !== op1?.id) ?? null
    const qc1 = emp('EMP003') ?? emp('QAI900001') ?? null

    // ── 1. Operator user accounts ─────────────────────────────────────────────
    log('── 1. Operator user accounts')
    const existingUsernames = new Set(allUsers.map(u => u.username).filter(Boolean))

    const accounts = [
      { emp: emp('EMP001'), role: 'OPERATOR' as const },
      { emp: emp('EMP002'), role: 'OPERATOR' as const },
      { emp: emp('EMP003'), role: 'QUALITY'  as const },
    ]
    let createdUsers = 0
    for (const a of accounts) {
      if (!a.emp || existingUsernames.has(a.emp.code)) continue
      const [u] = await db.insert(schema.users).values({
        username: a.emp.code, passwordHash: await hashPw('Demo@123'),
        role: a.role, employeeId: a.emp.id, mustChangePassword: false, isActive: true,
      }).returning({ id: schema.users.id })
      await db.update(schema.employees).set({ userId: u.id }).where(eq(schema.employees.id, a.emp.id))
      log(`  ✓ ${a.emp.name} (${a.emp.code}) → password: Demo@123`)
      createdUsers++
    }
    if (!createdUsers) log('  All operator users already exist.')

    // ── 2. Approve routings ───────────────────────────────────────────────────
    log('')
    log('── 2. Approve routings')
    const unapproved = allRoutings.filter(r => !r.approvedAt)
    if (unapproved.length) {
      await db.update(schema.itemRoutings)
        .set({ approvedAt: new Date(), approvedBy: adminUser.id, needsReview: false })
        .where(inArray(schema.itemRoutings.id, unapproved.map(r => r.id)))
      log(`  ✓ Approved ${unapproved.length} routing(s).`)
    } else {
      log('  All routings already approved.')
    }

    // fresh routing map (with approvedAt set)
    const routingByItemId = new Map(
      (await db.select().from(schema.itemRoutings).where(eq(schema.itemRoutings.isActive, true)))
        .map(r => [r.itemId, r])
    )

    // ── 3. Raw-material lots ──────────────────────────────────────────────────
    log('')
    log('── 3. Raw-material lots')
    const existingMatLotIds = new Set(
      (await db.select({ materialId: schema.materialLots.materialId }).from(schema.materialLots))
        .map(l => l.materialId)
    )

    const matLotDefs = [
      { qty: 250, unit: 'kg',    location: 'Rack R-1', keywords: ['EN8', 'EN 8', 'Round Bar'] },
      { qty: 150, unit: 'kg',    location: 'Rack R-2', keywords: ['EN24', 'EN19', 'EN31', 'SS 304'] },
      { qty: 100, unit: 'kg',    location: 'Rack R-3', keywords: ['Aluminium', 'Brass', 'MS Plate', 'Mild Steel'] },
      { qty: 500, unit: 'pcs',   location: 'Tool Crib', keywords: ['Insert', 'Carbide', 'CNMG', 'CCMT', 'DCMT'] },
      { qty: 80,  unit: 'liters',location: 'Coolant Store', keywords: ['Coolant', 'Cutting Oil', 'Water Soluble'] },
    ]

    let createdMatLots = 0
    for (const defn of matLotDefs) {
      const matched = allMaterials.filter(m =>
        !existingMatLotIds.has(m.id) &&
        defn.keywords.some(kw => m.name.toLowerCase().includes(kw.toLowerCase()))
      )
      for (const m of matched) {
        const lotTag = `MAT-${m.code}-DEMO`
        const existingTag = await first(await db.select({ id: schema.materialLots.id }).from(schema.materialLots).where(eq(schema.materialLots.lotNo, lotTag)))
        if (existingTag) continue

        await db.insert(schema.materialLots).values({
          lotNo: lotTag, materialId: m.id,
          qtyReceived: String(defn.qty), qtyAvailable: String(defn.qty),
          unit: defn.unit, storageLocation: defn.location, status: 'AVAILABLE',
        })
        await db.insert(schema.stockLedger).values({
          materialId: m.id, txnType: 'RECEIPT',
          qty: String(defn.qty), balanceAfter: String(defn.qty),
          referenceType: 'MANUAL', notes: 'Demo seed — opening stock',
          createdBy: adminUser.id,
        })
        existingMatLotIds.add(m.id)
        log(`  ✓ ${m.name} → lot ${lotTag} (${defn.qty} ${defn.unit})`)
        createdMatLots++
      }
    }
    if (!createdMatLots) log('  Material lots already exist for all materials.')

    // ── 4. Item receipts + lots ───────────────────────────────────────────────
    log('')
    log('── 4. Item stock (incoming blanks / castings)')
    const existingItemLotsByItem = new Map(
      (await db.select({ itemId: schema.itemLots.itemId, qtyAvailable: schema.itemLots.qtyAvailable, id: schema.itemLots.id })
        .from(schema.itemLots))
        .reduce((m, r) => { m.set(r.itemId, (m.get(r.itemId) ?? 0) + Number(r.qtyAvailable)); return m }, new Map<string, number>())
    )

    // Build a lookup from itemId → lot id (first available)
    const itemLotIdMap = new Map(
      (await db.select({ itemId: schema.itemLots.itemId, id: schema.itemLots.id, qty: schema.itemLots.qtyAvailable })
        .from(schema.itemLots).where(eq(schema.itemLots.status, 'AVAILABLE')))
        .map(r => [r.itemId, r])
    )

    const firstVendor = allVendors[0] ?? null

    for (const itm of allItems) {
      if (existingItemLotsByItem.has(itm.id)) {
        log(`  ${itm.code} — item lot already exists (${existingItemLotsByItem.get(itm.id)} available).`)
        continue
      }
      if (!routingByItemId.has(itm.id)) {
        log(`  ${itm.code} — no routing, skipping item stock.`)
        continue
      }

      // item receipt
      const receiptNo = await generateNumber('ITEM_RECEIPT', db)
      const [receipt] = await db.insert(schema.itemReceipts).values({
        receiptNo, source: 'VENDOR',
        vendorId: firstVendor?.id ?? null, customerId: null,
        challanNo: `CH-DEMO-${itm.code}`, challanDate: new Date(),
        createdBy: adminUser.id,
      }).returning({ id: schema.itemReceipts.id })

      // item lot
      const lotNo = await generateNumber('ITEM_LOT', db)
      const QTY = 50
      const [lot] = await db.insert(schema.itemLots).values({
        lotNo, itemId: itm.id, ownerType: 'OWN',
        receiptId: receipt.id,
        qtyReceived: String(QTY), qtyAvailable: String(QTY),
        status: 'AVAILABLE', storageLocation: 'Stores Bay A',
      }).returning({ id: schema.itemLots.id, lotNo: schema.itemLots.lotNo })

      // stock ledger
      await db.insert(schema.itemStockLedger).values({
        itemId: itm.id, lotId: lot.id, ownerType: 'OWN',
        txnType: 'RECEIPT', qty: String(QTY), balanceAfter: String(QTY),
        referenceType: 'ITEM_RECEIPT', referenceId: receipt.id, referenceNo: receiptNo,
        createdBy: adminUser.id,
      })

      itemLotIdMap.set(itm.id, { itemId: itm.id, id: lot.id, qty: String(QTY) })
      log(`  ✓ ${itm.code} (${itm.name}) — lot ${lot.lotNo}, qty 50 pcs`)
    }

    // ── 5. Batches: one per released item with no open/released WO ────────
    log('')
    log('── 5. Batches')

    const openWoStatuses = ['PLANNED', 'RELEASED', 'IN_PROGRESS', 'ON_HOLD'] as const
    const existingOpenWos = await db
      .select({ itemId: schema.workOrders.itemId, status: schema.workOrders.status, woNo: schema.workOrders.woNo })
      .from(schema.workOrders)
      .where(inArray(schema.workOrders.status, openWoStatuses))

    const itemsWithOpenWo = new Set(existingOpenWos.map(w => w.itemId))

    // Also check the PLANNED ones — issue stock + release it if it needs it
    const plannedWos = await db
      .select({ id: schema.workOrders.id, woNo: schema.workOrders.woNo, itemId: schema.workOrders.itemId, qty: schema.workOrders.qty })
      .from(schema.workOrders)
      .where(eq(schema.workOrders.status, 'PLANNED'))

    const newlyReleasedTasks: { woId: string; woNo: string; taskRows: { id: string; jobCardId: string; sequence: number; isExternal: boolean; operationType: string | null }[] }[] = []

    // First: try to release any PLANNED WOs that already exist
    for (const wo of plannedWos) {
      const routing = routingByItemId.get(wo.itemId)
      if (!routing) { log(`  ⚠ ${wo.woNo} — no routing, cannot release.`); continue }

      const lotInfo = itemLotIdMap.get(wo.itemId)
      if (!lotInfo) { log(`  ⚠ ${wo.woNo} — no item lot, cannot release.`); continue }

      // Check already issued
      const [issued] = await db
        .select({ total: schema.itemIssues.qty })
        .from(schema.itemIssues)
        .where(eq(schema.itemIssues.woId, wo.id))
      const issuedQty = Number(issued?.total ?? 0)
      const needed = Number(wo.qty) - issuedQty

      if (needed > 0) {
        const available = Number(lotInfo.qty)
        if (available < needed) { log(`  ⚠ ${wo.woNo} — not enough item stock (need ${needed}, have ${available}).`); continue }

        await db.insert(schema.itemIssues).values({
          lotId: lotInfo.id, woId: wo.id,
          qty: String(needed), issuedBy: adminUser.id,
        })
        const newAvail = available - needed
        await db.update(schema.itemLots)
          .set({ qtyAvailable: String(newAvail), status: newAvail <= 0 ? 'DEPLETED' : 'AVAILABLE' })
          .where(eq(schema.itemLots.id, lotInfo.id))
        await db.insert(schema.itemStockLedger).values({
          itemId: wo.itemId, lotId: lotInfo.id, ownerType: 'OWN',
          txnType: 'ISSUE', qty: String(-needed), balanceAfter: String(newAvail),
          referenceType: 'WORK_ORDER', referenceId: wo.id, referenceNo: wo.woNo,
          createdBy: adminUser.id,
        })
        log(`  ✓ Issued ${needed} pcs to ${wo.woNo}.`)
      }

      const result = await releaseWO(wo.id, wo.woNo, Number(wo.qty), routing.id, adminUser.id)
      if (result) newlyReleasedTasks.push({ woId: wo.id, woNo: wo.woNo, taskRows: result.taskRows })
    }

    // Then: create new WOs for items with no open WO
    const QTY_PER_WO = 10
    for (const itm of allItems) {
      if (itemsWithOpenWo.has(itm.id)) continue               // already has an open WO
      if (!routingByItemId.has(itm.id)) continue               // no routing

      const lotInfo = itemLotIdMap.get(itm.id)
      if (!lotInfo) { log(`  ⚠ ${itm.code} — no item lot, skipping.`); continue }
      if (Number(lotInfo.qty) < QTY_PER_WO) { log(`  ⚠ ${itm.code} — insufficient stock.`); continue }

      const dueDate = new Date(Date.now() + 10 * 86_400_000)
      const batchNo = await nextBatchNumber(db, await partCodeOf(db, itm.id), QTY_PER_WO)
      const [wo] = await db.insert(schema.workOrders).values({
        woNo: batchNo, lotNo: batchNo, itemId: itm.id, qty: String(QTY_PER_WO),
        priority: 'HIGH', status: 'PLANNED',
        dueDate, createdBy: adminUser.id,
      }).returning({ id: schema.workOrders.id, woNo: schema.workOrders.woNo })

      // Issue item stock
      const newAvail = Number(lotInfo.qty) - QTY_PER_WO
      await db.insert(schema.itemIssues).values({ lotId: lotInfo.id, woId: wo.id, qty: String(QTY_PER_WO), issuedBy: adminUser.id })
      await db.update(schema.itemLots).set({ qtyAvailable: String(newAvail), status: newAvail <= 0 ? 'DEPLETED' : 'AVAILABLE' }).where(eq(schema.itemLots.id, lotInfo.id))
      await db.insert(schema.itemStockLedger).values({
        itemId: itm.id, lotId: lotInfo.id, ownerType: 'OWN',
        txnType: 'ISSUE', qty: String(-QTY_PER_WO), balanceAfter: String(newAvail),
        referenceType: 'WORK_ORDER', referenceId: wo.id, referenceNo: wo.woNo,
        createdBy: adminUser.id,
      })
      log(`  ✓ Created ${wo.woNo} for ${itm.code} (qty ${QTY_PER_WO}).`)

      const routing = routingByItemId.get(itm.id)!
      const result = await releaseWO(wo.id, wo.woNo, QTY_PER_WO, routing.id, adminUser.id)
      if (result) newlyReleasedTasks.push({ woId: wo.id, woNo: wo.woNo, taskRows: result.taskRows })

      itemsWithOpenWo.add(itm.id)
    }

    // ── 6. Assign first machining task of each new WO ─────────────────────────
    log('')
    log('── 6. Assign tasks to operators')

    const operators = [op1, op2].filter(Boolean)
    let opIdx = 0

    for (const wo of newlyReleasedTasks) {
      // First in-house (non-external) machining task = lowest sequence that is not EXTERNAL
      const firstTask = wo.taskRows.find(t => !t.isExternal && t.operationType !== 'INSPECTION' && t.operationType !== 'QUALITY_CHECK')
        ?? wo.taskRows.find(t => !t.isExternal)
      if (!firstTask) continue

      const operator = operators[opIdx % operators.length]
      opIdx++
      if (!operator) continue

      const m = anyMachine(null) // pick any available machine; ideally match type
      if (!m) continue

      await db.update(schema.lotTasks).set({
        status: 'ASSIGNED',
        machineId: m.id,
        operatorId: operator.id,
        assignedBy: adminUser.id,
        assignedAt: new Date(),
        queueRank: 0,
        updatedAt: new Date(),
      }).where(eq(schema.lotTasks.id, firstTask.id))

      log(`  ✓ ${wo.woNo} op-seq ${firstTask.sequence} → ASSIGNED to ${m.code} / ${operator.name}`)
    }

    // ── 7. One live IN_PROGRESS task (for dashboard / live-board demo) ─────────
    log('')
    log('── 7. Live IN_PROGRESS task on VMC-001')
    const vmc001 = machine('VMC-001') ?? vmcMachines[0]

    if (vmc001 && op2) {
      // find an OPEN VMC task that isn't the one we just assigned
      const openVmcTask = await first(
        await db
          .select({ id: schema.lotTasks.id, jobCardId: schema.lotTasks.jobCardId, woId: schema.lotTasks.woId })
          .from(schema.lotTasks)
          .innerJoin(schema.jobCards, eq(schema.lotTasks.jobCardId, schema.jobCards.id))
          .innerJoin(schema.routingOperations, eq(schema.jobCards.routingOperationId, schema.routingOperations.id))
          .where(and(
            eq(schema.lotTasks.status, 'OPEN'),
            eq(schema.routingOperations.machineType, 'VMC'),
            isNull(schema.lotTasks.machineId),
          ))
      )

      if (openVmcTask) {
        const startedAt = new Date(Date.now() - 38 * 60_000) // 38 min ago
        await db.update(schema.lotTasks).set({
          status: 'IN_PROGRESS', machineId: vmc001.id, operatorId: op2.id,
          assignedBy: adminUser.id, assignedAt: startedAt,
          startedAt, queueRank: 0, updatedAt: new Date(),
        }).where(eq(schema.lotTasks.id, openVmcTask.id))

        await db.update(schema.machines).set({ currentStatus: 'RUNNING' }).where(eq(schema.machines.id, vmc001.id))

        await db.insert(schema.jobTimeLogs).values({
          jobCardId: openVmcTask.jobCardId, taskId: openVmcTask.id,
          operatorId: op2.id, machineId: vmc001.id,
          activity: 'CYCLE', startedAt,
        })
        log(`  ✓ IN_PROGRESS on VMC-001 / ${op2.name} (started 38 min ago)`)
      } else {
        log('  No open VMC task found (already all assigned or in-progress).')
      }
    }

    // ── Summary ───────────────────────────────────────────────────────────────
    log('')
    log('═══════════════════════════════════════════════════')
    log('DEMO SEED COMPLETE')
    log('')
    log('LOGIN CREDENTIALS (operator panel):')
    if (op1) log(`  ${op1.name.padEnd(22)} username: ${op1.code.padEnd(12)} password: Demo@123`)
    if (op2) log(`  ${op2.name.padEnd(22)} username: ${op2.code.padEnd(12)} password: Demo@123`)
    if (qc1) log(`  ${qc1.name.padEnd(22)} username: ${qc1.code.padEnd(12)} password: Demo@123`)
    log('')
    log('WHAT TO TEST:')
    log('  1. Log in as operator → see tasks in "My Work" queue')
    log('  2. Tap a task → ASSIGNED screen → tap START → execution screen')
    log('  3. Tap +1 Piece Done on the right panel → counts update live')
    log('  4. Tap Log Pieces → select pieces → OK / Reject / Rework')
    log('  5. Tap Pause → pick a reason → Machine Paused screen')
    log('  6. Tap Resume → back to execution')
    log('  7. Tap Insert Change → pick reason (pauses with CHANGEOVER)')
    log('  8. Tap Fluid/Oil → enter bottles → logged as activity')
    log('  9. Material tab → issue raw material to the task')
    log(' 10. Quality tab → log an inspection')
    log(' 11. Issues tab → raise a maintenance issue')
    log(' 12. Finish all 10 pcs → Job Done screen → Start Next Job')
    log('═══════════════════════════════════════════════════')
  })
}

seedDemo()
  .then(() => process.exit(0))
  .catch(err => { console.error('[demo] ERROR:', err); process.exit(1) })
