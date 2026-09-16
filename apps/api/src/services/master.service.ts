import { eq, ilike, and, count, desc, asc, sql, sum, isNotNull } from 'drizzle-orm'
import { db } from '../config/database'
import {
  customers, vendors, employees, machines, items, operations,
  itemRoutings, routingOperations, materials, itemBom, tools, gauges,
  shifts, rejectReasons, employeeCertifications, machinePmSchedules,
  operationTools, operationGauges, salesOrders, customerComplaints, invoices,
  quotations, dispatchNotes, workOrders, purchaseOrders, goodsReceipts,
  jobCards, materialLots,
} from '../db/schema'
import { AppError } from '../middleware/errorHandler'

interface ListParams {
  page?: number
  pageSize?: number
  search?: string
  isActive?: boolean
}

const getPagination = (params: ListParams) => ({
  page: params.page ?? 1,
  pageSize: params.pageSize ?? 20,
  offset: ((params.page ?? 1) - 1) * (params.pageSize ?? 20),
})

export const masterService = {
  // CUSTOMERS
  async listCustomers(params: ListParams) {
    const { page, pageSize, offset } = getPagination(params)
    const conditions = []
    if (params.search) conditions.push(ilike(customers.name, `%${params.search}%`))
    if (params.isActive !== undefined) conditions.push(eq(customers.isActive, params.isActive))

    const query = db.select().from(customers)
    if (conditions.length) query.where(and(...conditions))
    const items = await query.limit(pageSize).offset(offset).orderBy(asc(customers.name))

    const [{ total }] = await db
      .select({ total: count() })
      .from(customers)
      .where(conditions.length ? and(...conditions) : undefined)

    return { items, total: Number(total), page, pageSize }
  },

  async getCustomer(id: string) {
    const [customer] = await db.select().from(customers).where(eq(customers.id, id)).limit(1)
    if (!customer) throw new AppError('Customer not found', 404)
    return customer
  },

  async createCustomer(data: typeof customers.$inferInsert) {
    const [customer] = await db.insert(customers).values(data).returning()
    return customer
  },

  async updateCustomer(id: string, data: Partial<typeof customers.$inferInsert>) {
    const [customer] = await db
      .update(customers)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(customers.id, id))
      .returning()
    if (!customer) throw new AppError('Customer not found', 404)
    return customer
  },

  async deleteCustomer(id: string) {
    await db.update(customers).set({ isActive: false, updatedAt: new Date() }).where(eq(customers.id, id))
  },

  async getCustomerOrders(customerId: string) {
    return db
      .select()
      .from(salesOrders)
      .where(eq(salesOrders.customerId, customerId))
      .orderBy(desc(salesOrders.soDate))
  },

  async getCustomerComplaints(customerId: string) {
    return db
      .select()
      .from(customerComplaints)
      .where(eq(customerComplaints.customerId, customerId))
      .orderBy(desc(customerComplaints.complaintDate))
  },

  async getCustomerInvoices(customerId: string) {
    return db
      .select()
      .from(invoices)
      .where(eq(invoices.customerId, customerId))
      .orderBy(desc(invoices.invoiceDate))
  },

  async getCustomerItems(customerId: string) {
    return db
      .select()
      .from(items)
      .where(eq(items.customerId, customerId))
      .orderBy(asc(items.code))
  },

  async getCustomerQuotations(customerId: string) {
    return db
      .select()
      .from(quotations)
      .where(eq(quotations.customerId, customerId))
      .orderBy(desc(quotations.createdAt))
  },

  async getCustomerDispatchNotes(customerId: string) {
    return db
      .select()
      .from(dispatchNotes)
      .where(eq(dispatchNotes.customerId, customerId))
      .orderBy(desc(dispatchNotes.createdAt))
  },

  async getCustomerActiveProduction(customerId: string) {
    return db
      .select({
        id: workOrders.id,
        woNo: workOrders.woNo,
        soNo: salesOrders.soNo,
        itemName: items.name,
        itemCode: items.code,
        drawingNo: items.drawingNo,
        qty: workOrders.qty,
        qtyCompleted: workOrders.qtyCompleted,
        qtyRejected: workOrders.qtyRejected,
        status: workOrders.status,
        dueDate: workOrders.dueDate,
        priority: workOrders.priority,
      })
      .from(workOrders)
      .leftJoin(salesOrders, eq(workOrders.soId, salesOrders.id))
      .leftJoin(items, eq(workOrders.itemId, items.id))
      .where(
        and(
          eq(salesOrders.customerId, customerId),
          sql`${workOrders.status} IN ('PLANNED', 'RELEASED', 'IN_PROGRESS')`
        )
      )
      .orderBy(asc(workOrders.dueDate))
  },

  // VENDORS
  async listVendors(params: ListParams) {
    const { page, pageSize, offset } = getPagination(params)
    const conditions = []
    if (params.search) conditions.push(ilike(vendors.name, `%${params.search}%`))
    if (params.isActive !== undefined) conditions.push(eq(vendors.isActive, params.isActive))

    const items = await db
      .select()
      .from(vendors)
      .where(conditions.length ? and(...conditions) : undefined)
      .limit(pageSize)
      .offset(offset)
      .orderBy(asc(vendors.name))

    const [{ total }] = await db
      .select({ total: count() })
      .from(vendors)
      .where(conditions.length ? and(...conditions) : undefined)

    return { items, total: Number(total), page, pageSize }
  },

  async getVendor(id: string) {
    const [vendor] = await db.select().from(vendors).where(eq(vendors.id, id)).limit(1)
    if (!vendor) throw new AppError('Vendor not found', 404)
    return vendor
  },

  async createVendor(data: typeof vendors.$inferInsert) {
    const [vendor] = await db.insert(vendors).values(data).returning()
    return vendor
  },

  async updateVendor(id: string, data: Partial<typeof vendors.$inferInsert>) {
    const [vendor] = await db.update(vendors).set(data).where(eq(vendors.id, id)).returning()
    if (!vendor) throw new AppError('Vendor not found', 404)
    return vendor
  },

  async deleteVendor(id: string) {
    await db.update(vendors).set({ isActive: false }).where(eq(vendors.id, id))
  },

  async getVendorPurchaseOrders(vendorId: string) {
    return db
      .select()
      .from(purchaseOrders)
      .where(eq(purchaseOrders.vendorId, vendorId))
      .orderBy(desc(purchaseOrders.poDate))
  },

  async getVendorGRNs(vendorId: string) {
    return db
      .select()
      .from(goodsReceipts)
      .where(eq(goodsReceipts.vendorId, vendorId))
      .orderBy(desc(goodsReceipts.receivedDate))
  },

  // EMPLOYEES
  async listEmployees(params: ListParams) {
    const { page, pageSize, offset } = getPagination(params)
    const conditions = []
    if (params.search) conditions.push(ilike(employees.name, `%${params.search}%`))
    if (params.isActive !== undefined) conditions.push(eq(employees.isActive, params.isActive))

    const rows = await db
      .select({
        id: employees.id, code: employees.code, name: employees.name,
        department: employees.department, designation: employees.designation,
        shiftId: employees.shiftId, phone: employees.phone, email: employees.email,
        dateOfJoining: employees.dateOfJoining, isActive: employees.isActive, createdAt: employees.createdAt,
        shiftName: shifts.name,
      })
      .from(employees)
      .leftJoin(shifts, eq(employees.shiftId, shifts.id))
      .where(conditions.length ? and(...conditions) : undefined)
      .limit(pageSize)
      .offset(offset)
      .orderBy(asc(employees.name))

    const empList = rows.map(r => ({ ...r, shift: r.shiftName ? { name: r.shiftName } : null }))

    const [{ total }] = await db
      .select({ total: count() })
      .from(employees)
      .where(conditions.length ? and(...conditions) : undefined)

    return { items: empList, total: Number(total), page, pageSize }
  },

  async getEmployee(id: string) {
    const [emp] = await db
      .select({
        id: employees.id, code: employees.code, name: employees.name,
        department: employees.department, designation: employees.designation,
        shiftId: employees.shiftId, phone: employees.phone, email: employees.email,
        dateOfJoining: employees.dateOfJoining, isActive: employees.isActive, createdAt: employees.createdAt,
        aadharNo: employees.aadharNo,
        shiftName: shifts.name, shiftStart: shifts.startTime, shiftEnd: shifts.endTime,
      })
      .from(employees)
      .leftJoin(shifts, eq(employees.shiftId, shifts.id))
      .where(eq(employees.id, id))
      .limit(1)
    if (!emp) throw new AppError('Employee not found', 404)
    return { ...emp, shift: emp.shiftName ? { name: emp.shiftName, startTime: emp.shiftStart, endTime: emp.shiftEnd } : null }
  },

  async createEmployee(data: typeof employees.$inferInsert) {
    const [emp] = await db.insert(employees).values(data).returning()
    return emp
  },

  async updateEmployee(id: string, data: Partial<typeof employees.$inferInsert>) {
    const [emp] = await db.update(employees).set(data).where(eq(employees.id, id)).returning()
    if (!emp) throw new AppError('Employee not found', 404)
    return emp
  },

  async deleteEmployee(id: string) {
    await db.update(employees).set({ isActive: false }).where(eq(employees.id, id))
  },

  async getEmployeeCertifications(employeeId: string) {
    return db
      .select()
      .from(employeeCertifications)
      .where(eq(employeeCertifications.employeeId, employeeId))
  },

  async createEmployeeCertification(data: typeof employeeCertifications.$inferInsert) {
    // Validate machine exists if provided
    if (data.machineId) {
      const [m] = await db.select({ id: machines.id }).from(machines).where(eq(machines.id, data.machineId)).limit(1)
      if (!m) throw new AppError('Machine not found', 404)
    }
    // Validate operation exists if provided
    if (data.operationId) {
      const [op] = await db.select({ id: operations.id }).from(operations).where(eq(operations.id, data.operationId)).limit(1)
      if (!op) throw new AppError('Operation not found', 404)
    }
    const [cert] = await db.insert(employeeCertifications).values(data).returning()
    return cert
  },

  async deleteEmployeeCertification(certId: string) {
    const [cert] = await db.delete(employeeCertifications).where(eq(employeeCertifications.id, certId)).returning()
    if (!cert) throw new AppError('Certification not found', 404)
    return cert
  },

  async getEmployeeProductivity(employeeId: string) {
    // Job card summary for this operator
    const jcs = await db
      .select({
        id: jobCards.id,
        jcNo: jobCards.jcNo,
        status: jobCards.status,
        plannedQty: jobCards.plannedQty,
        goodQty: jobCards.goodQty,
        rejectQty: jobCards.rejectQty,
        startedAt: jobCards.startedAt,
        completedAt: jobCards.completedAt,
        machineId: jobCards.machineId,
        machineName: machines.name,
        machineCode: machines.code,
        operationName: operations.name,
      })
      .from(jobCards)
      .leftJoin(machines, eq(jobCards.machineId, machines.id))
      .leftJoin(operations, eq(jobCards.operationId, operations.id))
      .where(eq(jobCards.operatorId, employeeId))
      .orderBy(desc(jobCards.createdAt))
      .limit(100)

    const totalGood = jcs.reduce((s, j) => s + Number(j.goodQty ?? 0), 0)
    const totalReject = jcs.reduce((s, j) => s + Number(j.rejectQty ?? 0), 0)
    const completed = jcs.filter(j => j.status === 'COMPLETED').length
    const qualityRate = (totalGood + totalReject) > 0 ? Math.round((totalGood / (totalGood + totalReject)) * 100) : 0

    return { jobCards: jcs, summary: { total: jcs.length, completed, totalGood, totalReject, qualityRate } }
  },

  // MACHINES
  async listMachines(params: ListParams) {
    const { page, pageSize, offset } = getPagination(params)
    const conditions = []
    if (params.search) conditions.push(ilike(machines.name, `%${params.search}%`))
    if (params.isActive !== undefined) conditions.push(eq(machines.isActive, params.isActive))

    const items = await db
      .select()
      .from(machines)
      .where(conditions.length ? and(...conditions) : undefined)
      .limit(pageSize)
      .offset(offset)
      .orderBy(asc(machines.name))

    const [{ total }] = await db
      .select({ total: count() })
      .from(machines)
      .where(conditions.length ? and(...conditions) : undefined)

    return { items, total: Number(total), page, pageSize }
  },

  async getMachine(id: string) {
    const [machine] = await db.select().from(machines).where(eq(machines.id, id)).limit(1)
    if (!machine) throw new AppError('Machine not found', 404)
    return machine
  },

  async createMachine(data: typeof machines.$inferInsert) {
    const [machine] = await db.insert(machines).values(data).returning()
    return machine
  },

  async updateMachine(id: string, data: Partial<typeof machines.$inferInsert>) {
    const [machine] = await db.update(machines).set(data).where(eq(machines.id, id)).returning()
    if (!machine) throw new AppError('Machine not found', 404)
    return machine
  },

  async deleteMachine(id: string) {
    await db.update(machines).set({ isActive: false }).where(eq(machines.id, id))
  },

  async getMachinePmSchedules(machineId: string) {
    return db.select().from(machinePmSchedules).where(eq(machinePmSchedules.machineId, machineId))
  },

  async getMachineHistory(machineId: string) {
    return db
      .select({
        id: jobCards.id,
        jcNo: jobCards.jcNo,
        status: jobCards.status,
        plannedQty: jobCards.plannedQty,
        goodQty: jobCards.goodQty,
        rejectQty: jobCards.rejectQty,
        startedAt: jobCards.startedAt,
        completedAt: jobCards.completedAt,
        operationName: operations.name,
        operatorName: employees.name,
      })
      .from(jobCards)
      .leftJoin(operations, eq(jobCards.operationId, operations.id))
      .leftJoin(employees, eq(jobCards.operatorId, employees.id))
      .where(eq(jobCards.machineId, machineId))
      .orderBy(desc(jobCards.createdAt))
      .limit(100)
  },

  async getMachineOEE(machineId: string) {
    const jcs = await db
      .select({
        goodQty: jobCards.goodQty,
        rejectQty: jobCards.rejectQty,
        plannedQty: jobCards.plannedQty,
        startedAt: jobCards.startedAt,
        completedAt: jobCards.completedAt,
      })
      .from(jobCards)
      .where(and(eq(jobCards.machineId, machineId), isNotNull(jobCards.completedAt)))
      .orderBy(desc(jobCards.startedAt))
      .limit(200)

    const totalGood = jcs.reduce((s, j) => s + Number(j.goodQty ?? 0), 0)
    const totalReject = jcs.reduce((s, j) => s + Number(j.rejectQty ?? 0), 0)
    const totalPlanned = jcs.reduce((s, j) => s + Number(j.plannedQty ?? 0), 0)
    const totalPieces = totalGood + totalReject

    const quality = totalPieces > 0 ? (totalGood / totalPieces) : 0
    const performance = totalPlanned > 0 ? Math.min(totalPieces / totalPlanned, 1) : 0

    // Availability: compute from timestamps (actual run time / potential run time)
    let totalRunMs = 0
    for (const j of jcs) {
      if (j.startedAt && j.completedAt) {
        totalRunMs += new Date(j.completedAt).getTime() - new Date(j.startedAt).getTime()
      }
    }
    // Assume 8h shift = 480 min capacity per job card
    const totalCapacityMs = jcs.length * 480 * 60 * 1000
    const availability = totalCapacityMs > 0 ? Math.min(totalRunMs / totalCapacityMs, 1) : 0

    const oee = availability * performance * quality

    return {
      oee: Math.round(oee * 100),
      availability: Math.round(availability * 100),
      performance: Math.round(performance * 100),
      quality: Math.round(quality * 100),
      totalJobs: jcs.length,
      totalGood,
      totalReject,
      totalPlanned,
    }
  },

  async createPmSchedule(data: typeof machinePmSchedules.$inferInsert) {
    const [schedule] = await db.insert(machinePmSchedules).values(data).returning()
    return schedule
  },

  // ITEMS
  async listItems(params: ListParams) {
    const { page, pageSize, offset } = getPagination(params)
    const conditions = []
    if (params.search) conditions.push(ilike(items.name, `%${params.search}%`))
    if (params.isActive !== undefined) conditions.push(eq(items.isActive, params.isActive))

    const itemList = await db
      .select()
      .from(items)
      .where(conditions.length ? and(...conditions) : undefined)
      .limit(pageSize)
      .offset(offset)
      .orderBy(asc(items.code))

    const [{ total }] = await db
      .select({ total: count() })
      .from(items)
      .where(conditions.length ? and(...conditions) : undefined)

    return { items: itemList, total: Number(total), page, pageSize }
  },

  async getItem(id: string) {
    const [item] = await db.select().from(items).where(eq(items.id, id)).limit(1)
    if (!item) throw new AppError('Item not found', 404)
    return item
  },

  async createItem(data: typeof items.$inferInsert) {
    const [item] = await db.insert(items).values(data).returning()
    return item
  },

  async updateItem(id: string, data: Partial<typeof items.$inferInsert>) {
    const [item] = await db.update(items).set(data).where(eq(items.id, id)).returning()
    if (!item) throw new AppError('Item not found', 404)
    return item
  },

  async deleteItem(id: string) {
    await db.update(items).set({ isActive: false }).where(eq(items.id, id))
  },

  async getItemRouting(itemId: string) {
    const routing = await db
      .select()
      .from(itemRoutings)
      .where(and(eq(itemRoutings.itemId, itemId), eq(itemRoutings.isActive, true)))
      .limit(1)

    if (!routing.length) return null

    const ops = await db
      .select()
      .from(routingOperations)
      .where(eq(routingOperations.routingId, routing[0].id))
      .orderBy(asc(routingOperations.sequence))

    return { ...routing[0], operations: ops }
  },

  async createItemRouting(itemId: string, data: { revision?: number; operations: Array<typeof routingOperations.$inferInsert> }, createdBy?: string) {
    // Deactivate old routings
    await db.update(itemRoutings).set({ isActive: false }).where(eq(itemRoutings.itemId, itemId))

    const [routing] = await db
      .insert(itemRoutings)
      .values({ itemId, revision: data.revision ?? 1, createdBy: createdBy ?? null })
      .returning()

    const ops = await db
      .insert(routingOperations)
      .values(data.operations.map(op => ({ ...op, routingId: routing.id })))
      .returning()

    return { ...routing, operations: ops }
  },

  // ROUTINGS (global list / management)
  async listRoutings(params: ListParams) {
    const { page, pageSize, offset } = getPagination(params)
    const rows = await db
      .select({
        id: itemRoutings.id,
        itemId: itemRoutings.itemId,
        revision: itemRoutings.revision,
        isActive: itemRoutings.isActive,
        approvedBy: itemRoutings.approvedBy,
        approvedAt: itemRoutings.approvedAt,
        createdAt: itemRoutings.createdAt,
        itemName: items.name,
        itemCode: items.code,
        itemDrawingNo: items.drawingNo,
      })
      .from(itemRoutings)
      .leftJoin(items, eq(itemRoutings.itemId, items.id))
      .limit(pageSize)
      .offset(offset)
      .orderBy(desc(itemRoutings.createdAt))

    const enriched = await Promise.all(rows.map(async r => {
      const ops = await db.select({ id: routingOperations.id }).from(routingOperations).where(eq(routingOperations.routingId, r.id))
      return {
        ...r,
        item: r.itemName ? { name: r.itemName, code: r.itemCode, drawingNo: r.itemDrawingNo } : null,
        operationCount: ops.length,
        status: !r.isActive ? 'OBSOLETE' : r.approvedAt ? 'APPROVED' : 'DRAFT',
      }
    }))

    const [{ total }] = await db.select({ total: count() }).from(itemRoutings)
    return { items: enriched, total: Number(total), page, pageSize }
  },

  async getRouting(id: string) {
    const [routing] = await db
      .select({
        id: itemRoutings.id,
        itemId: itemRoutings.itemId,
        revision: itemRoutings.revision,
        isActive: itemRoutings.isActive,
        approvedBy: itemRoutings.approvedBy,
        approvedAt: itemRoutings.approvedAt,
        createdAt: itemRoutings.createdAt,
        itemName: items.name,
        itemCode: items.code,
        itemDrawingNo: items.drawingNo,
      })
      .from(itemRoutings)
      .leftJoin(items, eq(itemRoutings.itemId, items.id))
      .where(eq(itemRoutings.id, id))
      .limit(1)

    if (!routing) throw new AppError('Routing not found', 404)

    const ops = await db
      .select({
        id: routingOperations.id,
        routingId: routingOperations.routingId,
        sequence: routingOperations.sequence,
        operationId: routingOperations.operationId,
        machineType: routingOperations.machineType,
        setupTimeMin: routingOperations.setupTimeMin,
        cycleTimeMin: routingOperations.cycleTimeMin,
        isExternal: routingOperations.isExternal,
        vendorId: routingOperations.vendorId,
        notes: routingOperations.notes,
        cuttingSpeedMmin: routingOperations.cuttingSpeedMmin,
        feedMmRev: routingOperations.feedMmRev,
        depthOfCutMm: routingOperations.depthOfCutMm,
        spindleRpm: routingOperations.spindleRpm,
        coolantType: routingOperations.coolantType,
        fixtureCode: routingOperations.fixtureCode,
        surfaceFinishRa: routingOperations.surfaceFinishRa,
        workInstructions: routingOperations.workInstructions,
        qualityCheckType: routingOperations.qualityCheckType,
        inspectionFrequency: routingOperations.inspectionFrequency,
        ncProgramRef: routingOperations.ncProgramRef,
        operationName: operations.name,
        operationCode: operations.code,
        operationType: operations.operationType,
      })
      .from(routingOperations)
      .leftJoin(operations, eq(routingOperations.operationId, operations.id))
      .where(eq(routingOperations.routingId, id))
      .orderBy(asc(routingOperations.sequence))

    const enrichedOps = await Promise.all(ops.map(async op => {
      const toolRows = await db
        .select({
          id: operationTools.id,
          routingOperationId: operationTools.routingOperationId,
          toolId: operationTools.toolId,
          quantity: operationTools.quantity,
          expectedLifePieces: operationTools.expectedLifePieces,
          toolPosition: operationTools.toolPosition,
          insertGrade: operationTools.insertGrade,
          cuttingSpeedMmin: operationTools.cuttingSpeedMmin,
          feedMmRev: operationTools.feedMmRev,
          toolCode: tools.code,
          toolName: tools.name,
          toolType: tools.toolType,
          toolSpec: tools.specification,
        })
        .from(operationTools)
        .leftJoin(tools, eq(operationTools.toolId, tools.id))
        .where(eq(operationTools.routingOperationId, op.id))

      const gaugeRows = await db
        .select({
          id: operationGauges.id,
          routingOperationId: operationGauges.routingOperationId,
          gaugeId: operationGauges.gaugeId,
          parameter: operationGauges.parameter,
          nominalMm: operationGauges.nominalMm,
          tolerancePlusMm: operationGauges.tolerancePlusMm,
          toleranceMinusMm: operationGauges.toleranceMinusMm,
          unit: operationGauges.unit,
          checkFrequency: operationGauges.checkFrequency,
          notes: operationGauges.notes,
          gaugeName: gauges.name,
          gaugeCode: gauges.code,
        })
        .from(operationGauges)
        .leftJoin(gauges, eq(operationGauges.gaugeId, gauges.id))
        .where(eq(operationGauges.routingOperationId, op.id))

      return {
        ...op,
        operation: op.operationName ? { name: op.operationName, code: op.operationCode, operationType: op.operationType } : null,
        tools: toolRows.map(t => ({ ...t, tool: t.toolName ? { code: t.toolCode, name: t.toolName, type: t.toolType, spec: t.toolSpec } : null })),
        gauges: gaugeRows.map(g => ({ ...g, gauge: g.gaugeName ? { code: g.gaugeCode, name: g.gaugeName } : null })),
      }
    }))

    return {
      ...routing,
      item: routing.itemName ? { name: routing.itemName, code: routing.itemCode, drawingNo: routing.itemDrawingNo } : null,
      status: !routing.isActive ? 'OBSOLETE' : routing.approvedAt ? 'APPROVED' : 'DRAFT',
      operations: enrichedOps,
    }
  },

  async updateRoutingOperations(routingId: string, ops: any[]) {
    const [routing] = await db.select().from(itemRoutings).where(eq(itemRoutings.id, routingId)).limit(1)
    if (!routing) throw new AppError('Routing not found', 404)

    for (const op of ops) {
      if (op.operationId) {
        const [o] = await db.select({ id: operations.id }).from(operations).where(eq(operations.id, op.operationId)).limit(1)
        if (!o) throw new AppError(`Operation ${op.operationId} not found`, 404)
      }
    }

    // Delete all existing ops (cascade deletes operationTools and operationGauges via FK)
    await db.delete(routingOperations).where(eq(routingOperations.routingId, routingId))

    if (ops.length > 0) {
      const insertedOps = await db.insert(routingOperations).values(ops.map((op, i) => ({
        routingId,
        sequence: op.sequence ?? (i + 1) * 10,
        operationId: op.operationId,
        machineType: op.machineType,
        setupTimeMin: op.setupTimeMin,
        cycleTimeMin: op.cycleTimeMin,
        isExternal: op.isExternal ?? false,
        vendorId: op.vendorId,
        notes: op.notes,
        cuttingSpeedMmin: op.cuttingSpeedMmin,
        feedMmRev: op.feedMmRev,
        depthOfCutMm: op.depthOfCutMm,
        spindleRpm: op.spindleRpm,
        coolantType: op.coolantType,
        fixtureCode: op.fixtureCode,
        surfaceFinishRa: op.surfaceFinishRa,
        workInstructions: op.workInstructions,
        qualityCheckType: op.qualityCheckType,
        inspectionFrequency: op.inspectionFrequency,
        ncProgramRef: op.ncProgramRef,
      }))).returning()

      // Insert tools for each operation
      for (let i = 0; i < ops.length; i++) {
        const op = ops[i]
        const insertedOp = insertedOps[i]
        if (op.tools?.length > 0) {
          await db.insert(operationTools).values(op.tools.map((t: any) => ({
            routingOperationId: insertedOp.id,
            toolId: t.toolId,
            quantity: t.quantity ?? 1,
            expectedLifePieces: t.expectedLifePieces,
            toolPosition: t.toolPosition,
            insertGrade: t.insertGrade,
            cuttingSpeedMmin: t.cuttingSpeedMmin,
            feedMmRev: t.feedMmRev,
          })))
        }
        if (op.gauges?.length > 0) {
          await db.insert(operationGauges).values(op.gauges.map((g: any) => ({
            routingOperationId: insertedOp.id,
            gaugeId: g.gaugeId,
            parameter: g.parameter,
            nominalMm: g.nominalMm,
            tolerancePlusMm: g.tolerancePlusMm,
            toleranceMinusMm: g.toleranceMinusMm,
            unit: g.unit ?? 'mm',
            checkFrequency: g.checkFrequency,
            notes: g.notes,
          })))
        }
      }
    }

    return masterService.getRouting(routingId)
  },

  async approveRouting(routingId: string, approvedBy: string) {
    const [routing] = await db
      .update(itemRoutings)
      .set({ approvedBy, approvedAt: new Date() })
      .where(eq(itemRoutings.id, routingId))
      .returning()
    if (!routing) throw new AppError('Routing not found', 404)
    return routing
  },

  async getItemProductionAnalytics(itemId: string) {
    const woList = await db
      .select({
        id: workOrders.id,
        woNo: workOrders.woNo,
        qty: workOrders.qty,
        qtyCompleted: workOrders.qtyCompleted,
        qtyRejected: workOrders.qtyRejected,
        status: workOrders.status,
        priority: workOrders.priority,
        startDate: workOrders.startDate,
        dueDate: workOrders.dueDate,
        createdAt: workOrders.createdAt,
      })
      .from(workOrders)
      .where(eq(workOrders.itemId, itemId))
      .orderBy(desc(workOrders.createdAt))
      .limit(100)

    const totalQty = woList.reduce((s, w) => s + Number(w.qty ?? 0), 0)
    const totalCompleted = woList.reduce((s, w) => s + Number(w.qtyCompleted ?? 0), 0)
    const totalRejected = woList.reduce((s, w) => s + Number(w.qtyRejected ?? 0), 0)
    const yieldRate = (totalCompleted + totalRejected) > 0
      ? Math.round((totalCompleted / (totalCompleted + totalRejected)) * 100) : 0

    return { workOrders: woList, summary: { total: woList.length, totalQty, totalCompleted, totalRejected, yieldRate } }
  },

  // OPERATIONS
  async listOperations(params: ListParams) {
    const { page, pageSize, offset } = getPagination(params)
    const opList = await db
      .select()
      .from(operations)
      .limit(pageSize)
      .offset(offset)
      .orderBy(asc(operations.code))
    const [{ total }] = await db.select({ total: count() }).from(operations)
    return { items: opList, total: Number(total), page, pageSize }
  },

  async createOperation(data: typeof operations.$inferInsert) {
    const [op] = await db.insert(operations).values(data).returning()
    return op
  },

  async updateOperation(id: string, data: Partial<typeof operations.$inferInsert>) {
    const [op] = await db.update(operations).set(data).where(eq(operations.id, id)).returning()
    if (!op) throw new AppError('Operation not found', 404)
    return op
  },

  async deleteOperation(id: string) {
    await db.update(operations).set({ isActive: false }).where(eq(operations.id, id))
  },

  // MATERIALS
  async listMaterials(params: ListParams) {
    const { page, pageSize, offset } = getPagination(params)
    const conditions = []
    if (params.search) {
      conditions.push(
        sql`(${ilike(materials.name, `%${params.search}%`)} or ${ilike(materials.code, `%${params.search}%`)})`
      )
    }
    if (params.isActive !== undefined) conditions.push(eq(materials.isActive, params.isActive))

    const matList = await db
      .select({
        id: materials.id,
        code: materials.code,
        name: materials.name,
        materialType: materials.materialType,
        unit: materials.unit,
        minStockQty: materials.minStockQty,
        reorderQty: materials.reorderQty,
        unitCost: materials.unitCost,
        isActive: materials.isActive,
        currentStock: sql<string>`coalesce(sum(case when ${materialLots.status} = 'AVAILABLE' then ${materialLots.qtyAvailable}::numeric else 0 end), 0)::text`,
        lotCount: sql<number>`count(case when ${materialLots.status} = 'AVAILABLE' then 1 end)::int`,
      })
      .from(materials)
      .leftJoin(materialLots, eq(materialLots.materialId, materials.id))
      .where(conditions.length ? and(...conditions) : undefined)
      .groupBy(materials.id)
      .limit(pageSize)
      .offset(offset)
      .orderBy(asc(materials.code))

    const [{ total }] = await db
      .select({ total: count() })
      .from(materials)
      .where(conditions.length ? and(...conditions) : undefined)

    return { items: matList, total: Number(total), page, pageSize }
  },

  async createMaterial(data: typeof materials.$inferInsert) {
    const [mat] = await db.insert(materials).values(data).returning()
    return mat
  },

  async updateMaterial(id: string, data: Partial<typeof materials.$inferInsert>) {
    const [mat] = await db.update(materials).set(data).where(eq(materials.id, id)).returning()
    if (!mat) throw new AppError('Material not found', 404)
    return mat
  },

  async deleteMaterial(id: string) {
    await db.update(materials).set({ isActive: false }).where(eq(materials.id, id))
  },

  // ITEM BOM
  async getItemBom(itemId: string) {
    return db.select().from(itemBom).where(eq(itemBom.itemId, itemId))
  },

  async upsertItemBom(itemId: string, bomItems: Array<Omit<typeof itemBom.$inferInsert, 'itemId'>>) {
    await db.delete(itemBom).where(eq(itemBom.itemId, itemId))
    if (bomItems.length > 0) {
      return db.insert(itemBom).values(bomItems.map(b => ({ ...b, itemId }))).returning()
    }
    return []
  },

  // TOOLS
  async listTools(params: ListParams) {
    const { page, pageSize, offset } = getPagination(params)
    const toolList = await db
      .select()
      .from(tools)
      .where(params.isActive !== undefined ? eq(tools.isActive, params.isActive) : undefined)
      .limit(pageSize)
      .offset(offset)
      .orderBy(asc(tools.code))
    const [{ total }] = await db.select({ total: count() }).from(tools)
    return { items: toolList, total: Number(total), page, pageSize }
  },

  async createTool(data: typeof tools.$inferInsert) {
    const [tool] = await db.insert(tools).values(data).returning()
    return tool
  },

  async updateTool(id: string, data: Partial<typeof tools.$inferInsert>) {
    const [tool] = await db.update(tools).set(data).where(eq(tools.id, id)).returning()
    if (!tool) throw new AppError('Tool not found', 404)
    return tool
  },

  async deleteTool(id: string) {
    await db.update(tools).set({ isActive: false }).where(eq(tools.id, id))
  },

  // GAUGES
  async listGauges(params: ListParams) {
    const { page, pageSize, offset } = getPagination(params)
    const gaugeList = await db
      .select()
      .from(gauges)
      .where(params.isActive !== undefined ? eq(gauges.isActive, params.isActive) : undefined)
      .limit(pageSize)
      .offset(offset)
      .orderBy(asc(gauges.code))
    const [{ total }] = await db.select({ total: count() }).from(gauges)
    return { items: gaugeList, total: Number(total), page, pageSize }
  },

  async createGauge(data: typeof gauges.$inferInsert) {
    const [gauge] = await db.insert(gauges).values(data).returning()
    return gauge
  },

  async updateGauge(id: string, data: Partial<typeof gauges.$inferInsert>) {
    const [gauge] = await db.update(gauges).set(data).where(eq(gauges.id, id)).returning()
    if (!gauge) throw new AppError('Gauge not found', 404)
    return gauge
  },

  async deleteGauge(id: string) {
    await db.update(gauges).set({ isActive: false }).where(eq(gauges.id, id))
  },

  // SHIFTS
  async listShifts() {
    return db.select().from(shifts).where(eq(shifts.isActive, true))
  },

  async createShift(data: typeof shifts.$inferInsert) {
    const [shift] = await db.insert(shifts).values(data).returning()
    return shift
  },

  async updateShift(id: string, data: Partial<typeof shifts.$inferInsert>) {
    const [shift] = await db.update(shifts).set(data).where(eq(shifts.id, id)).returning()
    return shift
  },

  // REJECT REASONS
  async listRejectReasons() {
    return db.select().from(rejectReasons).where(eq(rejectReasons.isActive, true))
  },

  async createRejectReason(data: typeof rejectReasons.$inferInsert) {
    const [reason] = await db.insert(rejectReasons).values(data).returning()
    return reason
  },
}
