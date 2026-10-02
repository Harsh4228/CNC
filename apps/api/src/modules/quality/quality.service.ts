import { eq, and, count, desc, isNull, gte, lte, ilike, or, inArray, asc, type SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  inspections, inspectionParameters, firstPieceApprovals, ncr, capa, employees,
  jobCards, workOrders, machines,
  pieceLogs, pieceRejectLog, rejectReasons,
  salesOrders, customers,
  materialLots,
  items, users,
  settingApprovals, settingMachineParams, settingProductParams,
} from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { AppError } from '@/middleware/errorHandler'
import type {
  InspectionParameterInput, MachineParamInput, ProductParamInput, SettingApprovalInput,
} from './quality.validators'

type InspectionType = typeof inspections.$inferSelect['inspectionType']
type InspectionStatus = typeof inspections.$inferSelect['status']
type Disposition = NonNullable<typeof ncr.$inferSelect['disposition']>
type CapaStatus = typeof capa.$inferSelect['status']
type FpaStatus = typeof firstPieceApprovals.$inferSelect['status']
type SettingStatus = typeof settingApprovals.$inferSelect['status']
type Verdict = 'OK' | 'NG'

interface Page { page?: number; pageSize?: number }

// ── Helpers ──────────────────────────────────────────────────────────────────
const paging = (p: Page) => {
  const page = p.page ?? 1
  const pageSize = p.pageSize ?? 20
  return { page, pageSize, offset: (page - 1) * pageSize }
}

const round2 = (n: number) => Math.round(n * 100) / 100
const pct = (part: number, whole: number) => (whole > 0 ? round2((part / whole) * 100) : 0)
const endOfDay = (d: Date) => { const x = new Date(d); x.setHours(23, 59, 59, 999); return x }
/** drizzle's and() skips undefined entries and returns undefined when none remain. */
const whereAll = (conds: (SQL | undefined)[]) => and(...conds)

const EPS = 1e-9
const num = (v: string | number | null | undefined) => (v === null || v === undefined || v === '' ? null : Number(v))

/** In-tolerance check: actual must lie within nominal − tolMinus … nominal + tolPlus. */
const evaluateReading = (
  actual: string | number | null | undefined,
  nominal: string | number | null | undefined,
  tolPlus: string | number | null | undefined,
  tolMinus: string | number | null | undefined,
): Verdict | null => {
  const a = num(actual)
  const n = num(nominal)
  if (a === null || n === null) return null
  const plus = num(tolPlus)
  const minus = num(tolMinus)
  if (plus !== null && a > n + Math.abs(plus) + EPS) return 'NG'
  if (minus !== null && a < n - Math.abs(minus) - EPS) return 'NG'
  return 'OK'
}

/** Absolute-bound check used by the setting approval form (upper / lower limits in mm). */
const evaluateBounds = (v: number | null | undefined, upper: number | null, lower: number | null): Verdict | null => {
  if (v === null || v === undefined) return null
  if (upper !== null && v > upper + EPS) return 'NG'
  if (lower !== null && v < lower - EPS) return 'NG'
  return 'OK'
}

const summarise = (results: (Verdict | null | undefined)[]) => {
  const evaluated = results.filter((r): r is Verdict => r === 'OK' || r === 'NG')
  const ngCount = evaluated.filter(r => r === 'NG').length
  const okCount = evaluated.length - ngCount
  return {
    totalReadings: results.length,
    evaluatedReadings: evaluated.length,
    okCount,
    ngCount,
    passRate: evaluated.length ? pct(okCount, evaluated.length) : null,
    overallResult: (evaluated.length ? (ngCount ? 'NG' : 'OK') : null) as Verdict | null,
  }
}

/** Resolves the employee linked to a login; FK columns like inspectorId reference employees, not users. */
/** Name of an approver: the employee's name, else the login (username / e-mail and role). */
const approverName = async (employeeId: string | null, userId: string | null) => {
  if (employeeId) {
    const [e] = await db.select({ name: employees.name }).from(employees).where(eq(employees.id, employeeId)).limit(1)
    if (e?.name) return e.name
  }
  if (!userId) return null
  const [u] = await db.select({ username: users.username, email: users.email, role: users.role, name: employees.name })
    .from(users).leftJoin(employees, eq(users.employeeId, employees.id)).where(eq(users.id, userId)).limit(1)
  if (!u) return null
  return u.name ?? `${u.username ?? u.email ?? 'User'} (${u.role})`
}

const employeeIdOf = async (userId?: string) => {
  if (!userId) return null
  const [u] = await db.select({ employeeId: users.employeeId }).from(users).where(eq(users.id, userId)).limit(1)
  return u?.employeeId ?? null
}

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

