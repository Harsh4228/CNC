import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, count, desc, ilike, or } from 'drizzle-orm'
import { db } from '@/config/database'
import { inspections, inspectionParameters, employees, jobCards, workOrders, items } from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { AppError } from '@/middleware/errorHandler'
import { success, paginated } from '@/utils/response'
import type { InspectionParameterInput } from '../quality.validation'
import {
  inspectionColumns, parameterColumns,
  type InspectionListParams, type InspectionCreateInput, type InspectionUpdateInput, type EvaluateParameterInput, type Verdict,
} from '../quality.types'
import { q, paging, whereAll, num, evaluateReading, summarise, employeeIdOf } from '../quality.helpers'

/** Expands a parameter with piece-wise readings into one stored row per reading; result decided here. */
const toParameterRows = (inspectionId: string, params: InspectionParameterInput[]) =>
  params.flatMap(p => {
    const base = {
      inspectionId,
      parameterName: p.parameterName,
      nominalValue: p.nominalValue ?? null,
      tolerancePlus: p.tolerancePlus ?? null,
      toleranceMinus: p.toleranceMinus ?? null,
    }
    const readings = p.readings ?? []
    if (!readings.length) {
      return [{
        ...base,
        actualValue: p.actualValue ?? null,
        notes: p.notes ?? null,
        result: evaluateReading(p.actualValue, p.nominalValue, p.tolerancePlus, p.toleranceMinus),
      }]
    }
    return readings.map(r => ({
      ...base,
      actualValue: String(r.actualValue),
      notes: [`P${r.pieceNo}`, p.notes].filter(Boolean).join(' · '),
      result: evaluateReading(r.actualValue, p.nominalValue, p.tolerancePlus, p.toleranceMinus),
    }))
  })

/** One inspection with its parameters and the OK / NG summary. */
const findInspection = async (id: string) => {
  const [ins] = await db
    .select(inspectionColumns)
    .from(inspections)
    .leftJoin(jobCards, eq(inspections.jobCardId, jobCards.id))
    .leftJoin(employees, eq(inspections.inspectorId, employees.id))
    .where(eq(inspections.id, id))
    .limit(1)
  if (!ins) throw new AppError('Inspection not found', 404)
  const parameters = await db
    .select(parameterColumns)
    .from(inspectionParameters)
    .where(eq(inspectionParameters.inspectionId, id))
  return { ...ins, parameters, summary: summarise(parameters.map(p => p.result as Verdict | null)) }
}

