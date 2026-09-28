// master module types: request/row types plus the column projections used by every select.
// Projections are runtime objects (Drizzle column refs), so this is a .ts file, not a .d.ts.
import type { z } from 'zod'
import {
  customers, vendors, employees, machines, items, operations,
  itemRoutings, materials, itemBom, tools, gauges,
  shifts, rejectReasons, employeeCertifications, machinePmSchedules,
  costHeads, costBasisEnum,
} from '@/db/schema'
import type { routingOperationLine } from './master.validation'

// ── Request / shared types ───────────────────────────────────────────────────
/** Shape of a validated list query (see listQuery / listQueryWith in utils/validation). */
export interface ListParams {
  page?: number
  pageSize?: number
  search?: string
  isActive?: boolean
  itemId?: string
}

export type Page<T = unknown> = { items: T[]; total: number; page: number; pageSize: number }

export type CustomerInsert = typeof customers.$inferInsert
export type VendorInsert = typeof vendors.$inferInsert
export type EmployeeInsert = typeof employees.$inferInsert
export type CertificationInsert = typeof employeeCertifications.$inferInsert
export type MachineInsert = typeof machines.$inferInsert
export type PmScheduleInsert = typeof machinePmSchedules.$inferInsert
export type ItemInsert = typeof items.$inferInsert
export type OperationInsert = typeof operations.$inferInsert
export type CostHeadInsert = typeof costHeads.$inferInsert
export type MaterialInsert = typeof materials.$inferInsert
export type ToolInsert = typeof tools.$inferInsert
export type GaugeInsert = typeof gauges.$inferInsert
export type ShiftInsert = typeof shifts.$inferInsert
export type RejectReasonInsert = typeof rejectReasons.$inferInsert

export type MachineCostInput = { costHeadId: string; amount: string; notes?: string | null }
export type MachineWithCosts = MachineInsert & { costs?: MachineCostInput[] }
export type BomInput = Omit<typeof itemBom.$inferInsert, 'itemId'>
/** Item create/update body from the item page: fields plus BOM lines and linked library drawings. */
export type ItemWithLinks = ItemInsert & { bom?: BomInput[]; drawingIds?: string[]; primaryDrawingId?: string | null }
export type RoutingOperationInput = z.infer<typeof routingOperationLine>
export type NewRoutingInput = {
  revision?: number
  operations: Omit<RoutingOperationInput, 'id' | 'tools' | 'gauges'>[]
  /** Copy every step (with tools / gauges) from the item's current active routing */
  copyFromCurrent?: boolean
}

export type RoutingStatus = 'OBSOLETE' | 'APPROVED' | 'DRAFT'
export type AgingBucket = '0-30' | '31-60' | '61-90' | '90+'
export type StockStatus = 'OUT' | 'LOW' | 'OK'

// ── Machine hour rate (see machineCost.ts) ───────────────────────────────────
export type CostBasis = (typeof costBasisEnum.enumValues)[number]

export interface MachineRateInput {
  shiftCapacityHours?: unknown
  shiftsPerDay?: unknown
  workingDaysPerMonth?: unknown
  energyRatingKw?: unknown
  avgLoadPercent?: unknown
  purchaseCost?: unknown
  installationCost?: unknown
  salvageValue?: unknown
  usefulLifeYears?: unknown
  depreciationRate?: unknown
  /** Machine's own utilization %; blank → defaultUtilizationPercent → 80 */
  utilizationPercent?: unknown
  defaultUtilizationPercent?: unknown
}

export interface CostLineInput {
  basis: CostBasis
  amount: unknown
}

export interface MachineRate {
  running: number
  depreciation: number
  total: number
  hoursPerMonth: number
  utilizationPercent: number
  productiveHoursPerMonth: number
}

export type CalculateRateInput = MachineRateInput & { costs: { costHeadId: string; amount: string }[] }

// ── Column projections (only what the web pages use) ─────────────────────────
export const customerCols = {
  id: customers.id, code: customers.code, name: customers.name, contactPerson: customers.contactPerson,
  phone: customers.phone, email: customers.email, address: customers.address, city: customers.city,
  state: customers.state, gstNumber: customers.gstNumber, creditTermsDays: customers.creditTermsDays,
  notes: customers.notes, isActive: customers.isActive,
}

export const vendorCols = {
  id: vendors.id, code: vendors.code, name: vendors.name, contactPerson: vendors.contactPerson,
  phone: vendors.phone, email: vendors.email, address: vendors.address, gstNumber: vendors.gstNumber,
  vendorType: vendors.vendorType, rating: vendors.rating, leadTimeDays: vendors.leadTimeDays,
  paymentTerms: vendors.paymentTerms, isActive: vendors.isActive,
}

export const employeeCols = {
  id: employees.id, code: employees.code, name: employees.name, department: employees.department,
  designation: employees.designation, shiftId: employees.shiftId, phone: employees.phone,
  email: employees.email, dateOfJoining: employees.dateOfJoining, isActive: employees.isActive,
}