const inspectionColumns = {
  id: inspections.id,
  inspectionNo: inspections.inspectionNo,
  jobCardId: inspections.jobCardId,
  inspectionType: inspections.inspectionType,
  inspectorId: inspections.inspectorId,
  status: inspections.status,
  inspectedAt: inspections.inspectedAt,
  notes: inspections.notes,
  jcNo: jobCards.jcNo,
  inspectorName: employees.name,
}

const parameterColumns = {
  id: inspectionParameters.id,
  parameterName: inspectionParameters.parameterName,
  nominalValue: inspectionParameters.nominalValue,
  tolerancePlus: inspectionParameters.tolerancePlus,
  toleranceMinus: inspectionParameters.toleranceMinus,
  actualValue: inspectionParameters.actualValue,
  result: inspectionParameters.result,
  notes: inspectionParameters.notes,
}

const fpaColumns = {
  id: firstPieceApprovals.id,
  jobCardId: firstPieceApprovals.jobCardId,
  status: firstPieceApprovals.status,
  approvedBy: firstPieceApprovals.approvedBy,
  approvedAt: firstPieceApprovals.approvedAt,
  rejectionReason: firstPieceApprovals.rejectionReason,
  createdAt: firstPieceApprovals.createdAt,
}

const ncrColumns = {
  id: ncr.id,
  ncrNo: ncr.ncrNo,
  jobCardId: ncr.jobCardId,
  inspectionId: ncr.inspectionId,
  qty: ncr.qty,
  description: ncr.description,
  disposition: ncr.disposition,
  dispositionAt: ncr.dispositionAt,
  capaId: ncr.capaId,
  createdAt: ncr.createdAt,
}

const withNcrStatus = <T extends { disposition: string | null }>(n: T) =>
  ({ ...n, status: (n.disposition ? 'CLOSED' : 'OPEN') as 'OPEN' | 'CLOSED' })

const capaColumns = {
  id: capa.id,
  capaNo: capa.capaNo,
  ncrId: capa.ncrId,
  rootCause: capa.rootCause,
  correctiveAction: capa.correctiveAction,
  preventiveAction: capa.preventiveAction,
  responsiblePersonId: capa.responsiblePersonId,
  dueDate: capa.dueDate,
  status: capa.status,
  closedAt: capa.closedAt,
  createdAt: capa.createdAt,
}

const machineParamColumns = {
  id: settingMachineParams.id,
  seqNo: settingMachineParams.seqNo,
  tooling: settingMachineParams.tooling,
  rpm: settingMachineParams.rpm,
  feed: settingMachineParams.feed,
  coolantRatio: settingMachineParams.coolantRatio,
  checkPressure: settingMachineParams.checkPressure,
  remarks: settingMachineParams.remarks,
}

const productParamColumns = {
  id: settingProductParams.id,
  seqNo: settingProductParams.seqNo,
  productCharacteristic: settingProductParams.productCharacteristic,
  productSpecification: settingProductParams.productSpecification,
  toleranceUpperMm: settingProductParams.toleranceUpperMm,
  toleranceLowerMm: settingProductParams.toleranceLowerMm,
  instrument: settingProductParams.instrument,
  observations: settingProductParams.observations,
}

const isBlankMachineParam = (p: MachineParamInput) =>
  ![p.tooling, p.rpm, p.feed, p.coolantRatio, p.checkPressure, p.remarks].some(v => v != null && v !== '')

const isBlankProductParam = (p: ProductParamInput) =>
  ![p.productCharacteristic, p.productSpecification, p.toleranceUpperMm, p.toleranceLowerMm, p.instrument]
    .some(v => v != null && v !== '') && !(p.observations ?? []).some(v => v !== null)

const machineParamRows = (settingApprovalId: string, params: MachineParamInput[]) =>
  params.filter(p => !isBlankMachineParam(p)).map(p => ({
    settingApprovalId,
    seqNo: p.seqNo,
    tooling: p.tooling ?? null,
    rpm: p.rpm ?? null,
    feed: p.feed ?? null,
    coolantRatio: p.coolantRatio ?? null,
    checkPressure: p.checkPressure ?? null,
    remarks: p.remarks ?? null,
  }))

const productParamRows = (settingApprovalId: string, params: ProductParamInput[]) =>
  params.filter(p => !isBlankProductParam(p)).map(p => ({
    settingApprovalId,
    seqNo: p.seqNo,
    productCharacteristic: p.productCharacteristic ?? null,
    productSpecification: p.productSpecification ?? null,
    toleranceUpperMm: p.toleranceUpperMm ?? null,
    toleranceLowerMm: p.toleranceLowerMm ?? null,
    instrument: p.instrument ?? null,
    observations: p.observations ?? [],
  }))

type ProductParamRow = { toleranceUpperMm: string | null; toleranceLowerMm: string | null; observations: (number | null)[] | null }

