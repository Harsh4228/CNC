// Demo shop data for trying the operator panel end to end:
//   bun run demo:data            → create (removes an earlier demo set first)
//   bun run demo:data --remove   → remove everything this script created
//
// Creates, all marked DEMO (codes DEMO-…, names "(demo)", work orders noted "DEMO data"):
//   customers, outsourcing vendors (heat treatment, zinc plating, grinding), raw materials with heat lots,
//   operations, 3 released items with drawing + dimensions + BOM + approved routing (in-house and outsourced
//   steps, tools), demo operators / inspector with known passwords, and 3 released work orders:
//     shaft  — 2 lots, turning well under way (pieces OK / rejected, a cycle running now), milling started,
//              patrol measurements on the first pieces
//     flange — 1 lot, nothing started: try setup → first piece → pieces from the start
//     bush   — no lot yet: try "Create lot" on the job screen
// Work goes through the app's own services (job cards with QR codes, counts, NCR, tool wear); the time
// stamps of the simulated work are then spread over realistic durations.
import { and, eq, inArray, like, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  customers, vendors, materials, materialLots, operations, items, itemBom, drawings, drawingRevisions, drawingDimensions,
  itemRoutings, routingOperations, operationTools, tools, machines, employees, users, shifts, workOrders, jobCards,
  jobCardLogs, pieceLogs, pieceRejectLog, ncr, inspections, downtimeLogs, toolConsumptionLogs, maintenanceTickets,
  productionLots, productionPieces, pieceOperations, jobTimeLogs, pieceMeasurements, notifications,
} from '@/db/schema'
import { hashPassword } from '@/utils/password'
import { productionService } from '@/modules/production/production.service'
import { shopfloorService, type Actor } from '@/modules/shopfloor/shopfloor.service'
import { createLot, startActivity, completePiece, stopActivity } from '@/modules/shopfloor/pieceTracking.service'
import { addMeasurements } from '@/modules/quality/pieceInspection.service'
import { loadPermissions } from '@/modules/access/access.service'

const NOTE = 'DEMO data'
const PASSWORD = 'Demo@1234'
const log = (...a: unknown[]) => console.log('[demo]', ...a)

// ── Remove ───────────────────────────────────────────────────────────────────

