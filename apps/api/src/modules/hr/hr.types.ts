// hr module types: the column projections shared by the selects of the hr controllers.
// Projections are runtime objects (Drizzle column refs), so this is a .ts file, not a .d.ts.
import { incentiveRecords, trainingRecords, employees } from '@/db/schema'

export const trainingColumns = {
  id: trainingRecords.id,
  employeeId: trainingRecords.employeeId,
  trainingType: trainingRecords.trainingType,
  topic: trainingRecords.topic,
  conductedBy: trainingRecords.conductedBy,
  conductedAt: trainingRecords.conductedAt,
  validUntil: trainingRecords.validUntil,
  certificatePath: trainingRecords.certificatePath,
  employeeName: employees.name,
  employeeCode: employees.code,
  employeeDepartment: employees.department,
}

export type TrainingRow = {
  employeeName: string | null
  employeeCode: string | null
  employeeDepartment: string | null
  validUntil: Date | null
  [k: string]: unknown
}

export const incentiveColumns = {
  id: incentiveRecords.id,
  employeeId: incentiveRecords.employeeId,
  employeeName: employees.name,
  employeeCode: employees.code,
  periodFrom: incentiveRecords.periodFrom,
  periodTo: incentiveRecords.periodTo,
  baseAmount: incentiveRecords.baseAmount,
  efficiencyBonus: incentiveRecords.efficiencyBonus,
  qualityBonus: incentiveRecords.qualityBonus,
  totalAmount: incentiveRecords.totalAmount,
  status: incentiveRecords.status,
  approvedBy: incentiveRecords.approvedBy,
  createdAt: incentiveRecords.createdAt,
}
