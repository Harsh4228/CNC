import { eq, and, count, desc, isNull, gte, lte, sql, ilike, or } from 'drizzle-orm'
import { toDate } from '../utils/dateUtils'
import { db } from '../config/database'
import {
  inspections, inspectionParameters, firstPieceApprovals, ncr, capa, employees,
  jobCards, workOrders, machines, operations,
  pieceLogs,
  salesOrders, customers,
  materialLots,
  items,
  settingApprovals, settingMachineParams, settingProductParams,
} from '../db/schema'
import { generateNumber } from '../utils/numberSequence'
import { AppError } from '../middleware/errorHandler'

export const qualityService = {
  async listInspections(params: { page?: number; pageSize?: number; type?: string; status?: string; jobCardId?: string; search?: string }) {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize

    const conditions = []
    if (params.type) conditions.push(eq(inspections.inspectionType, params.type as typeof inspections.$inferSelect['inspectionType']))
    if (params.status) conditions.push(eq(inspections.status, params.status as typeof inspections.$inferSelect['status']))
    if (params.jobCardId) conditions.push(eq(inspections.jobCardId, params.jobCardId))
    if (params.search) {
      const sc = or(
        ilike(inspections.inspectionNo, `%${params.search}%`),
        ilike(jobCards.jcNo, `%${params.search}%`),
      )
      if (sc) conditions.push(sc)
    }

    const list = await db
      .select({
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
        itemName: items.name,
        itemCode: items.code,
      })
      .from(inspections)
      .leftJoin(jobCards, eq(inspections.jobCardId, jobCards.id))
      .leftJoin(workOrders, eq(jobCards.woId, workOrders.id))
      .leftJoin(items, eq(workOrders.itemId, items.id))
      .leftJoin(employees, eq(inspections.inspectorId, employees.id))
      .where(conditions.length ? and(...conditions) : undefined)
      .limit(pageSize)
      .offset(offset)
      .orderBy(desc(inspections.inspectedAt))

    const [{ total }] = await db
      .select({ total: count() })
      .from(inspections)
      .leftJoin(jobCards, eq(inspections.jobCardId, jobCards.id))
      .where(conditions.length ? and(...conditions) : undefined)

    return { items: list, total: Number(total), page, pageSize }
  },

  async getInspection(id: string) {
    const [ins] = await db.select().from(inspections).where(eq(inspections.id, id)).limit(1)
    if (!ins) throw new AppError('Inspection not found', 404)
    const params = await db.select().from(inspectionParameters).where(eq(inspectionParameters.inspectionId, id))
    return { ...ins, parameters: params }
  },

  async createInspection(data: typeof inspections.$inferInsert) {
    const inspNo = await generateNumber('INSPECTION')
    const [ins] = await db.insert(inspections).values({
      ...data,
      inspectionNo: inspNo,
      inspectedAt: toDate(data.inspectedAt) ?? new Date(),
    }).returning()
    return ins
  },

  async updateInspection(id: string, data: Partial<typeof inspections.$inferInsert>) {
    const [ins] = await db.update(inspections).set({
      ...data,
      ...(data.inspectedAt !== undefined && { inspectedAt: toDate(data.inspectedAt) ?? new Date() }),
    }).where(eq(inspections.id, id)).returning()
    if (!ins) throw new AppError('Inspection not found', 404)
    return ins
  },

  async addParameters(inspectionId: string, params: typeof inspectionParameters.$inferInsert[]) {
    return db.insert(inspectionParameters).values(params.map(p => ({ ...p, inspectionId }))).returning()
  },

  async listFirstPieceApprovals(status?: string) {
    const conditions = status ? [eq(firstPieceApprovals.status, status as typeof firstPieceApprovals.$inferSelect['status'])] : []
    return db
      .select()
      .from(firstPieceApprovals)
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(firstPieceApprovals.createdAt))
  },

  async approveFirstPiece(jobCardId: string, approvedBy: string) {
    const [existing] = await db
      .select()
      .from(firstPieceApprovals)
      .where(and(eq(firstPieceApprovals.jobCardId, jobCardId), eq(firstPieceApprovals.status, 'PENDING')))
      .limit(1)

    if (existing) {
      return db
        .update(firstPieceApprovals)
        .set({ status: 'APPROVED', approvedBy, approvedAt: new Date() })
        .where(eq(firstPieceApprovals.id, existing.id))
        .returning()
    }

    const [fpa] = await db
      .insert(firstPieceApprovals)
      .values({ jobCardId, approvedBy, approvedAt: new Date(), status: 'APPROVED' })
      .returning()
    return fpa
  },

  async rejectFirstPiece(jobCardId: string, approvedBy: string, rejectionReason: string) {
    const [existing] = await db
      .select()
      .from(firstPieceApprovals)
      .where(and(eq(firstPieceApprovals.jobCardId, jobCardId), eq(firstPieceApprovals.status, 'PENDING')))
      .limit(1)

    if (existing) {
      return db
        .update(firstPieceApprovals)
        .set({ status: 'REJECTED', approvedBy, approvedAt: new Date(), rejectionReason })
        .where(eq(firstPieceApprovals.id, existing.id))
        .returning()
    }

    const [fpa] = await db
      .insert(firstPieceApprovals)
      .values({ jobCardId, approvedBy, approvedAt: new Date(), status: 'REJECTED', rejectionReason })
      .returning()
    return fpa
  },

  // NCR
  async listNcr(params: { page?: number; pageSize?: number; status?: string }) {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize

    const ncrList = await db.select().from(ncr).limit(pageSize).offset(offset).orderBy(desc(ncr.createdAt))
    const [{ total }] = await db.select({ total: count() }).from(ncr)
    return { items: ncrList, total: Number(total), page, pageSize }
  },

  async getNcr(id: string) {
    const [n] = await db.select().from(ncr).where(eq(ncr.id, id)).limit(1)
    if (!n) throw new AppError('NCR not found', 404)
    return n
  },

  async createNcr(data: typeof ncr.$inferInsert) {
    const ncrNo = await generateNumber('NCR')
    const [n] = await db.insert(ncr).values({ ...data, ncrNo }).returning()
    return n
  },

  async updateNcr(id: string, data: Partial<typeof ncr.$inferInsert>) {
    const [n] = await db.update(ncr).set(data).where(eq(ncr.id, id)).returning()
    if (!n) throw new AppError('NCR not found', 404)
    return n
  },

  async disposeNcr(id: string, disposition: string, disposedBy: string) {
    const [n] = await db
      .update(ncr)
      .set({ disposition: disposition as typeof ncr.$inferSelect['disposition'], dispositionBy: disposedBy, dispositionAt: new Date() })
      .where(eq(ncr.id, id))
      .returning()
    return n
  },

  // CAPA
  async listCapa(params: { page?: number; pageSize?: number }) {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize
    const capaList = await db.select().from(capa).limit(pageSize).offset(offset).orderBy(desc(capa.createdAt))
    const [{ total }] = await db.select({ total: count() }).from(capa)
    return { items: capaList, total: Number(total), page, pageSize }
  },

  async getCapa(id: string) {
    const [c] = await db.select().from(capa).where(eq(capa.id, id)).limit(1)
    if (!c) throw new AppError('CAPA not found', 404)
    return c
  },

  async createCapa(data: typeof capa.$inferInsert) {
    const capaNo = await generateNumber('CAPA')
    const [c] = await db.insert(capa).values({ ...data, capaNo }).returning()
    return c
  },

  async updateCapa(id: string, data: Partial<typeof capa.$inferInsert>) {
    const [c] = await db.update(capa).set(data).where(eq(capa.id, id)).returning()
    if (!c) throw new AppError('CAPA not found', 404)
    return c
  },

  async closeCapa(id: string, verifiedBy: string) {
    const [c] = await db
      .update(capa)
      .set({ status: 'CLOSED', closedAt: new Date(), verifiedBy })
      .where(eq(capa.id, id))
      .returning()
    return c
  },

  async getQualityReport(params: { dateFrom?: string; dateTo?: string; machineId?: string }) {
    const conditions = []
    if (params.dateFrom) conditions.push(gte(pieceLogs.loggedAt, new Date(params.dateFrom)))
    if (params.dateTo) {
      const toDate = new Date(params.dateTo)
      toDate.setHours(23, 59, 59, 999)
      conditions.push(lte(pieceLogs.loggedAt, toDate))
    }

    // Base piece logs joined to jobCards → machines + employees
    const jcConditions = []
    if (params.machineId) jcConditions.push(eq(jobCards.machineId, params.machineId))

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
      .where(and(
        ...(conditions.length ? conditions : [sql`1=1`]),
        ...(jcConditions.length ? jcConditions : [sql`1=1`]),
      ))

    // Open NCR count
    const [{ openNcrs }] = await db
      .select({ openNcrs: count() })
      .from(ncr)
      .where(isNull(ncr.disposition))

    // Summary
    const totalProduced = rows.reduce((s, r) => s + Number(r.goodQty) + Number(r.rejectQty), 0)
    const totalRejected = rows.reduce((s, r) => s + Number(r.rejectQty), 0)
    const rejectionRate = totalProduced > 0 ? (totalRejected / totalProduced) * 100 : 0

    // By machine
    const machineMap = new Map<string, { machineName: string; goodQty: number; rejectQty: number }>()
    for (const r of rows) {
      const key = r.machineId ?? 'unknown'
      const existing = machineMap.get(key) ?? { machineName: r.machineName ?? 'Unknown', goodQty: 0, rejectQty: 0 }
      existing.goodQty += Number(r.goodQty)
      existing.rejectQty += Number(r.rejectQty)
      machineMap.set(key, existing)
    }
    const byMachine = Array.from(machineMap.values()).map(m => ({
      machineName: m.machineName,
      goodQty: m.goodQty,
      rejectQty: m.rejectQty,
      rejectionRate: (m.goodQty + m.rejectQty) > 0 ? (m.rejectQty / (m.goodQty + m.rejectQty)) * 100 : 0,
    }))

    // By operator
    const operatorMap = new Map<string, { operatorName: string; goodQty: number; rejectQty: number }>()
    for (const r of rows) {
      const key = r.operatorId
      const existing = operatorMap.get(key) ?? { operatorName: r.operatorName ?? 'Unknown', goodQty: 0, rejectQty: 0 }
      existing.goodQty += Number(r.goodQty)
      existing.rejectQty += Number(r.rejectQty)
      operatorMap.set(key, existing)
    }
    const byOperator = Array.from(operatorMap.values()).map(o => ({
      operatorName: o.operatorName,
      goodQty: o.goodQty,
      rejectQty: o.rejectQty,
    }))

    // Trend — group by date (YYYY-MM-DD)
    const trendMap = new Map<string, { goodQty: number; rejectQty: number }>()
    for (const r of rows) {
      const date = r.loggedAt.toISOString().split('T')[0]
      const existing = trendMap.get(date) ?? { goodQty: 0, rejectQty: 0 }
      existing.goodQty += Number(r.goodQty)
      existing.rejectQty += Number(r.rejectQty)
      trendMap.set(date, existing)
    }
    const trend = Array.from(trendMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, d]) => {
        const total = d.goodQty + d.rejectQty
        return {
          date,
          goodQty: d.goodQty,
          rejectQty: d.rejectQty,
          rejectionRate: total > 0 ? (d.rejectQty / total) * 100 : 0,
          topReason: '',
        }
      })

    return {
      summary: { totalProduced, totalRejected, rejectionRate, openNCRs: Number(openNcrs) },
      byMachine,
      byOperator,
      byReason: [],
      trend,
    }
  },

  async getTraceability(params: { search?: string; type?: string }) {
    const { search, type = 'jc' } = params

    if (!search) throw new AppError('search parameter is required', 400)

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

      // Get linked work order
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

      const children = wos.map(wo => ({
        type: 'work_order',
        id: wo.id,
        title: wo.woNo,
        subtitle: `Status: ${wo.status}`,
        details: { Status: wo.status },
        children: [],
      }))

      return {
        trace: {
          type: 'sales_order',
          id: so.id,
          title: so.soNo,
          subtitle: so.customerName ?? '',
          details: { Status: so.status, Customer: so.customerName ?? '' },
          children,
        },
      }
    }

    if (type === 'lot') {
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

      const children = jcs.map(jc => ({
        type: 'job_card',
        id: jc.id,
        title: jc.jcNo,
        subtitle: jc.machineName ?? '',
        details: { Status: jc.status },
        children: [],
      }))

      return {
        trace: {
          type: 'lot',
          id: lot.id,
          title: lot.lotNo,
          subtitle: `Status: ${lot.status}`,
          details: { Status: lot.status },
          children,
        },
      }
    }

    throw new AppError(`Unknown trace type: ${type}`, 400)
  },

  // ── Setting Approval Report (F-QA-11) ──────────────────────────────────────

  async listSettingApprovals(params: { page?: number; pageSize?: number; status?: string; machineId?: string; dateFrom?: string; dateTo?: string }) {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize

    const conditions = []
    if (params.status) conditions.push(eq(settingApprovals.status, params.status as typeof settingApprovals.$inferSelect['status']))
    if (params.machineId) conditions.push(eq(settingApprovals.machineId, params.machineId))
    if (params.dateFrom) conditions.push(gte(settingApprovals.date, new Date(params.dateFrom)))
    if (params.dateTo) {
      const dt = new Date(params.dateTo); dt.setHours(23, 59, 59, 999)
      conditions.push(lte(settingApprovals.date, dt))
    }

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
      .where(conditions.length ? and(...conditions) : undefined)
      .limit(pageSize)
      .offset(offset)
      .orderBy(desc(settingApprovals.createdAt))

    const [{ total }] = await db
      .select({ total: count() })
      .from(settingApprovals)
      .where(conditions.length ? and(...conditions) : undefined)

    return { items: list, total: Number(total), page, pageSize }
  },

  async createSettingApproval(data: {
    jobCardId?: string; itemCode?: string; itemName?: string; partNo?: string
    material?: string; heatNo?: string; lotNo?: string; machineId?: string
    operationId?: string; operatorId?: string; shiftId?: string; date?: string
    remarks?: string
    machineParams?: { seqNo: number; tooling?: string; rpm?: string; feed?: string; coolantRatio?: string; checkPressure?: string; remarks?: string }[]
    productParams?: { seqNo: number; productCharacteristic?: string; productSpecification?: string; toleranceUpperMm?: number; toleranceLowerMm?: number; instrument?: string; observations?: (number | null)[] }[]
  }) {
    const approvalNo = await generateNumber('SA')
    const { machineParams = [], productParams = [], date, ...rest } = data

    const [sa] = await db.insert(settingApprovals).values({
      ...rest,
      approvalNo,
      date: date ? new Date(date) : new Date(),
    }).returning()

    if (machineParams.length) {
      await db.insert(settingMachineParams).values(machineParams.map(p => ({ ...p, settingApprovalId: sa.id })))
    }
    if (productParams.length) {
      await db.insert(settingProductParams).values(productParams.map(p => ({
        ...p,
        settingApprovalId: sa.id,
        toleranceUpperMm: p.toleranceUpperMm != null ? String(p.toleranceUpperMm) : null,
        toleranceLowerMm: p.toleranceLowerMm != null ? String(p.toleranceLowerMm) : null,
      })))
    }

    return sa
  },

  async getSettingApproval(id: string) {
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

    const machineParams = await db.select().from(settingMachineParams).where(eq(settingMachineParams.settingApprovalId, id)).orderBy(settingMachineParams.seqNo)
    const productParams = await db.select().from(settingProductParams).where(eq(settingProductParams.settingApprovalId, id)).orderBy(settingProductParams.seqNo)

    return { ...sa, machineParams, productParams }
  },

  async updateSettingApproval(id: string, data: {
    itemCode?: string; itemName?: string; partNo?: string; material?: string
    heatNo?: string; lotNo?: string; machineId?: string; operationId?: string
    operatorId?: string; shiftId?: string; date?: string; remarks?: string
    machineParams?: { seqNo: number; tooling?: string; rpm?: string; feed?: string; coolantRatio?: string; checkPressure?: string; remarks?: string }[]
    productParams?: { seqNo: number; productCharacteristic?: string; productSpecification?: string; toleranceUpperMm?: number; toleranceLowerMm?: number; instrument?: string; observations?: (number | null)[] }[]
  }) {
    const { machineParams, productParams, date, ...rest } = data

    const [sa] = await db.update(settingApprovals).set({
      ...rest,
      ...(date !== undefined && { date: new Date(date) }),
    }).where(eq(settingApprovals.id, id)).returning()
    if (!sa) throw new AppError('Setting approval not found', 404)

    if (machineParams !== undefined) {
      await db.delete(settingMachineParams).where(eq(settingMachineParams.settingApprovalId, id))
      if (machineParams.length) {
        await db.insert(settingMachineParams).values(machineParams.map(p => ({ ...p, settingApprovalId: id })))
      }
    }

    if (productParams !== undefined) {
      await db.delete(settingProductParams).where(eq(settingProductParams.settingApprovalId, id))
      if (productParams.length) {
        await db.insert(settingProductParams).values(productParams.map(p => ({
          ...p,
          settingApprovalId: id,
          toleranceUpperMm: p.toleranceUpperMm != null ? String(p.toleranceUpperMm) : null,
          toleranceLowerMm: p.toleranceLowerMm != null ? String(p.toleranceLowerMm) : null,
        })))
      }
    }

    return sa
  },

  async inspectorApprove(id: string, userId: string, inspectorId?: string) {
    const [sa] = await db.update(settingApprovals)
      .set({ status: 'INSPECTOR_APPROVED', inspectorId: inspectorId ?? userId, inspectorApprovedAt: new Date() })
      .where(eq(settingApprovals.id, id))
      .returning()
    if (!sa) throw new AppError('Setting approval not found', 404)
    return sa
  },

  async qualityApprove(id: string, userId: string, qualityId?: string) {
    const [sa] = await db.update(settingApprovals)
      .set({ status: 'QUALITY_APPROVED', qualityId: qualityId ?? userId, qualityApprovedAt: new Date() })
      .where(eq(settingApprovals.id, id))
      .returning()
    if (!sa) throw new AppError('Setting approval not found', 404)
    return sa
  },

  async rejectSettingApproval(id: string, userId: string, rejectionReason: string) {
    const [sa] = await db.update(settingApprovals)
      .set({ status: 'REJECTED', rejectedBy: userId, rejectedAt: new Date(), rejectionReason })
      .where(eq(settingApprovals.id, id))
      .returning()
    if (!sa) throw new AppError('Setting approval not found', 404)
    return sa
  },
}