export const removeDemo = async () => {
  const demoItems = (await db.select({ id: items.id }).from(items).where(like(items.code, 'DEMO-%'))).map(r => r.id)
  const wos = demoItems.length ? (await db.select({ id: workOrders.id }).from(workOrders).where(inArray(workOrders.itemId, demoItems))).map(r => r.id) : []
  const jcs = wos.length ? (await db.select({ id: jobCards.id, machineId: jobCards.machineId }).from(jobCards).where(inArray(jobCards.woId, wos))) : []
  const jcIds = jcs.map(j => j.id)
  if (jcIds.length) {
    // Tool life used by demo pieces goes back to the tools
    const used = await db.select({ toolId: toolConsumptionLogs.toolId, pcs: sql<string>`sum(${toolConsumptionLogs.piecesConsumed})` })
      .from(toolConsumptionLogs).where(inArray(toolConsumptionLogs.jobCardId, jcIds)).groupBy(toolConsumptionLogs.toolId)
    for (const u of used) {
      await db.update(tools).set({ currentLifeRemaining: sql`least(${tools.totalLife}, ${tools.currentLifeRemaining} + ${u.pcs})` }).where(eq(tools.id, u.toolId))
    }
    const pieceIds = (await db.select({ id: productionPieces.id }).from(productionPieces)
      .innerJoin(productionLots, eq(productionPieces.lotId, productionLots.id)).where(inArray(productionLots.woId, wos))).map(r => r.id)
    if (pieceIds.length) await db.delete(pieceMeasurements).where(inArray(pieceMeasurements.pieceId, pieceIds))
    await db.delete(jobTimeLogs).where(inArray(jobTimeLogs.jobCardId, jcIds))
    await db.delete(pieceOperations).where(inArray(pieceOperations.jobCardId, jcIds))
    const pl = (await db.select({ id: pieceLogs.id }).from(pieceLogs).where(inArray(pieceLogs.jobCardId, jcIds))).map(r => r.id)
    if (pl.length) await db.delete(pieceRejectLog).where(inArray(pieceRejectLog.pieceLogId, pl))
    await db.delete(pieceLogs).where(inArray(pieceLogs.jobCardId, jcIds))
    await db.delete(ncr).where(inArray(ncr.jobCardId, jcIds))
    await db.delete(pieceMeasurements).where(inArray(pieceMeasurements.jobCardId, jcIds))
    await db.delete(inspections).where(inArray(inspections.jobCardId, jcIds))
    await db.delete(jobCardLogs).where(inArray(jobCardLogs.jobCardId, jcIds))
    const dts = (await db.select({ id: downtimeLogs.id }).from(downtimeLogs).where(inArray(downtimeLogs.jobCardId, jcIds))).map(r => r.id)
    if (dts.length) await db.delete(maintenanceTickets).where(inArray(maintenanceTickets.downtimeLogId, dts))
    await db.delete(downtimeLogs).where(inArray(downtimeLogs.jobCardId, jcIds))
    await db.delete(toolConsumptionLogs).where(inArray(toolConsumptionLogs.jobCardId, jcIds))
  }
  if (wos.length) await db.delete(productionLots).where(inArray(productionLots.woId, wos))
  if (jcIds.length) await db.delete(jobCards).where(inArray(jobCards.id, jcIds))
  if (wos.length) await db.delete(workOrders).where(inArray(workOrders.id, wos))
  // Machines the demo ran on are idle again
  const machineIds = [...new Set(jcs.map(j => j.machineId).filter((x): x is string => !!x))]
  if (machineIds.length) await db.update(machines).set({ currentStatus: 'IDLE' }).where(and(inArray(machines.id, machineIds), eq(machines.currentStatus, 'RUNNING')))
  if (demoItems.length) {
    const routings = (await db.select({ id: itemRoutings.id }).from(itemRoutings).where(inArray(itemRoutings.itemId, demoItems))).map(r => r.id)
    if (routings.length) await db.delete(routingOperations).where(inArray(routingOperations.routingId, routings)) // operation_tools cascade
    await db.delete(itemRoutings).where(inArray(itemRoutings.itemId, demoItems))
    await db.delete(itemBom).where(inArray(itemBom.itemId, demoItems))
    const dwgs = (await db.select({ id: drawings.id }).from(drawings).where(inArray(drawings.itemId, demoItems))).map(r => r.id)
    if (dwgs.length) {
      const revs = (await db.select({ id: drawingRevisions.id }).from(drawingRevisions).where(inArray(drawingRevisions.drawingId, dwgs))).map(r => r.id)
      if (revs.length) await db.delete(drawingDimensions).where(inArray(drawingDimensions.revisionId, revs))
      await db.delete(drawingRevisions).where(inArray(drawingRevisions.drawingId, dwgs))
      await db.delete(drawings).where(inArray(drawings.id, dwgs))
    }
    await db.delete(items).where(inArray(items.id, demoItems))
  }
  await db.delete(operations).where(like(operations.code, 'DEMO-%'))
  await db.delete(materialLots).where(like(materialLots.lotNo, 'DEMO-%'))
  await db.delete(materials).where(like(materials.code, 'DEMO-%'))
  await db.delete(vendors).where(like(vendors.code, 'DEMO-%'))
  await db.delete(customers).where(like(customers.code, 'DEMO-%'))
  const demoEmps = (await db.select({ id: employees.id }).from(employees).where(like(employees.name, '%(demo)'))).map(r => r.id)
  if (demoEmps.length) {
    await db.delete(notifications).where(sql`${notifications.userId} in (select id from users where employee_id in ${demoEmps})`).catch(() => {})
    await db.delete(users).where(inArray(users.employeeId, demoEmps))
    await db.update(employees).set({ userId: null }).where(inArray(employees.id, demoEmps)).catch(() => {})
    await db.delete(employees).where(inArray(employees.id, demoEmps))
  }
  log(`removed: ${demoItems.length} items, ${wos.length} work orders, ${jcIds.length} job cards, ${demoEmps.length} people`)
}

// ── Create ───────────────────────────────────────────────────────────────────