/** Adds per-observation and per-characteristic OK/NG verdicts. */
const evaluateProductParam = <T extends ProductParamRow>(p: T) => {
  const upper = num(p.toleranceUpperMm)
  const lower = num(p.toleranceLowerMm)
  const observationResults = (p.observations ?? []).map(v => evaluateBounds(v, upper, lower))
  return { ...p, observationResults, result: summarise(observationResults).overallResult }
}

/** Header columns of a setting approval that are written from the request body. */
const settingHeader = (d: Partial<SettingApprovalInput>) => {
  const { machineParams: _m, productParams: _p, date, ...rest } = d
  return { ...rest, ...(date ? { date } : {}) }
}

// ── Service ──────────────────────────────────────────────────────────────────
export const qualityService = {
  // INSPECTIONS
  listInspections: async (params: Page & { type?: InspectionType; status?: InspectionStatus; jobCardId?: string; search?: string }) => {
    const { page, pageSize, offset } = paging(params)
    const where = whereAll([
      params.type ? eq(inspections.inspectionType, params.type) : undefined,
      params.status ? eq(inspections.status, params.status) : undefined,
      params.jobCardId ? eq(inspections.jobCardId, params.jobCardId) : undefined,
      params.search
        ? or(ilike(inspections.inspectionNo, `%${params.search}%`), ilike(jobCards.jcNo, `%${params.search}%`))
        : undefined,
    ])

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
      .orderBy(desc(inspections.inspectedAt))

    const [{ total }] = await db
      .select({ total: count() })
      .from(inspections)
      .leftJoin(jobCards, eq(inspections.jobCardId, jobCards.id))
      .where(where)

    return { items: list, total: Number(total), page, pageSize }
  },

  getInspection: async (id: string) => {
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
  },

  createInspection: async (
    data: {
      jobCardId: string; inspectionType: InspectionType; inspectorId?: string | null; status?: InspectionStatus
      inspectedAt?: Date | null; notes?: string | null; parameters?: InspectionParameterInput[]
    },
    userId?: string,
  ) => {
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
    return qualityService.getInspection(id)
  },

  updateInspection: async (
    id: string,
    data: {
      jobCardId?: string; inspectionType?: InspectionType; inspectorId?: string | null; status?: InspectionStatus
      inspectedAt?: Date | null; notes?: string | null; parameters?: InspectionParameterInput[]
    },
  ) => {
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
    return qualityService.getInspection(id)
  },

  addParameters: async (inspectionId: string, params: InspectionParameterInput[]) => {
    const [ins] = await db.select({ id: inspections.id }).from(inspections).where(eq(inspections.id, inspectionId)).limit(1)
    if (!ins) throw new AppError('Inspection not found', 404)
    return db.insert(inspectionParameters).values(toParameterRows(inspectionId, params)).returning(parameterColumns)
  },

  /** Stateless tolerance check for the entry form — nothing is saved. */
  evaluateParameters: (params: (Omit<InspectionParameterInput, 'parameterName'> & { parameterName?: string })[]) => {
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
    return { parameters: evaluated, summary: summarise(all) }
  },

  // FIRST PIECE APPROVALS
  listFirstPieceApprovals: async (status?: FpaStatus) =>
    db
      .select({ ...fpaColumns, jcNo: jobCards.jcNo })
      .from(firstPieceApprovals)
      .leftJoin(jobCards, eq(firstPieceApprovals.jobCardId, jobCards.id))
      .where(status ? eq(firstPieceApprovals.status, status) : undefined)
      .orderBy(desc(firstPieceApprovals.createdAt)),

  decideFirstPiece: async (jobCardId: string, userId: string, status: 'APPROVED' | 'REJECTED', rejectionReason?: string) => {
    const approvedBy = await employeeIdOf(userId)
    const values = { status, approvedBy, approvedAt: new Date(), rejectionReason: rejectionReason ?? null }
    const [existing] = await db
      .select({ id: firstPieceApprovals.id })
      .from(firstPieceApprovals)
      .where(and(eq(firstPieceApprovals.jobCardId, jobCardId), eq(firstPieceApprovals.status, 'PENDING')))
      .limit(1)

    const [fpa] = existing
      ? await db.update(firstPieceApprovals).set(values).where(eq(firstPieceApprovals.id, existing.id)).returning(fpaColumns)
      : await db.insert(firstPieceApprovals).values({ jobCardId, ...values }).returning(fpaColumns)
    return fpa
  },

  approveFirstPiece: (jobCardId: string, userId: string) =>
    qualityService.decideFirstPiece(jobCardId, userId, 'APPROVED'),

  rejectFirstPiece: (jobCardId: string, userId: string, rejectionReason: string) =>
    qualityService.decideFirstPiece(jobCardId, userId, 'REJECTED', rejectionReason),

  // NCR
  listNcr: async (params: Page & { search?: string; jobCardId?: string; disposition?: Disposition }) => {
    const { page, pageSize, offset } = paging(params)
    const where = whereAll([
      params.jobCardId ? eq(ncr.jobCardId, params.jobCardId) : undefined,
      params.disposition ? eq(ncr.disposition, params.disposition) : undefined,
      params.search
        ? or(
          ilike(ncr.ncrNo, `%${params.search}%`),
          ilike(ncr.description, `%${params.search}%`),
          ilike(jobCards.jcNo, `%${params.search}%`),
        )
        : undefined,
    ])
    const list = await db
      .select({ ...ncrColumns, jcNo: jobCards.jcNo })
      .from(ncr)
      .leftJoin(jobCards, eq(ncr.jobCardId, jobCards.id))
      .where(where)
      .limit(pageSize)
      .offset(offset)
      .orderBy(desc(ncr.createdAt))
    const [{ total }] = await db
      .select({ total: count() })
      .from(ncr)
      .leftJoin(jobCards, eq(ncr.jobCardId, jobCards.id))
      .where(where)
    return { items: list.map(withNcrStatus), total: Number(total), page, pageSize }
  },

  getNcr: async (id: string) => {
    const [n] = await db
      .select({ ...ncrColumns, jcNo: jobCards.jcNo })
      .from(ncr)
      .leftJoin(jobCards, eq(ncr.jobCardId, jobCards.id))
      .where(eq(ncr.id, id))
      .limit(1)
    if (!n) throw new AppError('NCR not found', 404)
    return withNcrStatus(n)
  },

  createNcr: async (data: Omit<typeof ncr.$inferInsert, 'ncrNo'>) => {
    const ncrNo = await generateNumber('NCR')
    const [n] = await db.insert(ncr).values({ ...data, ncrNo }).returning({ id: ncr.id })
    return qualityService.getNcr(n.id)
  },

  updateNcr: async (id: string, data: Partial<typeof ncr.$inferInsert>) => {
    const [n] = await db.update(ncr).set(data).where(eq(ncr.id, id)).returning({ id: ncr.id })
    if (!n) throw new AppError('NCR not found', 404)
    return qualityService.getNcr(id)
  },

  disposeNcr: async (id: string, disposition: Disposition, disposedBy: string) => {
    const [n] = await db
      .update(ncr)
      .set({ disposition, dispositionBy: disposedBy, dispositionAt: new Date() })
      .where(eq(ncr.id, id))
      .returning({ id: ncr.id })
    if (!n) throw new AppError('NCR not found', 404)
    return qualityService.getNcr(id)
  },

  /** An NCR is closed once it has a disposition; closing without one requires it in the request. */
  closeNcr: async (id: string, userId: string, disposition?: Disposition) => {
    const current = await qualityService.getNcr(id)
    if (disposition) return qualityService.disposeNcr(id, disposition, userId)
    if (!current.disposition) throw new AppError('Record a disposition before closing the NCR', 400)
    return current
  },

  // CAPA
  listCapa: async (params: Page & { search?: string; status?: CapaStatus; ncrId?: string }) => {
    const { page, pageSize, offset } = paging(params)
    const where = whereAll([
      params.status ? eq(capa.status, params.status) : undefined,
      params.ncrId ? eq(capa.ncrId, params.ncrId) : undefined,
      params.search
        ? or(
          ilike(capa.capaNo, `%${params.search}%`),
          ilike(capa.rootCause, `%${params.search}%`),
          ilike(ncr.ncrNo, `%${params.search}%`),
        )
        : undefined,
    ])
    const list = await db
      .select({ ...capaColumns, ncrNo: ncr.ncrNo })
      .from(capa)
      .leftJoin(ncr, eq(capa.ncrId, ncr.id))
      .where(where)
      .limit(pageSize)
      .offset(offset)
      .orderBy(desc(capa.createdAt))
    const [{ total }] = await db
      .select({ total: count() })
      .from(capa)
      .leftJoin(ncr, eq(capa.ncrId, ncr.id))
      .where(where)
    return { items: list, total: Number(total), page, pageSize }
  },

  getCapa: async (id: string) => {
    const [c] = await db
      .select({ ...capaColumns, ncrNo: ncr.ncrNo, responsiblePersonName: employees.name })
      .from(capa)
      .leftJoin(ncr, eq(capa.ncrId, ncr.id))
      .leftJoin(employees, eq(capa.responsiblePersonId, employees.id))
      .where(eq(capa.id, id))
      .limit(1)
    if (!c) throw new AppError('CAPA not found', 404)
    return c
  },

  createCapa: async (data: Omit<typeof capa.$inferInsert, 'capaNo'>) => {
    const capaNo = await generateNumber('CAPA')
    const [c] = await db.insert(capa).values({ ...data, capaNo }).returning({ id: capa.id })
    return qualityService.getCapa(c.id)
  },

  updateCapa: async (id: string, data: Partial<typeof capa.$inferInsert>) => {
    const [c] = await db.update(capa).set(data).where(eq(capa.id, id)).returning({ id: capa.id })
    if (!c) throw new AppError('CAPA not found', 404)
    return qualityService.getCapa(id)
  },

  closeCapa: async (id: string, verifiedBy: string) => {
    const [c] = await db
      .update(capa)
      .set({ status: 'CLOSED', closedAt: new Date(), verifiedBy })
      .where(eq(capa.id, id))
      .returning({ id: capa.id })
    if (!c) throw new AppError('CAPA not found', 404)
    return qualityService.getCapa(id)
  },

  // REPORTS
  getQualityReport: async (params: { dateFrom?: Date; dateTo?: Date; machineId?: string }) => {
    const where = whereAll([
      params.dateFrom ? gte(pieceLogs.loggedAt, params.dateFrom) : undefined,
      params.dateTo ? lte(pieceLogs.loggedAt, endOfDay(params.dateTo)) : undefined,
      params.machineId ? eq(jobCards.machineId, params.machineId) : undefined,
    ])

    const rows = await db
      .select({
        goodQty: pieceLogs.goodQty,
        rejectQty: pieceLogs.rejectQty,
        loggedAt: pieceLogs.loggedAt,
        machineId: jobCards.machineId,
        machineName: machines.name,
        operatorId: pieceLogs.operatorId,
        operatorName: employees.name,
      })
      .from(pieceLogs)
      .innerJoin(jobCards, eq(pieceLogs.jobCardId, jobCards.id))
      .leftJoin(machines, eq(jobCards.machineId, machines.id))
      .leftJoin(employees, eq(pieceLogs.operatorId, employees.id))
      .where(where)

    const reasonRows = await db
      .select({
        qty: pieceRejectLog.qty,
        loggedAt: pieceLogs.loggedAt,
        reason: rejectReasons.description,
        reasonCode: rejectReasons.code,
      })
      .from(pieceRejectLog)
      .innerJoin(pieceLogs, eq(pieceRejectLog.pieceLogId, pieceLogs.id))
      .innerJoin(jobCards, eq(pieceLogs.jobCardId, jobCards.id))
      .leftJoin(rejectReasons, eq(pieceRejectLog.rejectReasonId, rejectReasons.id))
      .where(where)

    const [{ openNcrs }] = await db.select({ openNcrs: count() }).from(ncr).where(isNull(ncr.disposition))

    const totalGood = rows.reduce((s, r) => s + Number(r.goodQty), 0)
    const totalRejected = rows.reduce((s, r) => s + Number(r.rejectQty), 0)
    const totalProduced = totalGood + totalRejected

    const group = <K extends string>(keyOf: (r: typeof rows[number]) => K, nameOf: (r: typeof rows[number]) => string) => {
      const map = new Map<K, { name: string; goodQty: number; rejectQty: number }>()
      rows.forEach(r => {
        const key = keyOf(r)
        const g = map.get(key) ?? { name: nameOf(r), goodQty: 0, rejectQty: 0 }
        g.goodQty += Number(r.goodQty)
        g.rejectQty += Number(r.rejectQty)
        map.set(key, g)
      })
      return map
    }

    const byMachine = Array.from(group(r => r.machineId ?? 'unknown', r => r.machineName ?? 'Unknown').values())
      .map(m => ({ machineName: m.name, goodQty: m.goodQty, rejectQty: m.rejectQty, rejectionRate: pct(m.rejectQty, m.goodQty + m.rejectQty) }))

    const byOperator = Array.from(group(r => r.operatorId, r => r.operatorName ?? 'Unknown').values())
      .map(o => ({ operatorName: o.name, goodQty: o.goodQty, rejectQty: o.rejectQty, rejectionRate: pct(o.rejectQty, o.goodQty + o.rejectQty) }))

    const reasonTotals = new Map<string, number>()
    const reasonsByDay = new Map<string, Map<string, number>>()
    reasonRows.forEach(r => {
      const reason = r.reason ?? r.reasonCode ?? 'Unspecified'
      const qty = Number(r.qty)
      reasonTotals.set(reason, (reasonTotals.get(reason) ?? 0) + qty)
      const day = r.loggedAt.toISOString().split('T')[0]
      const dayMap = reasonsByDay.get(day) ?? new Map<string, number>()
      dayMap.set(reason, (dayMap.get(reason) ?? 0) + qty)
      reasonsByDay.set(day, dayMap)
    })
    const topOf = (m?: Map<string, number>) =>
      m ? Array.from(m.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ?? '' : ''
    const totalReasonQty = Array.from(reasonTotals.values()).reduce((s, v) => s + v, 0)
    const byReason = Array.from(reasonTotals.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([reason, qty]) => ({ reason, count: qty, share: pct(qty, totalReasonQty) }))

    const trendMap = new Map<string, { goodQty: number; rejectQty: number }>()
    rows.forEach(r => {
      const date = r.loggedAt.toISOString().split('T')[0]
      const d = trendMap.get(date) ?? { goodQty: 0, rejectQty: 0 }
      d.goodQty += Number(r.goodQty)
      d.rejectQty += Number(r.rejectQty)
      trendMap.set(date, d)
    })
    const trend = Array.from(trendMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, d]) => ({
        date,
        goodQty: d.goodQty,
        rejectQty: d.rejectQty,
        rejectionRate: pct(d.rejectQty, d.goodQty + d.rejectQty),
        topReason: topOf(reasonsByDay.get(date)),
      }))

    return {
      summary: {
        totalProduced,
        totalGood,
        totalRejected,
        rejectionRate: pct(totalRejected, totalProduced),
        firstPassYield: pct(totalGood, totalProduced),
        ppm: totalProduced > 0 ? Math.round((totalRejected / totalProduced) * 1_000_000) : 0,
        openNCRs: Number(openNcrs),
      },
      byMachine,
      byOperator,
      byReason,
      trend,
    }
  },

  getTraceability: async ({ search, type }: { search: string; type: 'jc' | 'so' | 'lot' }) => {
    if (type === 'jc') {
      const [jc] = await db
        .select({
          id: jobCards.id,
          jcNo: jobCards.jcNo,
          status: jobCards.status,
          goodQty: jobCards.goodQty,
          rejectQty: jobCards.rejectQty,
          startedAt: jobCards.startedAt,
          woId: jobCards.woId,
          machineName: machines.name,
          operatorName: employees.name,
        })
        .from(jobCards)
        .leftJoin(machines, eq(jobCards.machineId, machines.id))
        .leftJoin(employees, eq(jobCards.operatorId, employees.id))
        .where(eq(jobCards.jcNo, search))
        .limit(1)

      if (!jc) throw new AppError('Job card not found', 404)

      const [wo] = await db
        .select({ id: workOrders.id, woNo: workOrders.woNo, status: workOrders.status })
        .from(workOrders)
        .where(eq(workOrders.id, jc.woId))
        .limit(1)

      const children = wo ? [{
        type: 'work_order',
        id: wo.id,
        title: wo.woNo,
        subtitle: `Status: ${wo.status}`,
        details: { Status: wo.status },
        children: [],
      }] : []

      return {
        trace: {
          type: 'job_card',
          id: jc.id,
          title: jc.jcNo,
          subtitle: `${jc.machineName ?? 'N/A'} | ${jc.operatorName ?? 'N/A'}`,
          details: {
            Status: jc.status,
            'Good Qty': String(jc.goodQty),
            'Reject Qty': String(jc.rejectQty),
            Started: jc.startedAt ? jc.startedAt.toISOString().split('T')[0] : 'N/A',
          },
          children,
        },
      }
    }

    if (type === 'so') {
      const [so] = await db
        .select({
          id: salesOrders.id,
          soNo: salesOrders.soNo,
          status: salesOrders.status,
          customerName: customers.name,
        })
        .from(salesOrders)
        .leftJoin(customers, eq(salesOrders.customerId, customers.id))
        .where(eq(salesOrders.soNo, search))
        .limit(1)

      if (!so) throw new AppError('Sales order not found', 404)

      const wos = await db
        .select({ id: workOrders.id, woNo: workOrders.woNo, status: workOrders.status })
        .from(workOrders)
        .where(eq(workOrders.soId, so.id))

      return {
        trace: {
          type: 'sales_order',
          id: so.id,
          title: so.soNo,
          subtitle: so.customerName ?? '',
          details: { Status: so.status, Customer: so.customerName ?? '' },
          children: wos.map(wo => ({
            type: 'work_order',
            id: wo.id,
            title: wo.woNo,
            subtitle: `Status: ${wo.status}`,
            details: { Status: wo.status },
            children: [],
          })),
        },
      }
    }

    const [lot] = await db
      .select({ id: materialLots.id, lotNo: materialLots.lotNo, status: materialLots.status })
      .from(materialLots)
      .where(eq(materialLots.lotNo, search))
      .limit(1)

    if (!lot) throw new AppError('Material lot not found', 404)

    const jcs = await db
      .select({
        id: jobCards.id,
        jcNo: jobCards.jcNo,
        status: jobCards.status,
        machineName: machines.name,
      })
      .from(jobCards)
      .leftJoin(machines, eq(jobCards.machineId, machines.id))
      .where(eq(jobCards.materialLotId, lot.id))

    return {
      trace: {
        type: 'lot',
        id: lot.id,
        title: lot.lotNo,
        subtitle: `Status: ${lot.status}`,
        details: { Status: lot.status },
        children: jcs.map(jc => ({
          type: 'job_card',
          id: jc.id,
          title: jc.jcNo,
          subtitle: jc.machineName ?? '',
          details: { Status: jc.status },
          children: [],
        })),
      },
    }
  },

  // ── Setting Approval Report (F-QA-11) ──────────────────────────────────────
  listSettingApprovals: async (params: Page & { status?: SettingStatus; machineId?: string; dateFrom?: Date; dateTo?: Date; search?: string }) => {
    const { page, pageSize, offset } = paging(params)
    const where = whereAll([
      params.status ? eq(settingApprovals.status, params.status) : undefined,
      params.machineId ? eq(settingApprovals.machineId, params.machineId) : undefined,
      params.dateFrom ? gte(settingApprovals.date, params.dateFrom) : undefined,
      params.dateTo ? lte(settingApprovals.date, endOfDay(params.dateTo)) : undefined,
      params.search
        ? or(
          ilike(settingApprovals.approvalNo, `%${params.search}%`),
          ilike(settingApprovals.itemCode, `%${params.search}%`),
          ilike(settingApprovals.itemName, `%${params.search}%`),
        )
        : undefined,
    ])

    const list = await db
      .select({
        id: settingApprovals.id,
        approvalNo: settingApprovals.approvalNo,
        itemCode: settingApprovals.itemCode,
        itemName: settingApprovals.itemName,
        machineCode: machines.code,
        machineName: machines.name,
        operatorName: employees.name,
        date: settingApprovals.date,
        status: settingApprovals.status,
        createdAt: settingApprovals.createdAt,
      })
      .from(settingApprovals)
      .leftJoin(machines, eq(settingApprovals.machineId, machines.id))
      .leftJoin(employees, eq(settingApprovals.operatorId, employees.id))
      .where(where)
      .limit(pageSize)
      .offset(offset)
      .orderBy(desc(settingApprovals.createdAt))

    const [{ total }] = await db.select({ total: count() }).from(settingApprovals).where(where)

    return { items: list, total: Number(total), page, pageSize }
  },

  createSettingApproval: async (data: SettingApprovalInput) => {
    const approvalNo = await generateNumber('SA')
    const id = await db.transaction(async tx => {
      const [sa] = await tx.insert(settingApprovals).values({
        ...settingHeader(data),
        approvalNo,
        date: data.date ?? new Date(),
      }).returning({ id: settingApprovals.id })
      const mRows = machineParamRows(sa.id, data.machineParams ?? [])
      const pRows = productParamRows(sa.id, data.productParams ?? [])
      if (mRows.length) await tx.insert(settingMachineParams).values(mRows)
      if (pRows.length) await tx.insert(settingProductParams).values(pRows)
      return sa.id
    })
    return qualityService.getSettingApproval(id)
  },

  getSettingApproval: async (id: string) => {
    const [sa] = await db
      .select({
        id: settingApprovals.id,
        approvalNo: settingApprovals.approvalNo,
        jobCardId: settingApprovals.jobCardId,
        itemCode: settingApprovals.itemCode,
        itemName: settingApprovals.itemName,
        partNo: settingApprovals.partNo,
        material: settingApprovals.material,
        heatNo: settingApprovals.heatNo,
        lotNo: settingApprovals.lotNo,
        machineId: settingApprovals.machineId,
        operationId: settingApprovals.operationId,
        operatorId: settingApprovals.operatorId,
        shiftId: settingApprovals.shiftId,
        date: settingApprovals.date,
        status: settingApprovals.status,
        inspectorId: settingApprovals.inspectorId,
        inspectorApprovedAt: settingApprovals.inspectorApprovedAt,
        qualityId: settingApprovals.qualityId,
        qualityApprovedAt: settingApprovals.qualityApprovedAt,
        rejectedBy: settingApprovals.rejectedBy,
        rejectedAt: settingApprovals.rejectedAt,
        rejectionReason: settingApprovals.rejectionReason,
        inspectorUserId: settingApprovals.inspectorUserId,
        qualityUserId: settingApprovals.qualityUserId,
        rejectedByUserId: settingApprovals.rejectedByUserId,
        remarks: settingApprovals.remarks,
        createdAt: settingApprovals.createdAt,
        machineName: machines.name,
        machineCode: machines.code,
        operatorName: employees.name,
      })
      .from(settingApprovals)
      .leftJoin(machines, eq(settingApprovals.machineId, machines.id))
      .leftJoin(employees, eq(settingApprovals.operatorId, employees.id))
      .where(eq(settingApprovals.id, id))
      .limit(1)

    if (!sa) throw new AppError('Setting approval not found', 404)
    const [inspectorName, qualityName, rejectedByName] = await Promise.all([
      sa.inspectorApprovedAt ? approverName(sa.inspectorId, sa.inspectorUserId) : null,
      sa.qualityApprovedAt ? approverName(sa.qualityId, sa.qualityUserId) : null,
      sa.rejectedAt ? approverName(sa.rejectedBy, sa.rejectedByUserId) : null,
    ])

    const machineParams = await db
      .select(machineParamColumns)
      .from(settingMachineParams)
      .where(eq(settingMachineParams.settingApprovalId, id))
      .orderBy(asc(settingMachineParams.seqNo))
    const productParams = (await db
      .select(productParamColumns)
      .from(settingProductParams)
      .where(eq(settingProductParams.settingApprovalId, id))
      .orderBy(asc(settingProductParams.seqNo))).map(evaluateProductParam)

    const verdicts = summarise(productParams.flatMap(p => p.observationResults))
    return {
      ...sa,
      inspectorName,
      qualityName,
      rejectedByName,
      machineParams,
      productParams,
      summary: {
        characteristics: productParams.length,
        ngCharacteristics: productParams.filter(p => p.result === 'NG').length,
        ...verdicts,
      },
    }
  },

  updateSettingApproval: async (id: string, data: Partial<SettingApprovalInput>) => {
    const { machineParams, productParams } = data
    const header = settingHeader(data)
    await db.transaction(async tx => {
      const [current] = await tx
        .select({ status: settingApprovals.status })
        .from(settingApprovals)
        .where(eq(settingApprovals.id, id))
        .limit(1)
      if (!current) throw new AppError('Setting approval not found', 404)
      if (current.status === 'QUALITY_APPROVED') throw new AppError('A quality-approved setting approval cannot be edited', 409)

      if (Object.keys(header).length) await tx.update(settingApprovals).set(header).where(eq(settingApprovals.id, id))
      if (machineParams !== undefined) {
        await tx.delete(settingMachineParams).where(eq(settingMachineParams.settingApprovalId, id))
        const rows = machineParamRows(id, machineParams)
        if (rows.length) await tx.insert(settingMachineParams).values(rows)
      }
      if (productParams !== undefined) {
        await tx.delete(settingProductParams).where(eq(settingProductParams.settingApprovalId, id))
        const rows = productParamRows(id, productParams)
        if (rows.length) await tx.insert(settingProductParams).values(rows)
      }
    })
    return qualityService.getSettingApproval(id)
  },

  /** Moves a setting approval forward only from the allowed statuses; 404 if missing, 409 if out of order. */
  transitionSettingApproval: async (
    id: string,
    from: SettingStatus[],
    values: Partial<typeof settingApprovals.$inferInsert>,
  ) => {
    const [sa] = await db
      .update(settingApprovals)
      .set(values)
      .where(and(eq(settingApprovals.id, id), inArray(settingApprovals.status, from)))
      .returning({ id: settingApprovals.id })
    if (!sa) {
      const [exists] = await db
        .select({ status: settingApprovals.status })
        .from(settingApprovals)
        .where(eq(settingApprovals.id, id))
        .limit(1)
      if (!exists) throw new AppError('Setting approval not found', 404)
      throw new AppError(`Not allowed while status is ${exists.status}`, 409)
    }
    return qualityService.getSettingApproval(id)
  },

  inspectorApprove: async (id: string, userId: string, inspectorId?: string | null) =>
    qualityService.transitionSettingApproval(id, ['PENDING'], {
      status: 'INSPECTOR_APPROVED',
      inspectorId: inspectorId ?? await employeeIdOf(userId),
      inspectorUserId: userId,
      inspectorApprovedAt: new Date(),
    }),

  qualityApprove: async (id: string, userId: string, qualityId?: string | null) =>
    qualityService.transitionSettingApproval(id, ['INSPECTOR_APPROVED'], {
      status: 'QUALITY_APPROVED',
      qualityId: qualityId ?? await employeeIdOf(userId),
      qualityUserId: userId,
      qualityApprovedAt: new Date(),
    }),

  rejectSettingApproval: async (id: string, userId: string, rejectionReason: string) =>
    qualityService.transitionSettingApproval(id, ['PENDING', 'INSPECTOR_APPROVED'], {
      status: 'REJECTED',
      rejectedBy: await employeeIdOf(userId),
      rejectedByUserId: userId,
      rejectedAt: new Date(),
      rejectionReason,
    }),
}
