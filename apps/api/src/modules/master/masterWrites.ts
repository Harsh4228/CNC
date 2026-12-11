// Create / update rules of the masters that do more than insert the validated body, shared by the normal create and
// update routes and the Excel import (masterImport.ts) — so an imported record is identical to a hand-made one.
import { eq } from 'drizzle-orm'
import { kgPerMeterOf } from '@/modules/stores/barCut.rules'
import { items, machines, machineCosts, materials, tools } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { assertMachineSlot } from '@/platform/limits'
import { isPieceUnit } from '@/utils/units'
import type { Db } from '@/modules/engineering/drawingLinks'
import type { ItemInsert, MachineCostInput, MachineInsert, MaterialInsert, ToolInsert } from './master.types'
import { newItemCode, type ItemType } from './itemCode'
import { nextMaterialCode } from './materialCode'
import { normaliseHandling, prepareNewItem } from './itemRules'
import { normaliseStartFrom } from './itemStart'
import { assertMachineType } from './machineTypes'

// ── Machines ─────────────────────────────────────────────────────────────────
/** A new active machine takes a place of the plan's machine limit (checked in the same transaction). */
export const insertMachine = async (tx: Db, fields: MachineInsert, costs?: MachineCostInput[]) => {
  await assertMachineType(tx, fields.machineType)
  if (fields.isActive !== false) await assertMachineSlot(tx)
  const [machine] = await tx.insert(machines).values(fields).returning({ id: machines.id })
  if (costs?.length) await tx.insert(machineCosts).values(costs.map(c => ({ ...c, machineId: machine.id })))
  return machine.id
}

/** Switching a machine back on takes a place of the plan's machine limit. Returns null when there is no such machine. */
export const updateMachineFields = async (tx: Db, id: string, fields: Partial<MachineInsert>) => {
  await assertMachineType(tx, fields.machineType)
  if (fields.isActive === true) {
    const [was] = await tx.select({ isActive: machines.isActive }).from(machines).where(eq(machines.id, id)).limit(1)
    if (was && !was.isActive) await assertMachineSlot(tx)
  }
  const [machine] = Object.keys(fields).length
    ? await tx.update(machines).set(fields).where(eq(machines.id, id)).returning({ id: machines.id })
    : await tx.select({ id: machines.id }).from(machines).where(eq(machines.id, id)).limit(1)
  return machine?.id ?? null
}

// ── Materials ────────────────────────────────────────────────────────────────
/** The code (MI###) is generated here, in the insert transaction — the client never sends one. */
export const insertMaterial = async (tx: Db, data: Omit<MaterialInsert, 'code' | 'ownerType'>) => {
  const code = await nextMaterialCode('OWN', tx)
  const [mat] = await tx.insert(materials)
    .values({ ...withBarWeight(data), code, ownerType: 'OWN', weightPerPieceKg: isPieceUnit(data.unit) ? data.weightPerPieceKg : null })
    .returning({ id: materials.id, code: materials.code })
  return mat
}

/** Weight per piece only makes sense for piece units — cleared when the (new or current) unit is not one. */
export const materialUpdateValues = (data: Partial<MaterialInsert>, currentUnit: string) => {
  const d = withBarWeight(data)
  return isPieceUnit(d.unit ?? currentUnit) ? d : { ...d, weightPerPieceKg: null }
}

/** A bar material with a shape and size but no typed weight per metre gets the steel one (round, hex, square). */
const withBarWeight = <T extends Partial<MaterialInsert>>(data: T): T => {
  if (data.kgPerMeter || !data.shape || !data.sizeMm) return data
  const kg = kgPerMeterOf(data.shape, Number(data.sizeMm))
  return kg ? { ...data, kgPerMeter: String(kg) } : data
}

// ── Tools ────────────────────────────────────────────────────────────────────
/** A new tool starts with its full life remaining. */
export const newToolValues = (data: ToolInsert): ToolInsert =>
  ({ ...data, name: data.name?.trim() || data.code, currentLifeRemaining: data.currentLifeRemaining ?? data.totalLife ?? null })

// ── Items ────────────────────────────────────────────────────────────────────
type NewItemFields = Omit<ItemInsert, 'code' | 'itemType'> & { itemType: ItemType; code?: string | null }

/** Inserts an item with its generated code (itemCode.ts) and the type rules applied. Returns its id and code. */
export const insertItem = async (tx: Db, fields: NewItemFields) => {
  const { handlingCharge, startFrom, boughtPricePerPiece } = await prepareNewItem(fields)
  const { code: typed, ...rest } = fields
  const code = await newItemCode(fields.itemType, typed, tx)
  const [item] = await tx.insert(items)
    .values({ ...rest, code, handlingCharge, startFrom, boughtPricePerPiece })
    .returning({ id: items.id, code: items.code })
  return item
}

/** The stored item an update is checked against. */
export interface ItemUpdateBase {
  itemType: ItemType
  startFrom: ItemInsert['startFrom']
  boughtPricePerPiece: string | null
}

/** Update fields with the type rules applied (the code and type never change). Throws for a job-work item losing its customer. */
export const itemUpdateValues = <F extends Partial<ItemInsert>>(current: ItemUpdateBase, input: F) => {
  const { code: _code, itemType: _type, ...fields } = input
  if (current.itemType === 'JOB_WORK' && fields.customerId === null) throw new AppError('A job-work item needs its customer', 422)
  if (fields.handlingCharge !== undefined) fields.handlingCharge = normaliseHandling(current.itemType, fields.handlingCharge)
  if (fields.startFrom !== undefined || fields.boughtPricePerPiece !== undefined) {
    Object.assign(fields, normaliseStartFrom(
      current.itemType,
      fields.startFrom !== undefined ? fields.startFrom : current.startFrom,
      fields.boughtPricePerPiece !== undefined ? fields.boughtPricePerPiece : current.boughtPricePerPiece,
    ))
  }
  return fields
}