type DimSpec = [balloon: string, name: string, nominal: string, lower: string | null, upper: string | null, instrument: string]
interface StepSpec {
  seq: number; op: string; machineType?: string; setup?: number; cycle?: number
  vendor?: string; rate?: number; unit?: 'KG' | 'PIECE'; tool?: [code: string, lifePcs: number]
}
interface ItemSpec {
  code: string; name: string; customerPartNo: string; material: string; stockKg: number; weightKg: number
  drawingNo: string; dims: DimSpec[]; steps: StepSpec[]
}

const ITEMS: ItemSpec[] = [
  {
    code: 'DEMO-SHAFT-01', name: 'Drive Shaft Ø25 × 120 (demo)', customerPartNo: 'SV-4471', material: 'DEMO-EN19', stockKg: 0.62, weightKg: 0.46,
    drawingNo: 'DEMO-DWG-SV-4471',
    dims: [
      ['1', 'Ø25 OD (h6)', '25', '24.987', '25.000', 'Micrometer 0–25'],
      ['2', 'Length 120', '120', '119.9', '120.1', 'Vernier 0–150'],
      ['3', 'Keyway width 8 (N9)', '8', '7.964', '8.000', 'Slip gauge'],
      ['4', 'Thread M16 × 1.5', 'M16x1.5', null, null, 'Thread ring gauge GO/NO-GO'],
      ['5', 'Hardness 45–50 HRC', '47.5', '45', '50', 'Rockwell tester'],
    ],
    steps: [
      { seq: 10, op: 'DEMO-OP-TURN', machineType: 'LATHE', setup: 30, cycle: 6, tool: ['TOOL003', 300] },
      { seq: 20, op: 'DEMO-OP-MILL', machineType: 'VMC', setup: 25, cycle: 4, tool: ['TOOL002', 500] },
      { seq: 30, op: 'DEMO-OP-HT', vendor: 'DEMO-V-HT', rate: 40, unit: 'KG' },
      { seq: 40, op: 'DEMO-OP-GRIND', vendor: 'DEMO-V-GR', rate: 35, unit: 'PIECE' },
      { seq: 50, op: 'DEMO-OP-INSP', machineType: 'INSPECTION', setup: 0, cycle: 3 },
    ],
  },
  {
    code: 'DEMO-FLANGE-02', name: 'Flange 2" #150 (demo)', customerPartNo: 'PP-2210', material: 'DEMO-EN8-PLATE', stockKg: 3.2, weightKg: 2.5,
    drawingNo: 'DEMO-DWG-PP-2210',
    dims: [
      ['1', 'OD Ø152', '152', '151.5', '152.5', 'Vernier 0–200'],
      ['2', 'Bore Ø52.5', '52.5', '52.5', '52.6', 'Bore gauge'],
      ['3', 'PCD Ø120.6', '120.6', '120.4', '120.8', 'CMM'],
      ['4', 'Bolt hole Ø19 (4×)', '19', '19.0', '19.3', 'Plug gauge'],
      ['5', 'Thickness 19', '19', '18.8', '19.2', 'Micrometer 0–25'],
    ],
    steps: [
      { seq: 10, op: 'DEMO-OP-TURN', machineType: 'LATHE', setup: 45, cycle: 10, tool: ['TOOL003', 300] },
      { seq: 20, op: 'DEMO-OP-DRILL', machineType: 'DRILLING', setup: 15, cycle: 4 },
      { seq: 30, op: 'DEMO-OP-MILL', machineType: 'VMC', setup: 30, cycle: 5, tool: ['TOOL001', 2000] },
      { seq: 40, op: 'DEMO-OP-ZN', vendor: 'DEMO-V-ZN', rate: 18, unit: 'PIECE' },
      { seq: 50, op: 'DEMO-OP-DEBURR', machineType: 'OTHER', setup: 0, cycle: 2 },
    ],
  },
  {
    code: 'DEMO-BUSH-03', name: 'Guide Bush Ø40 (demo)', customerPartNo: 'SV-5102', material: 'DEMO-SS304', stockKg: 0.3, weightKg: 0.18,
    drawingNo: 'DEMO-DWG-SV-5102',
    dims: [
      ['1', 'OD Ø40 (f7)', '40', '39.950', '39.975', 'Micrometer 25–50'],
      ['2', 'ID Ø25 (H7)', '25', '25.000', '25.021', 'Bore gauge'],
      ['3', 'Length 30', '30', '29.95', '30.05', 'Vernier 0–150'],
    ],
    steps: [
      { seq: 10, op: 'DEMO-OP-TURN', machineType: 'LATHE', setup: 20, cycle: 5, tool: ['TOOL003', 300] },
      { seq: 20, op: 'DEMO-OP-DEBURR', machineType: 'OTHER', setup: 0, cycle: 1.5 },
      { seq: 30, op: 'DEMO-OP-INSP', machineType: 'INSPECTION', setup: 0, cycle: 2 },
    ],
  },
]

