// toolroom module types plus the column projections shared by the toolroom controllers.
// Projections are runtime objects (Drizzle column refs), so this is a .ts file, not a .d.ts.
import {
  tools, gauges, toolIssues, gaugeIssues, gaugeCalibrations, fixtureAssets, fixtureMaintenanceLog,
  employees, jobCards,
} from '@/db/schema'

export type FixtureStatus = typeof fixtureAssets.$inferSelect['status']
export type FixtureType = typeof fixtureAssets.$inferSelect['assetType']
export type FixtureInsert = typeof fixtureAssets.$inferInsert
export type IssueState = 'open' | 'returned'
export interface Page { page?: number; pageSize?: number }

export const toolColumns = {
  id: tools.id,
  code: tools.code,
  name: tools.name,
  toolType: tools.toolType,
  specification: tools.specification,
  lifeUnit: tools.lifeUnit,
  totalLife: tools.totalLife,
  currentLifeRemaining: tools.currentLifeRemaining,
  costPerUnit: tools.costPerUnit,
  stockQty: tools.stockQty,
  isActive: tools.isActive,
}

export const toolIssueColumns = {
  id: toolIssues.id,
  toolId: toolIssues.toolId,
  toolCode: tools.code,
  toolName: tools.name,
  jobCardId: toolIssues.jobCardId,
  jcNo: jobCards.jcNo,
  issuedTo: toolIssues.issuedTo,
  issuedToName: employees.name,
  issuedQty: toolIssues.issuedQty,
  returnedQty: toolIssues.returnedQty,
  issuedAt: toolIssues.issuedAt,
  returnedAt: toolIssues.returnedAt,
  conditionOnReturn: toolIssues.conditionOnReturn,
}

export const gaugeColumns = {
  id: gauges.id,
  code: gauges.code,
  name: gauges.name,
  gaugeType: gauges.gaugeType,
  rangeMin: gauges.rangeMin,
  rangeMax: gauges.rangeMax,
  // Range as written on the register ("0-300", "1600 X 1000"), serial and make
  rangeText: gauges.rangeText,
  serialNo: gauges.serialNo,
  category: gauges.category,
  make: gauges.make,
  leastCount: gauges.leastCount,
  storageLocation: gauges.storageLocation,
  calibrationFrequencyDays: gauges.calibrationFrequencyDays,
  lastCalibratedAt: gauges.lastCalibratedAt,
  nextCalibrationDue: gauges.nextCalibrationDue,
  certificateNo: gauges.certificateNo,
  calibrationStatus: gauges.calibrationStatus,
}

export const gaugeIssueColumns = {
  id: gaugeIssues.id,
  gaugeId: gaugeIssues.gaugeId,
  gaugeCode: gauges.code,
  gaugeName: gauges.name,
  jobCardId: gaugeIssues.jobCardId,
  inspectionId: gaugeIssues.inspectionId,
  issuedTo: gaugeIssues.issuedTo,
  issuedToName: employees.name,
  issuedAt: gaugeIssues.issuedAt,
  returnedAt: gaugeIssues.returnedAt,
  purpose: gaugeIssues.purpose,
}

export const calibrationColumns = {
  id: gaugeCalibrations.id,
  gaugeId: gaugeCalibrations.gaugeId,
  gaugeCode: gauges.code,
  gaugeName: gauges.name,
  calibrationDate: gaugeCalibrations.calibrationDate,
  doneBy: gaugeCalibrations.doneBy,
  certificateNo: gaugeCalibrations.certificateNo,
  validUntil: gaugeCalibrations.validUntil,
  result: gaugeCalibrations.result,
  notes: gaugeCalibrations.notes,
}

export const fixtureColumns = {
  id: fixtureAssets.id,
  code: fixtureAssets.code,
  name: fixtureAssets.name,
  assetType: fixtureAssets.assetType,
  ownership: fixtureAssets.ownership,
  customerId: fixtureAssets.customerId,
  currentLocation: fixtureAssets.currentLocation,
  status: fixtureAssets.status,
  lastUsedAt: fixtureAssets.lastUsedAt,
  nextMaintenanceDue: fixtureAssets.nextMaintenanceDue,
  notes: fixtureAssets.notes,
}

export const maintenanceColumns = {
  id: fixtureMaintenanceLog.id,
  fixtureId: fixtureMaintenanceLog.fixtureId,
  maintenanceType: fixtureMaintenanceLog.maintenanceType,
  doneBy: fixtureMaintenanceLog.doneBy,
  doneAt: fixtureMaintenanceLog.doneAt,
  nextDue: fixtureMaintenanceLog.nextDue,
  notes: fixtureMaintenanceLog.notes,
  cost: fixtureMaintenanceLog.cost,
}