export const machineListCols = {
  id: machines.id, code: machines.code, name: machines.name, machineType: machines.machineType,
  controlType: machines.controlType, manufacturer: machines.manufacturer, location: machines.location,
  currentStatus: machines.currentStatus, hourlyRate: machines.hourlyRate, isActive: machines.isActive,
}

export const machineDetailCols = {
  ...machineListCols,
  controllerMake: machines.controllerMake, model: machines.model, serialNo: machines.serialNo,
  yearOfManufacture: machines.yearOfManufacture, shiftCapacityHours: machines.shiftCapacityHours,
  shiftsPerDay: machines.shiftsPerDay, workingDaysPerMonth: machines.workingDaysPerMonth,
  purchaseDate: machines.purchaseDate, installationDate: machines.installationDate,
  warrantyExpiry: machines.warrantyExpiry, amcExpiry: machines.amcExpiry,
  depreciationRate: machines.depreciationRate, energyRatingKw: machines.energyRatingKw,
  numberOfAxes: machines.numberOfAxes, spindleMaxRpm: machines.spindleMaxRpm,
  spindlePowerKw: machines.spindlePowerKw, toolMagazineCapacity: machines.toolMagazineCapacity,
  xTravelMm: machines.xTravelMm, yTravelMm: machines.yTravelMm, zTravelMm: machines.zTravelMm,
  tableSize: machines.tableSize, maxJobWeightKg: machines.maxJobWeightKg, maxTurningDiaMm: machines.maxTurningDiaMm,
  purchaseCost: machines.purchaseCost, installationCost: machines.installationCost,
  usefulLifeYears: machines.usefulLifeYears, salvageValue: machines.salvageValue,
  avgLoadPercent: machines.avgLoadPercent, utilizationPercent: machines.utilizationPercent, notes: machines.notes,
}

export const costHeadCols = {
  id: costHeads.id, code: costHeads.code, name: costHeads.name, category: costHeads.category,
  basis: costHeads.basis, defaultAmount: costHeads.defaultAmount, description: costHeads.description,
  isActive: costHeads.isActive,
}

export const itemCols = {
  id: items.id, code: items.code, name: items.name, category: items.category, drawingNo: items.drawingNo,
  materialSpec: items.materialSpec, unit: items.unit, customerId: items.customerId, isActive: items.isActive,
}

export const operationCols = {
  id: operations.id, code: operations.code, name: operations.name, operationType: operations.operationType,
  description: operations.description, isActive: operations.isActive,
}

export const materialCols = {
  id: materials.id, code: materials.code, name: materials.name, materialType: materials.materialType,
  unit: materials.unit, minStockQty: materials.minStockQty, reorderQty: materials.reorderQty,
  unitCost: materials.unitCost, isActive: materials.isActive,
}

export const toolCols = {
  id: tools.id, code: tools.code, name: tools.name, toolType: tools.toolType, specification: tools.specification,
  lifeUnit: tools.lifeUnit, totalLife: tools.totalLife, currentLifeRemaining: tools.currentLifeRemaining,
  costPerUnit: tools.costPerUnit, isActive: tools.isActive,
}

export const gaugeCols = {
  id: gauges.id, code: gauges.code, name: gauges.name, gaugeType: gauges.gaugeType, rangeMin: gauges.rangeMin,
  rangeMax: gauges.rangeMax, leastCount: gauges.leastCount, storageLocation: gauges.storageLocation,
  calibrationFrequencyDays: gauges.calibrationFrequencyDays, lastCalibratedAt: gauges.lastCalibratedAt,
  nextCalibrationDue: gauges.nextCalibrationDue, certificateNo: gauges.certificateNo,
  calibrationStatus: gauges.calibrationStatus, isActive: gauges.isActive,
}

export const shiftCols = {
  id: shifts.id, name: shifts.name, startTime: shifts.startTime, endTime: shifts.endTime,
  breakMinutes: shifts.breakMinutes, isActive: shifts.isActive,
}

export const rejectReasonCols = {
  id: rejectReasons.id, code: rejectReasons.code, description: rejectReasons.description,
  category: rejectReasons.category, isActive: rejectReasons.isActive,
}

export const pmScheduleCols = {
  id: machinePmSchedules.id, machineId: machinePmSchedules.machineId, pmType: machinePmSchedules.pmType,
  frequencyDays: machinePmSchedules.frequencyDays, lastDoneAt: machinePmSchedules.lastDoneAt,
  nextDueAt: machinePmSchedules.nextDueAt, isActive: machinePmSchedules.isActive,
}

export const certCols = {
  id: employeeCertifications.id, employeeId: employeeCertifications.employeeId,
  machineId: employeeCertifications.machineId, operationId: employeeCertifications.operationId,
  certifiedAt: employeeCertifications.certifiedAt, expiryDate: employeeCertifications.expiryDate,
  notes: employeeCertifications.notes,
}

export const routingCols = {
  id: itemRoutings.id, itemId: itemRoutings.itemId, revision: itemRoutings.revision,
  isActive: itemRoutings.isActive, approvedBy: itemRoutings.approvedBy, approvedAt: itemRoutings.approvedAt,
  drawingRevisionId: itemRoutings.drawingRevisionId, needsReview: itemRoutings.needsReview,
  createdAt: itemRoutings.createdAt,
}