/** Realistic duration (minutes) of one activity period */
const rand = (a: number, b: number) => a + Math.random() * (b - a)
const durationMin = (activity: string, plan: { setup?: number; cycle?: number }) => {
  switch (activity) {
    case 'SETUP': return (plan.setup ?? 20) * rand(0.9, 1.25)
    case 'FIRST_PIECE': return rand(6, 12)
    case 'LOADING': return rand(0.4, 0.9)
    case 'CYCLE': return (plan.cycle ?? 5) * rand(0.95, 1.2)
    case 'UNLOADING': return rand(0.3, 0.7)
    case 'INSPECTION': return rand(0.8, 1.8)
    case 'DEBURRING': return rand(0.8, 1.5)
    case 'TOOL_CHANGE': return rand(4, 9)
    case 'WAITING': return rand(5, 15)
    default: return rand(2, 6)
  }
}

/**
 * The simulated work happened in a few seconds; spread its time stamps over realistic durations ending
 * `endsMinutesAgo` ago (a still-running activity started `runningSinceMin` ago).
 */
const spreadTimeline = async (jobCardId: string, plan: { setup?: number; cycle?: number }, runningSinceMin = 2.5) => {
  const logs = await db.select().from(jobTimeLogs).where(eq(jobTimeLogs.jobCardId, jobCardId)).orderBy(jobTimeLogs.startedAt)
  const closed = logs.filter(l => l.endedAt)
  const open = logs.find(l => !l.endedAt)
  const durations = closed.map(l => durationMin(l.activity, plan))
  const gaps = closed.map(() => rand(0, 0.4))
  const total = durations.reduce((s, d) => s + d, 0) + gaps.reduce((s, g) => s + g, 0)
  let t = Date.now() - (total + (open ? runningSinceMin : 1)) * 60_000
  const firstStart = new Date(t)
  const pieceDone = new Map<string, Date>()
  const pieceStart = new Map<string, Date>()
  for (let i = 0; i < closed.length; i++) {
    const start = new Date(t)
    const end = new Date(t + durations[i] * 60_000)
    await db.update(jobTimeLogs).set({ startedAt: start, endedAt: end, durationSec: (durations[i] * 60).toFixed(1) }).where(eq(jobTimeLogs.id, closed[i].id))
    if (closed[i].pieceId) {
      if (!pieceStart.has(closed[i].pieceId!)) pieceStart.set(closed[i].pieceId!, start)
      pieceDone.set(closed[i].pieceId!, end)
    }
    t = end.getTime() + gaps[i] * 60_000
  }
  if (open) {
    await db.update(jobTimeLogs).set({ startedAt: new Date(Date.now() - runningSinceMin * 60_000) }).where(eq(jobTimeLogs.id, open.id))
    if (open.pieceId && !pieceStart.has(open.pieceId)) pieceStart.set(open.pieceId, new Date(Date.now() - runningSinceMin * 60_000))
  }
  // Piece operations, job card start and piece logs follow the timeline
  for (const [pieceId, start] of pieceStart) {
    const done = pieceDone.get(pieceId)
    await db.update(pieceOperations).set({ startedAt: start, ...(done && { completedAt: done }) })
      .where(and(eq(pieceOperations.pieceId, pieceId), eq(pieceOperations.jobCardId, jobCardId), sql`${pieceOperations.completedAt} is not null or ${pieceOperations.status} = 'IN_PROCESS'`))
  }
  await db.update(jobCards).set({ startedAt: firstStart }).where(eq(jobCards.id, jobCardId))
  await db.update(jobCardLogs).set({ timestamp: firstStart }).where(and(eq(jobCardLogs.jobCardId, jobCardId), eq(jobCardLogs.action, 'START')))
  const doneTimes = [...pieceDone.values()].sort((a, b) => a.getTime() - b.getTime())
  const plogs = await db.select({ id: pieceLogs.id }).from(pieceLogs).where(eq(pieceLogs.jobCardId, jobCardId)).orderBy(pieceLogs.loggedAt)
  for (let i = 0; i < plogs.length && i < doneTimes.length; i++) await db.update(pieceLogs).set({ loggedAt: doneTimes[i] }).where(eq(pieceLogs.id, plogs[i].id))
}

