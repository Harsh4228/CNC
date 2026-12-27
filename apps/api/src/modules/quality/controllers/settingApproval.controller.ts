import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
// Setting Approval Report (F-QA-11)
import { Request, Response, NextFunction } from 'express'
import { eq, and, count, desc, gte, lte, ilike, or, inArray, asc } from 'drizzle-orm'
import { db } from '@/config/database'
import { settingApprovals, settingMachineParams, settingProductParams, machines, employees, users, jobCards, lotTasks } from '@/db/schema'
import { generateNumber } from '@/utils/numberSequence'
import { AppError } from '@/middleware/errorHandler'
import { success, paginated } from '@/utils/response'
import type { MachineParamInput, ProductParamInput, SettingApprovalInput } from '../quality.validation'
import {
  machineParamColumns, productParamColumns,
  type SettingApprovalListParams, type SettingApprovalInsert, type SettingStatus,
} from '../quality.types'
import { q, paging, whereAll, endOfDay, num, evaluateBounds, summarise, employeeIdOf } from '../quality.helpers'
import { settingApprovalPrefill } from '../settingApprovalPrefill'
import { qualityLetterhead } from '../letterhead'
import { applySettingDecision, announceTaskDecision } from '@/modules/production/trialApproval'
import { notifyLowTools } from '@/modules/shopfloor/shopfloorOps'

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

/** One setting approval with approver names, its parameters and the OK / NG summary. */
const findSettingApproval = async (id: string) => {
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
}

/** Moves a setting approval forward only from the allowed statuses; 404 if missing, 409 if out of order. */
const transitionSettingApproval = async (
  id: string,
  from: SettingStatus[],
  values: Partial<SettingApprovalInsert>,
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
  return findSettingApproval(id)
}

export const settingApprovalController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(settingApprovals, ['id', 'approvalNo', 'itemCode', 'itemName', 'date', 'status', 'createdAt']), settingApprovals.id)
      const params = q<SettingApprovalListParams>(req)
      const { page, pageSize, offset } = paging(params)
      const where = tq.whereWith(whereAll([
        params.status ? eq(settingApprovals.status, params.status) : undefined,
        params.machineId ? eq(settingApprovals.machineId, params.machineId) : undefined,
        params.woId
          ? or(
            inArray(settingApprovals.jobCardId, db.select({ id: jobCards.id }).from(jobCards).where(eq(jobCards.woId, params.woId))),
            inArray(settingApprovals.taskId, db.select({ id: lotTasks.id }).from(lotTasks).where(eq(lotTasks.woId, params.woId))),
          )
          : undefined,
        params.dateFrom ? gte(settingApprovals.date, params.dateFrom) : undefined,
        params.dateTo ? lte(settingApprovals.date, endOfDay(params.dateTo)) : undefined,
        params.search
          ? or(
            ilike(settingApprovals.approvalNo, `%${params.search}%`),
            ilike(settingApprovals.itemCode, `%${params.search}%`),
            ilike(settingApprovals.itemName, `%${params.search}%`),
          )
          : undefined,
      ]))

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
        .orderBy(...tq.orderBy(desc(settingApprovals.createdAt)))

      const [{ total }] = await db.select({ total: count() }).from(settingApprovals).where(where)

      paginated(res, list, Number(total), page, pageSize)
    } catch (err) { next(err) }
  },

  /** Company name and logo for the printed forms */
  letterhead: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await qualityLetterhead())
    } catch (err) { next(err) }
  },

  /** A new report filled from the routing step (tooling, linked dimensions) or a job card */
  prefill: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await settingApprovalPrefill(req.query as { routingOperationId?: string; jobCardId?: string }))
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as SettingApprovalInput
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
      success(res, await findSettingApproval(id), 'Setting approval created', 201)
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await findSettingApproval(req.params.id))
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const data = req.body as Partial<SettingApprovalInput>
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
      success(res, await findSettingApproval(id), 'Setting approval updated')
    } catch (err) { next(err) }
  },

  inspectorApprove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const userId = req.user!.userId
      const inspectorId = req.body.inspectorId as string | null | undefined
      const sa = await transitionSettingApproval(id, ['PENDING'], {
        status: 'INSPECTOR_APPROVED',
        inspectorId: inspectorId ?? await employeeIdOf(userId),
        inspectorUserId: userId,
        inspectorApprovedAt: new Date(),
      })
      success(res, sa, 'Inspector approved')
    } catch (err) { next(err) }
  },

  qualityApprove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const userId = req.user!.userId
      const qualityId = req.body.qualityId as string | null | undefined
      const sa = await transitionSettingApproval(id, ['INSPECTOR_APPROVED'], {
        status: 'QUALITY_APPROVED',
        qualityId: qualityId ?? await employeeIdOf(userId),
        qualityUserId: userId,
        qualityApprovedAt: new Date(),
      })
      // A report of a task's trial batch: quality's approval opens the task for the other pieces
      const opened = await db.transaction(tx => applySettingDecision(tx, id, { approved: true }, userId))
      announceTaskDecision(opened)
      success(res, sa, opened ? 'Quality approved — the task is open for all pieces' : 'Quality approved')
    } catch (err) { next(err) }
  },

  reject: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const userId = req.user!.userId
      const rejectionReason = req.body.rejectionReason as string
      const sa = await transitionSettingApproval(id, ['PENDING', 'INSPECTOR_APPROVED'], {
        status: 'REJECTED',
        rejectedBy: await employeeIdOf(userId),
        rejectedByUserId: userId,
        rejectedAt: new Date(),
        rejectionReason,
      })
      // A report of a task's trial batch: the task goes back to the operator with the reason
      const sentBack = await db.transaction(tx => applySettingDecision(tx, id, { approved: false, reason: rejectionReason }, userId))
      announceTaskDecision(sentBack)
      if (sentBack?.lowTools?.length) await notifyLowTools(sentBack.lowTools)
      success(res, sa, sentBack?.rejected ? `Setting approval rejected — ${sentBack.rejected} piece${sentBack.rejected === 1 ? ' is' : 's are'} rejected` : 'Setting approval rejected')
    } catch (err) { next(err) }
  },
}
