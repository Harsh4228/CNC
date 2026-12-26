// Loads the shop's own data the routing planner's CAM run decides with (routeShop.ts holds the rules): the item's
// material and raw stock, the machine types and machines, CAM's machine and tool libraries, the drawing's threads and
// the setup times recorded on job cards. Read only; company data through `db`.
import { and, desc, eq, gt, isNotNull } from 'drizzle-orm'
import { db } from '@/config/database'
import { camMachines, camToolSpecs, drawingDimensions, items, jobCards, machines, materials } from '@/db/schema'
import { listMachineTypes } from '../master/machineTypes'
import { findPrimaryRevision } from '../engineering/drawingLinks'
import type { CuttingRow, ToolKind } from './toolLibrary'
import type { CamMachineRow, ItemStock, LibraryCutting, MachineTypeRow, ShopMachine, ThreadDim } from './routeShop'

export interface RouteShop {
  material: string | null
  stock: ItemStock
  types: MachineTypeRow[]
  machines: ShopMachine[]
  camMachines: CamMachineRow[]
  library: LibraryCutting[]
  threadDims: ThreadDim[]
  /** Recorded setup minutes per machine type, newest first */
  setupHistory: Map<string, number[]>
}

const num = (v: string | null | undefined) => (v == null || v === '' ? null : Number(v))

/** Machine types and machines only: enough to tell which routing steps CAM programs */
export async function loadMachineKinds(): Promise<Pick<RouteShop, 'types' | 'machines'>> {
  const [types, rows] = await Promise.all([
    listMachineTypes(),
    db.select({
      machineType: machines.machineType, controlType: machines.controlType, controllerMake: machines.controllerMake,
      maxRpm: machines.spindleMaxRpm, maxTurningDiaMm: machines.maxTurningDiaMm, axes: machines.numberOfAxes,
    }).from(machines).where(eq(machines.isActive, true)),
  ])
  return { types, machines: rows.map(m => ({ ...m, controlType: String(m.controlType), maxTurningDiaMm: num(m.maxTurningDiaMm) })) }
}

export async function loadRouteShop(itemId: string): Promise<RouteShop> {
  const [itemRows, kinds, camRows, toolRows, rev, history] = await Promise.all([
    db.select({
      materialSpec: items.materialSpec, rawName: materials.name, stockShape: items.stockShape, stockSizeMm: items.stockSizeMm,
      stockWidthMm: items.stockWidthMm, stockLengthMm: items.stockLengthMm,
    }).from(items).leftJoin(materials, eq(items.rawMaterialId, materials.id)).where(eq(items.id, itemId)).limit(1),
    loadMachineKinds(),
    db.select({
      machineType: camMachines.machineType, control: camMachines.control, maxRpm: camMachines.maxRpm, maxFeed: camMachines.maxFeed,
      rapidRate: camMachines.rapidRate, toolChangeSec: camMachines.toolChangeSec, rotary: camMachines.rotary,
    }).from(camMachines).where(eq(camMachines.isActive, true)),
    db.select({ kind: camToolSpecs.kind, cuttingData: camToolSpecs.cuttingData }).from(camToolSpecs).where(eq(camToolSpecs.isActive, true)).limit(500),
    findPrimaryRevision(db, itemId),
    // The newest recorded setups (minutes > 0) with the type of the machine they were done on
    db.select({ machineType: machines.machineType, minutes: jobCards.setupTimeActualMin })
      .from(jobCards).innerJoin(machines, eq(jobCards.machineId, machines.id))
      .where(and(isNotNull(jobCards.setupTimeActualMin), gt(jobCards.setupTimeActualMin, '0')))
      .orderBy(desc(jobCards.createdAt)).limit(1000),
  ])
  const item = itemRows[0]
  const threadDims = rev
    ? (await db.select({
      balloonNo: drawingDimensions.balloonNo, name: drawingDimensions.dimensionName, nominal: drawingDimensions.nominalValue,
      tolerance: drawingDimensions.toleranceText, featureKind: drawingDimensions.featureKind, quantity: drawingDimensions.quantity,
    }).from(drawingDimensions).where(and(eq(drawingDimensions.revisionId, rev.id), eq(drawingDimensions.dimensionType, 'THREAD'))))
      .map(d => ({ ...d, quantity: d.quantity ?? 1 }))
    : []
  const setupHistory = new Map<string, number[]>()
  for (const h of history) {
    const list = setupHistory.get(h.machineType) ?? []
    // 200 newest per type are plenty for a median
    if (list.length < 200) list.push(Number(h.minutes))
    setupHistory.set(h.machineType, list)
  }
  return {
    // The item's own spec first (it is what the drawing says); the raw material's name when the spec is empty
    material: [item?.materialSpec, item?.rawName].filter(Boolean).join(' / ') || null,
    stock: { shape: item?.stockShape ?? null, sizeMm: num(item?.stockSizeMm), widthMm: num(item?.stockWidthMm), lengthMm: num(item?.stockLengthMm) },
    ...kinds,
    camMachines: camRows.map(m => ({ ...m, rotary: String(m.rotary), toolChangeSec: Number(m.toolChangeSec) })),
    library: toolRows.map(t => ({ kind: t.kind as ToolKind, cuttingData: Array.isArray(t.cuttingData) ? (t.cuttingData as CuttingRow[]) : [] })),
    threadDims,
    setupHistory,
  }
}
