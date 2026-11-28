// Each company's machine types (Master → Machines → Machine types). The code (VMC, TURN_MILL…) is what machines,
// routing steps, NC programs and type rates store; the name is what the screens show. A type that a machine,
// routing step or NC program still uses cannot be removed (rename the step / move the machine first).
import { Request, Response, NextFunction } from 'express'
import { and, asc, count, eq, isNotNull, max } from 'drizzle-orm'
import { db } from '@/config/database'
import { machineTypes, machines, routingOperations, ncPrograms, machineTypeRates } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import type { Db } from '@/modules/engineering/drawingLinks'
import { toMachineTypeCode } from './master.validation'
import { getCostingSettings, updateCostingSettings } from '@/services/costingSettings'
import { shopOverhead } from '@/services/shopOverhead'

export const listMachineTypes = (tx: Db = db) =>
  tx.select({ code: machineTypes.code, name: machineTypes.name })
    .from(machineTypes).orderBy(asc(machineTypes.sortOrder), asc(machineTypes.name))

/** The codes of this company's machine types */
export const knownMachineTypes = async (tx: Db = db) => new Set((await listMachineTypes(tx)).map(t => t.code))

/** A machine / routing step names a type of this company — 422 otherwise */
export const assertMachineType = async (tx: Db, code: string | null | undefined) => {
  if (!code) return
  const [t] = await tx.select({ code: machineTypes.code }).from(machineTypes).where(eq(machineTypes.code, code)).limit(1)
  if (!t) throw new AppError(`Machine type ${code} is not in your list — add it under Master → Machines → Machine types`, 422)
}

export const machineTypeController = {
  list: async (_req: Request, res: Response, next: NextFunction) => {
    try { success(res, await listMachineTypes()) } catch (err) { next(err) }
  },

  /** Adds a type by name; its code is the name in capitals ("Turn mill" → TURN_MILL) */
  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const name = String(req.body.name).trim()
      const code = toMachineTypeCode(name)
      if (!code) throw new AppError('Give the type a name with letters or digits', 422)
      const [taken] = await db.select({ name: machineTypes.name }).from(machineTypes).where(eq(machineTypes.code, code)).limit(1)
      if (taken) throw new AppError(`"${taken.name}" is already in the list`, 409)
      const [{ last }] = await db.select({ last: max(machineTypes.sortOrder) }).from(machineTypes)
      const [row] = await db.insert(machineTypes).values({ code, name, sortOrder: (last ?? 0) + 1 })
        .returning({ code: machineTypes.code, name: machineTypes.name })
      success(res, row, 'Machine type added', 201)
    } catch (err) { next(err) }
  },

  remove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const code = req.params.code
      const [[m], [r], [p]] = await Promise.all([
        db.select({ n: count() }).from(machines).where(eq(machines.machineType, code)),
        db.select({ n: count() }).from(routingOperations).where(eq(routingOperations.machineType, code)),
        db.select({ n: count() }).from(ncPrograms).where(eq(ncPrograms.machineType, code)),
      ])
      const uses = [
        Number(m.n) ? `${m.n} machine${Number(m.n) === 1 ? '' : 's'}` : '',
        Number(r.n) ? `${r.n} routing step${Number(r.n) === 1 ? '' : 's'}` : '',
        Number(p.n) ? `${p.n} NC program${Number(p.n) === 1 ? '' : 's'}` : '',
      ].filter(Boolean)
      if (uses.length) throw new AppError(`${code} is used by ${uses.join(', ')} — change those first`, 409)
      const [gone] = await db.delete(machineTypes).where(eq(machineTypes.code, code)).returning({ code: machineTypes.code })
      if (!gone) throw new AppError('Machine type not found', 404)
      success(res, null, 'Machine type removed')
    } catch (err) { next(err) }
  },
}

// ── Shop cost in machine rates (Machines page: "Apply shop cost") ─────────────
/** Whether the shop's fixed costs are in the machine rates, and what that adds per productive machine hour */
const shopCostState = async () => {
  const [settings, shop, fixed, fixedTypes] = await Promise.all([
    getCostingSettings(),
    shopOverhead(),
    db.select({ code: machines.code }).from(machines).where(and(eq(machines.isActive, true), isNotNull(machines.hourlyRate))),
    db.select({ name: machineTypes.name }).from(machineTypeRates)
      .innerJoin(machineTypes, eq(machineTypeRates.machineType, machineTypes.code)).where(isNotNull(machineTypeRates.hourlyRate)),
  ])
  return {
    applied: !!settings.shopCostInMachineRate,
    monthly: shop.monthly,
    perMachineHour: shop.perMachineHour,
    machineCount: shop.machineCount,
    machineHoursPerMonth: shop.machineHoursPerMonth,
    /** Machines with their own fixed hourly rate: that rate is charged as typed, without the shop share */
    fixedRateMachines: fixed.map(f => f.code),
    /** Machine types with a fixed quoting rate (Machine Rates tab): quotes use it as typed, without the shop share */
    fixedRateTypes: fixedTypes.map(f => f.name),
  }
}

export const machineShopCostController = {
  get: async (_req: Request, res: Response, next: NextFunction) => {
    try { success(res, await shopCostState()) } catch (err) { next(err) }
  },
  set: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const apply = req.body.apply === true
      await updateCostingSettings({ shopCostInMachineRate: apply ? 1 : 0 }, req.user?.userId)
      success(res, await shopCostState(), apply ? 'Shop cost is now part of every machine hour rate' : 'Shop cost is charged separately on quotes again')
    } catch (err) { next(err) }
  },
}
