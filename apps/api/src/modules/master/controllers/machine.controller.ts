import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, and, desc, asc, isNotNull, inArray } from 'drizzle-orm'
import { db } from '@/config/database'
import { machines, machineCosts, costHeads, machinePmSchedules, jobCards, operations, employees } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { hashPassword } from '@/utils/password'
import { success } from '@/utils/response'
import { redact, type RedactRules } from '@/utils/visibility'
import { withRate } from '../machineCost'
import { getCostingSettings } from '@/services/costingSettings'
import {
  machineListCols, machineDetailCols, pmScheduleCols,
  type MachineWithCosts, type PmScheduleInsert, type CalculateRateInput,
} from '../master.types'
import { withRunningHours } from '@/modules/maintenance/pmHours'
import { listParams, role, sendPage, paginate, whereAll, searchOn, n } from '../master.helpers'
import { assertMachineSlot } from '@/platform/limits'
import { auditSafely } from '@/modules/auth/audit'

// ── Field visibility per role (see utils/visibility) ─────────────────────────
const machineRules: RedactRules = {
  cost: ['purchaseCost', 'installationCost', 'salvageValue', 'usefulLifeYears', 'depreciationRate', 'hourlyRate', 'avgLoadPercent'],
  costOnly: ['costs', 'rate'],
}

/** Machine with its cost lines (each with ₹/hour) and the computed machine hour rate. */
const findMachine = async (id: string) => {
  const [machine] = await db.select(machineDetailCols).from(machines).where(eq(machines.id, id)).limit(1)
  if (!machine) throw new AppError('Machine not found', 404)
  const lines = await db
    .select({
      id: machineCosts.id, costHeadId: machineCosts.costHeadId, amount: machineCosts.amount,
      notes: machineCosts.notes, costHeadCode: costHeads.code, costHeadName: costHeads.name,
      category: costHeads.category, basis: costHeads.basis,
    })
    .from(machineCosts)
    .innerJoin(costHeads, eq(machineCosts.costHeadId, costHeads.id))
    .where(eq(machineCosts.machineId, id))
    .orderBy(asc(costHeads.category), asc(costHeads.name))
  const { defaultUtilizationPercent } = await getCostingSettings()
  const machineWithRate = { ...machine, ...withRate({ ...machine, defaultUtilizationPercent }, lines) }
  return machineWithRate
}