export const createDemo = async () => {
  await loadPermissions()
  await removeDemo()
  const shiftRows = await db.select({ id: shifts.id, name: shifts.name }).from(shifts).where(eq(shifts.isActive, true))
  const shiftId = (name: string) => shiftRows.find(s => s.name === name)?.id ?? shiftRows[0]?.id ?? null

  // People
  const hash = await hashPassword(PASSWORD)
  const person = async (username: string, name: string, role: string, designation: string, shift: string) => {
    const [emp] = await db.insert(employees).values({ code: username, name, designation, department: 'Production', shiftId: shiftId(shift), isActive: true }).returning({ id: employees.id })
    const [u] = await db.insert(users).values({ username, passwordHash: hash, role, employeeId: emp.id, mustChangePassword: false }).returning({ id: users.id })
    await db.update(employees).set({ userId: u.id }).where(eq(employees.id, emp.id))
    return emp.id
  }
  const ramesh = await person('OPI900001', 'Ramesh Patel (demo)', 'OPERATOR', 'CNC Operator', 'Morning')
  const suresh = await person('OPI900002', 'Suresh Yadav (demo)', 'OPERATOR', 'VMC Operator', 'Morning')
  const kavita = await person('QAI900001', 'Kavita Shah (demo)', 'QUALITY', 'Quality Inspector', 'Morning')

  // Customers, vendors, materials with heat lots, operations
  await db.insert(customers).values([
    { code: 'DEMO-C01', name: 'Shree Valves Pvt Ltd (demo)', address: 'Plot 14, GIDC Vatva, Ahmedabad', state: 'Gujarat', gstNumber: '24AAACS1234A1Z5', contactPerson: 'Mr. Mehta', phone: '9800000001' },
    { code: 'DEMO-C02', name: 'Patel Pumps Ltd (demo)', address: 'Shapar Industrial Area, Rajkot', state: 'Gujarat', gstNumber: '24AABCP5678B1Z2', contactPerson: 'Ms. Joshi', phone: '9800000002' },
  ])
  const vend = await db.insert(vendors).values([
    { code: 'DEMO-V-HT', name: 'Gujarat Heat Treaters (demo)', vendorType: 'SERVICE', contactPerson: 'Harish', phone: '9810000001', leadTimeDays: 3 },
    { code: 'DEMO-V-ZN', name: 'Bright Zinc Platers (demo)', vendorType: 'SERVICE', contactPerson: 'Nilesh', phone: '9810000002', leadTimeDays: 2 },
    { code: 'DEMO-V-GR', name: 'Precision Grinders (demo)', vendorType: 'SERVICE', contactPerson: 'Vipul', phone: '9810000003', leadTimeDays: 2 },
  ]).returning({ id: vendors.id, code: vendors.code })
  const vendorId = (code: string) => vend.find(v => v.code === code)!.id
  const mats = await db.insert(materials).values([
    { code: 'DEMO-EN19', name: 'EN19 round bar Ø32 (demo)', materialType: 'RAW_MATERIAL', unit: 'KG', unitCost: '105' },
    { code: 'DEMO-EN8-PLATE', name: 'EN8 plate 25 thk (demo)', materialType: 'RAW_MATERIAL', unit: 'KG', unitCost: '78' },
    { code: 'DEMO-SS304', name: 'SS304 round bar Ø45 (demo)', materialType: 'RAW_MATERIAL', unit: 'KG', unitCost: '265' },
  ]).returning({ id: materials.id, code: materials.code })
  const materialId = (code: string) => mats.find(m => m.code === code)!.id
  const heats = await db.insert(materialLots).values([
    { lotNo: 'DEMO-HEAT-EN19-2601', materialId: materialId('DEMO-EN19'), qtyReceived: '500', qtyAvailable: '500', unit: 'KG', supplierLotNo: 'H58213', storageLocation: 'Rack A-2' },
    { lotNo: 'DEMO-HEAT-EN19-2602', materialId: materialId('DEMO-EN19'), qtyReceived: '300', qtyAvailable: '300', unit: 'KG', supplierLotNo: 'H58290', storageLocation: 'Rack A-2' },
    { lotNo: 'DEMO-HEAT-EN8-2604', materialId: materialId('DEMO-EN8-PLATE'), qtyReceived: '800', qtyAvailable: '800', unit: 'KG', supplierLotNo: 'P77120', storageLocation: 'Plate yard' },
    { lotNo: 'DEMO-HEAT-SS304-2605', materialId: materialId('DEMO-SS304'), qtyReceived: '200', qtyAvailable: '200', unit: 'KG', supplierLotNo: 'S30411', storageLocation: 'Rack C-1' },
  ]).returning({ id: materialLots.id, lotNo: materialLots.lotNo })
  const heatId = (lotNo: string) => heats.find(h => h.lotNo === lotNo)!.id
  const ops = await db.insert(operations).values([
    { code: 'DEMO-OP-TURN', name: 'CNC turning (demo)', operationType: 'MACHINING' },
    { code: 'DEMO-OP-MILL', name: 'VMC milling (demo)', operationType: 'MACHINING' },
    { code: 'DEMO-OP-DRILL', name: 'Drilling & tapping (demo)', operationType: 'MACHINING' },
    { code: 'DEMO-OP-HT', name: 'Hardening & tempering (demo)', operationType: 'EXTERNAL' },
    { code: 'DEMO-OP-ZN', name: 'Zinc plating (demo)', operationType: 'EXTERNAL' },
    { code: 'DEMO-OP-GRIND', name: 'Cylindrical grinding (demo)', operationType: 'EXTERNAL' },
    { code: 'DEMO-OP-DEBURR', name: 'Deburring (demo)', operationType: 'DEBURRING' },
    { code: 'DEMO-OP-INSP', name: 'Final inspection (demo)', operationType: 'INSPECTION' },
  ]).returning({ id: operations.id, code: operations.code })
  const opId = (code: string) => ops.find(o => o.code === code)!.id
  const toolRows = await db.select({ id: tools.id, code: tools.code }).from(tools)

  // Items: drawing + dimensions, BOM, approved routing, released
  const itemIds: Record<string, string> = {}
  for (const spec of ITEMS) {
    const [item] = await db.insert(items).values({
      code: spec.code, name: spec.name, customerPartNo: spec.customerPartNo, drawingNo: spec.drawingNo, weightKg: String(spec.weightKg),
      stockWeightKg: String(spec.stockKg), stockShape: 'ROUND', status: 'RELEASED', releasedAt: new Date(),
    }).returning({ id: items.id })
    itemIds[spec.code] = item.id
    const [dwg] = await db.insert(drawings).values({ drawingNo: spec.drawingNo, itemId: item.id, title: spec.name, isPrimary: true, currentRevision: 'A' }).returning({ id: drawings.id })
    const [rev] = await db.insert(drawingRevisions).values({ drawingId: dwg.id, revision: 'A', isCurrent: true, approvedAt: new Date() }).returning({ id: drawingRevisions.id })
    await db.insert(drawingDimensions).values(spec.dims.map(([balloonNo, dimensionName, nominalValue, lowerLimit, upperLimit, measuringInstrument]) => ({
      revisionId: rev.id, balloonNo, dimensionName, nominalValue, lowerLimit, upperLimit, measuringInstrument, unit: 'mm',
      limitType: lowerLimit ? 'BILATERAL' : null, verifiedAt: new Date(), source: 'MANUAL',
    })))
    await db.insert(itemBom).values({ itemId: item.id, materialId: materialId(spec.material), quantityPerPiece: String(spec.stockKg), unit: 'KG' })
    const [routing] = await db.insert(itemRoutings).values({ itemId: item.id, isActive: true, approvedAt: new Date(), drawingRevisionId: rev.id }).returning({ id: itemRoutings.id })
    for (const st of spec.steps) {
      const [ro] = await db.insert(routingOperations).values({
        routingId: routing.id, sequence: st.seq, operationId: opId(st.op), machineType: (st.machineType ?? null) as never,
        setupTimeMin: st.setup === undefined ? null : String(st.setup), cycleTimeMin: st.cycle === undefined ? null : String(st.cycle),
        isExternal: !!st.vendor, vendorId: st.vendor ? vendorId(st.vendor) : null,
        externalRate: st.rate === undefined ? null : String(st.rate), externalRateUnit: st.unit ?? null,
      }).returning({ id: routingOperations.id })
      const tool = st.tool && toolRows.find(t => t.code === st.tool![0])
      if (tool) await db.insert(operationTools).values({ routingOperationId: ro.id, toolId: tool.id, quantity: 1, expectedLifePieces: st.tool![1] })
    }
  }
  log('master data: 3 items with drawings, BOM and routings; 3 vendors; 3 materials with 4 heat lots')

  // Work orders through the app: create → release (job cards with QR) → assign
  const [admin] = await db.select({ id: users.id }).from(users).where(eq(users.role, 'ADMIN')).limit(1)
  const machineId = async (code: string) => (await db.select({ id: machines.id }).from(machines).where(eq(machines.code, code)).limit(1))[0]?.id
  const due = (days: number) => new Date(Date.now() + days * 86_400_000)
  const makeWo = async (itemCode: string, qty: number, priority: 'HIGH' | 'NORMAL' | 'URGENT', dueDays: number) => {
    const wo = await productionService.createWorkOrder({ itemId: itemIds[itemCode], qty: String(qty), priority, dueDate: due(dueDays), startDate: new Date(), notes: NOTE } as never, admin.id)
    await productionService.releaseWorkOrder(wo.id)
    const cards = await db.select({ id: jobCards.id, sequence: jobCards.sequence, isExternal: jobCards.isExternal })
      .from(jobCards).where(eq(jobCards.woId, wo.id)).orderBy(jobCards.sequence)
    return { ...wo, cards }
  }
  const assign = async (jcId: string, machine: string, operator: string) => {
    const m = await machineId(machine)
    if (m) await productionService.assignJobCard(jcId, m, operator)
  }
  const card = (cards: { id: string; sequence: number }[], seq: number) => cards.find(c => c.sequence === seq)!.id

  // ① Shaft: 20 pcs, 2 lots, work under way
  const shaft = await makeWo('DEMO-SHAFT-01', 20, 'HIGH', 7)
  await assign(card(shaft.cards, 10), 'LAT-001', ramesh)
  await assign(card(shaft.cards, 20), 'VMC-001', suresh)
  await assign(card(shaft.cards, 50), 'INS-001', kavita)
  const lotA = await createLot(shaft.id, { qty: 12, materialLotId: heatId('DEMO-HEAT-EN19-2601'), notes: NOTE }, admin.id)
  await createLot(shaft.id, { qty: 8, materialLotId: heatId('DEMO-HEAT-EN19-2602'), notes: NOTE }, admin.id)
  const piecesA = await db.select({ id: productionPieces.id, pieceNo: productionPieces.pieceNo }).from(productionPieces)
    .where(eq(productionPieces.lotId, lotA.id)).orderBy(productionPieces.pieceNo)
  const pA = (n: number) => piecesA.find(p => p.pieceNo === n)!.id

  // Turning (Ramesh): setup, first piece, pieces 1–10 (piece 7 rejected, tool change after 6), cycle on piece 11 now
  const turn = card(shaft.cards, 10)
  const asRamesh: Actor = { operatorId: ramesh, enforceOwner: false }
  await shopfloorService.startJobCard(turn, asRamesh)
  await startActivity(turn, asRamesh, { activity: 'SETUP' })
  await startActivity(turn, asRamesh, { activity: 'FIRST_PIECE', pieceId: pA(1) })
  for (let n = 1; n <= 10; n++) {
    for (const a of ['LOADING', 'CYCLE', 'UNLOADING'] as const) await startActivity(turn, asRamesh, { activity: a, pieceId: pA(n) })
    if (n % 4 === 0) await startActivity(turn, asRamesh, { activity: 'INSPECTION', pieceId: pA(n) })
    await completePiece(turn, pA(n), asRamesh, n === 7 ? { result: 'REJECTED', rejectReason: 'TOOL_WEAR' } : { result: 'OK' })
    if (n === 6) { await startActivity(turn, asRamesh, { activity: 'TOOL_CHANGE' }); await stopActivity(turn, asRamesh) }
  }
  await startActivity(turn, asRamesh, { activity: 'LOADING', pieceId: pA(11) })
  await startActivity(turn, asRamesh, { activity: 'CYCLE', pieceId: pA(11) })
  await spreadTimeline(turn, { setup: 30, cycle: 6 }, 2.5)

  // Milling (Suresh): setup, pieces 1–5 OK, timer stopped (waiting for the next turned pieces)
  const mill = card(shaft.cards, 20)
  const asSuresh: Actor = { operatorId: suresh, enforceOwner: false }
  await shopfloorService.startJobCard(mill, asSuresh)
  await startActivity(mill, asSuresh, { activity: 'SETUP' })
  for (let n = 1; n <= 5; n++) {
    for (const a of ['LOADING', 'CYCLE', 'UNLOADING', 'DEBURRING'] as const) await startActivity(mill, asSuresh, { activity: a, pieceId: pA(n) })
    await completePiece(mill, pA(n), asSuresh, { result: 'OK' })
  }
  await startActivity(mill, asSuresh, { activity: 'WAITING' })
  await stopActivity(mill, asSuresh)
  await spreadTimeline(mill, { setup: 25, cycle: 4 })

  // Patrol measurements on turned pieces 1–5 (Kavita)
  const [kUser] = await db.select({ id: users.id }).from(users).where(eq(users.employeeId, kavita)).limit(1)
  const dims = await db.select({ id: drawingDimensions.id, balloonNo: drawingDimensions.balloonNo }).from(drawingDimensions)
    .innerJoin(drawingRevisions, eq(drawingDimensions.revisionId, drawingRevisions.id))
    .innerJoin(drawings, eq(drawingRevisions.drawingId, drawings.id))
    .where(eq(drawings.drawingNo, 'DEMO-DWG-SV-4471'))
  const dim = (b: string) => dims.find(d => d.balloonNo === b)!.id
  const od = [24.995, 24.991, 24.998, 24.989, 24.993]
  const len = [120.02, 119.97, 120.04, 120.0, 119.95]
  for (let n = 1; n <= 5; n++) {
    await addMeasurements(pA(n), [
      { dimensionId: dim('1'), measured: od[n - 1], instrument: 'Micrometer 0–25' },
      { dimensionId: dim('2'), measured: len[n - 1], instrument: 'Vernier 0–150' },
      { dimensionId: dim('4'), measuredText: 'OK' },
    ], { jobCardId: turn, inspectionType: 'PATROL', userId: kUser.id, employeeId: kavita })
  }
  log(`shaft ${shaft.woNo}: lot ${lotA.lotNo} + 1 more, turning 9 OK / 1 rejected / piece 11 in cycle, milling 5 OK, patrol measurements`)

  // ② Flange: 10 pcs, 1 lot, nothing started
  const flange = await makeWo('DEMO-FLANGE-02', 10, 'NORMAL', 10)
  await assign(card(flange.cards, 10), 'LAT-001', suresh)
  await assign(card(flange.cards, 20), 'DRL-001', ramesh)
  await assign(card(flange.cards, 30), 'VMC-002', suresh)
  await assign(card(flange.cards, 50), 'INS-001', kavita)
  const lotF = await createLot(flange.id, { qty: 10, materialLotId: heatId('DEMO-HEAT-EN8-2604'), notes: NOTE }, admin.id)
  log(`flange ${flange.woNo}: lot ${lotF.lotNo} ready, nothing started`)

  // ③ Bush: 50 pcs, no lot yet
  const bush = await makeWo('DEMO-BUSH-03', 50, 'URGENT', 4)
  await assign(card(bush.cards, 10), 'LAT-001', ramesh)
  await assign(card(bush.cards, 20), 'DRL-001', suresh)
  log(`bush ${bush.woNo}: released, no lot yet`)

  log(`logins (password ${PASSWORD}): OPI900001 Ramesh (turning), OPI900002 Suresh (milling), QAI900001 Kavita (quality)`)
}

if (import.meta.main) {
  const run = process.argv.includes('--remove') ? removeDemo : createDemo
  run().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1) })
}
