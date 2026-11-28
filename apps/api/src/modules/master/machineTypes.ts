// Each company's machine types (Master → Machines → Machine types). The code (VMC, TURN_MILL…) is what machines,
// routing steps, NC programs and type rates store; the name is what the screens show. A type that a machine,
// routing step or NC program still uses cannot be removed (rename the step / move the machine first).
import { Request, Response, NextFunction } from 'express'
import { asc, count, eq, max } from 'drizzle-orm'
import { db } from '@/config/database'
import { machineTypes, machines, routingOperations, ncPrograms } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import type { Db } from '@/modules/engineering/drawingLinks'
import { toMachineTypeCode } from './master.validation'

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