export const machineController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(machines, ['id', 'code', 'name', 'machineType', 'controlType', 'manufacturer', 'location', 'currentStatus', 'isActive']), machines.id)
      const params = listParams(req)
      const where = tq.whereWith(whereAll([
        searchOn(params.search, machines.name, machines.code),
        params.isActive !== undefined ? eq(machines.isActive, params.isActive) : undefined,
      ]))
      const result = await paginate(params, machines, where, (limit, offset) =>
        db.select(machineListCols).from(machines).where(where).orderBy(...tq.orderBy(asc(machines.name))).limit(limit).offset(offset))
      sendPage(res, redact(role(req), result, machineRules))
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const machine = await findMachine(req.params.id)
      success(res, redact(role(req), machine, machineRules))
    } catch (err) { next(err) }
  },

  /** Rate preview for unsaved form values; each head's basis is looked up here, not trusted from the client. */
  calculateRate: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const input = req.body as CalculateRateInput
      const ids = [...new Set(input.costs.map(c => c.costHeadId))]
      const heads = ids.length
        ? await db.select({ id: costHeads.id, basis: costHeads.basis }).from(costHeads).where(inArray(costHeads.id, ids))
        : []
      const basisById = new Map(heads.map(h => [h.id, h.basis]))
      const missing = ids.filter(id => !basisById.has(id))
      if (missing.length) throw new AppError(`Cost head not found: ${missing.join(', ')}`, 422)
      const lines = input.costs.map(c => ({ ...c, basis: basisById.get(c.costHeadId)! }))
      const { defaultUtilizationPercent } = await getCostingSettings()
      const { costs, rate } = withRate({ ...input, defaultUtilizationPercent }, lines)
      const costsPerHour = costs.map(({ costHeadId, amount, perHour }) => ({ costHeadId, amount, perHour }))
      success(res, { rate, costs: costsPerHour })
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { costs, ...fields } = req.body as MachineWithCosts
      const machineId = await db.transaction(async (tx) => {
        if (fields.isActive !== false) await assertMachineSlot(tx)
        const [machine] = await tx.insert(machines).values(fields).returning({ id: machines.id })
        if (costs?.length) await tx.insert(machineCosts).values(costs.map(c => ({ ...c, machineId: machine.id })))
        return machine.id
      })
      const machine = await findMachine(machineId)
      success(res, redact(role(req), machine, machineRules), 'Machine created', 201)
    } catch (err) { next(err) }
  },

  /** The machine's tablet PIN: stored hashed; null removes it. */
  setTabletPin: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { pin } = req.body as { pin: string | null }
      const [row] = await db.update(machines).set({ tabletPin: pin === null ? null : await hashPassword(pin) })
        .where(eq(machines.id, req.params.id)).returning({ id: machines.id })
      if (!row) throw new AppError('Machine not found', 404)
      success(res, null, pin === null ? 'Tablet PIN removed' : 'Tablet PIN set')
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const { costs, ...fields } = req.body as Partial<MachineWithCosts>
      await db.transaction(async (tx) => {
        // Switching a machine back on takes a place of the plan's machine limit
        if (fields.isActive === true) {
          const [was] = await tx.select({ isActive: machines.isActive }).from(machines).where(eq(machines.id, id)).limit(1)
          if (was && !was.isActive) await assertMachineSlot(tx)
        }
        const [machine] = Object.keys(fields).length
          ? await tx.update(machines).set(fields).where(eq(machines.id, id)).returning({ id: machines.id })
          : await tx.select({ id: machines.id }).from(machines).where(eq(machines.id, id)).limit(1)
        if (!machine) throw new AppError('Machine not found', 404)
        if (costs) {
          await tx.delete(machineCosts).where(eq(machineCosts.machineId, id))
          if (costs.length) await tx.insert(machineCosts).values(costs.map(c => ({ ...c, machineId: id })))
        }
      })
      const machine = await findMachine(id)
      success(res, redact(role(req), machine, machineRules), 'Machine updated')
    } catch (err) { next(err) }
  },

  /**
   * Delete (password confirmed by the route): a machine that was never used is removed with its cost lines;
   * one that job cards, time logs, maintenance… point at is deactivated instead, so history and reports stay
   * right. The answer says which happened.
   */
  remove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const [m] = await db.select({ code: machines.code, name: machines.name }).from(machines).where(eq(machines.id, id)).limit(1)
      if (!m) throw new AppError('Machine not found', 404)
      let deleted = false
      try {
        await db.transaction(async (tx) => {
          await tx.delete(machineCosts).where(eq(machineCosts.machineId, id))
          await tx.delete(machines).where(eq(machines.id, id))
        })
        deleted = true
      } catch (err) {
        // 23503 = other records still point at it (its history)
        if ((err as { code?: string; cause?: { code?: string } }).code !== '23503' && (err as { cause?: { code?: string } }).cause?.code !== '23503') throw err
        await db.update(machines).set({ isActive: false }).where(eq(machines.id, id))
      }
      await auditSafely({
        userId: req.user!.userId, action: deleted ? 'MACHINE_DELETED' : 'MACHINE_DEACTIVATED', entityType: 'machine',
        entityId: id, ipAddress: req.ip ?? null, oldValues: { code: m.code, name: m.name },
      })
      success(res, { deleted }, deleted
        ? `${m.code} deleted`
        : `${m.code} has production / maintenance history, so it was deactivated instead of deleted — its records stay correct`)
    } catch (err) { next(err) }
  },

  getPmSchedules: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const schedules = await db.select(pmScheduleCols).from(machinePmSchedules).where(eq(machinePmSchedules.machineId, req.params.id))
      // Running-hours schedules: how many hours the machine ran since the last PM
      success(res, await withRunningHours(schedules))
    } catch (err) { next(err) }
  },

  createPmSchedule: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data: PmScheduleInsert = { ...req.body, machineId: req.params.id }
      const [m] = await db.select({ id: machines.id }).from(machines).where(eq(machines.id, data.machineId)).limit(1)
      if (!m) throw new AppError('Machine not found', 404)
      const [schedule] = await db.insert(machinePmSchedules).values(data).returning(pmScheduleCols)
      success(res, schedule, 'PM schedule created', 201)
    } catch (err) { next(err) }
  },

  getHistory: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rows = await db
        .select({
          id: jobCards.id, jcNo: jobCards.jcNo, status: jobCards.status, goodQty: jobCards.goodQty,
          rejectQty: jobCards.rejectQty, completedAt: jobCards.completedAt,
          operationName: operations.name, operatorName: employees.name,
        })
        .from(jobCards)
        .leftJoin(operations, eq(jobCards.operationId, operations.id))
        .leftJoin(employees, eq(jobCards.operatorId, employees.id))
        .where(eq(jobCards.machineId, req.params.id))
        .orderBy(desc(jobCards.createdAt))
        .limit(100)
      const history = rows.map(({ operationName, operatorName, ...r }) => ({
        ...r,
        operation: operationName ? { name: operationName } : null,
        operator: operatorName ? { name: operatorName } : null,
      }))
      success(res, history)
    } catch (err) { next(err) }
  },

  getOEE: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const jcs = await db
        .select({
          goodQty: jobCards.goodQty, rejectQty: jobCards.rejectQty, plannedQty: jobCards.plannedQty,
          startedAt: jobCards.startedAt, completedAt: jobCards.completedAt,
        })
        .from(jobCards)
        .where(and(eq(jobCards.machineId, req.params.id), isNotNull(jobCards.completedAt)))
        .orderBy(desc(jobCards.startedAt))
        .limit(200)

      const totalGood = jcs.reduce((s, j) => s + n(j.goodQty), 0)
      const totalReject = jcs.reduce((s, j) => s + n(j.rejectQty), 0)
      const totalPlanned = jcs.reduce((s, j) => s + n(j.plannedQty), 0)
      const totalPieces = totalGood + totalReject

      const quality = totalPieces > 0 ? totalGood / totalPieces : 0
      const performance = totalPlanned > 0 ? Math.min(totalPieces / totalPlanned, 1) : 0
      // Availability: actual run time over an assumed 8 h (480 min) capacity per job card
      const totalRunMs = jcs.reduce((s, j) =>
        s + (j.startedAt && j.completedAt ? j.completedAt.getTime() - j.startedAt.getTime() : 0), 0)
      const totalCapacityMs = jcs.length * 480 * 60 * 1000
      const availability = totalCapacityMs > 0 ? Math.min(totalRunMs / totalCapacityMs, 1) : 0

      const oee = {
        oee: Math.round(availability * performance * quality * 100),
        availability: Math.round(availability * 100),
        performance: Math.round(performance * 100),
        quality: Math.round(quality * 100),
        totalJobs: jcs.length,
        totalGood,
        totalReject,
        totalPlanned,
      }
      success(res, oee)
    } catch (err) { next(err) }
  },
}