export const inspectionController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, {
        ...tableColumns(inspections, ['id', 'inspectionNo', 'jobCardId', 'inspectionType', 'inspectorId', 'status', 'inspectedAt', 'notes']),
        jcNo: jobCards.jcNo,
      }, inspections.id)
      const params = q<InspectionListParams>(req)
      const { page, pageSize, offset } = paging(params)
      const where = tq.whereWith(whereAll([
        params.type ? eq(inspections.inspectionType, params.type) : undefined,
        params.status ? eq(inspections.status, params.status) : undefined,
        params.jobCardId ? eq(inspections.jobCardId, params.jobCardId) : undefined,
        params.search
          ? or(ilike(inspections.inspectionNo, `%${params.search}%`), ilike(jobCards.jcNo, `%${params.search}%`))
          : undefined,
      ]))

      const list = await db
        .select({ ...inspectionColumns, itemName: items.name, itemCode: items.code })
        .from(inspections)
        .leftJoin(jobCards, eq(inspections.jobCardId, jobCards.id))
        .leftJoin(workOrders, eq(jobCards.woId, workOrders.id))
        .leftJoin(items, eq(workOrders.itemId, items.id))
        .leftJoin(employees, eq(inspections.inspectorId, employees.id))
        .where(where)
        .limit(pageSize)
        .offset(offset)
        .orderBy(...tq.orderBy(desc(inspections.inspectedAt)))

      const [{ total }] = await db
        .select({ total: count() })
        .from(inspections)
        .leftJoin(jobCards, eq(inspections.jobCardId, jobCards.id))
        .where(where)

      paginated(res, list, Number(total), page, pageSize)
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await findInspection(req.params.id))
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as InspectionCreateInput
      const userId = req.user?.userId
      const { parameters = [], inspectorId: givenInspector, ...header } = data
      // A client sending its own users.id (not an employee id) is mapped to the linked employee.
      const inspectorId = givenInspector && givenInspector !== userId ? givenInspector : await employeeIdOf(userId)
      if (!inspectorId) throw new AppError('Inspector is required: your login is not linked to an employee', 400)

      const inspectionNo = await generateNumber('INSPECTION')
      const id = await db.transaction(async tx => {
        const [ins] = await tx.insert(inspections).values({
          ...header,
          inspectorId,
          inspectionNo,
          inspectedAt: header.inspectedAt ?? new Date(),
        }).returning({ id: inspections.id })
        const rows = toParameterRows(ins.id, parameters)
        if (rows.length) await tx.insert(inspectionParameters).values(rows)
        return ins.id
      })
      success(res, await findInspection(id), 'Inspection created', 201)
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const data = req.body as InspectionUpdateInput
      const { parameters, inspectorId, ...header } = data
      const values = {
        ...header,
        ...(inspectorId ? { inspectorId } : {}),
        ...(header.inspectedAt === null ? { inspectedAt: new Date() } : {}),
      }
      await db.transaction(async tx => {
        const [ins] = Object.keys(values).length
          ? await tx.update(inspections).set(values).where(eq(inspections.id, id)).returning({ id: inspections.id })
          : await tx.select({ id: inspections.id }).from(inspections).where(eq(inspections.id, id)).limit(1)
        if (!ins) throw new AppError('Inspection not found', 404)
        if (parameters !== undefined) {
          await tx.delete(inspectionParameters).where(eq(inspectionParameters.inspectionId, id))
          const rows = toParameterRows(id, parameters)
          if (rows.length) await tx.insert(inspectionParameters).values(rows)
        }
      })
      success(res, await findInspection(id), 'Inspection updated')
    } catch (err) { next(err) }
  },

  addParameters: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const inspectionId = req.params.id
      const params = req.body as InspectionParameterInput[]
      const [ins] = await db.select({ id: inspections.id }).from(inspections).where(eq(inspections.id, inspectionId)).limit(1)
      if (!ins) throw new AppError('Inspection not found', 404)
      const added = await db.insert(inspectionParameters).values(toParameterRows(inspectionId, params)).returning(parameterColumns)
      success(res, added, 'Parameters added', 201)
    } catch (err) { next(err) }
  },

  /** Stateless tolerance check for the entry form — nothing is saved. */
  evaluateParameters: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const params = req.body.parameters as EvaluateParameterInput[]
      const evaluated = params.map(p => {
        const readings = (p.readings ?? []).map(r => ({
          pieceNo: r.pieceNo,
          result: evaluateReading(r.actualValue, p.nominalValue, p.tolerancePlus, p.toleranceMinus),
        }))
        const single = readings.length ? [] : [evaluateReading(p.actualValue, p.nominalValue, p.tolerancePlus, p.toleranceMinus)]
        const results = readings.length ? readings.map(r => r.result) : single
        return {
          lowerLimit: num(p.nominalValue) !== null && num(p.toleranceMinus) !== null ? num(p.nominalValue)! - num(p.toleranceMinus)! : null,
          upperLimit: num(p.nominalValue) !== null && num(p.tolerancePlus) !== null ? num(p.nominalValue)! + num(p.tolerancePlus)! : null,
          readings,
          result: summarise(results).overallResult,
        }
      })
      const all = evaluated.flatMap(e => (e.readings.length ? e.readings.map(r => r.result) : [e.result]))
      success(res, { parameters: evaluated, summary: summarise(all) })
    } catch (err) { next(err) }
  },
}
