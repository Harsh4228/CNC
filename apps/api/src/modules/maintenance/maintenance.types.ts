// maintenance module types: the column projections shared by the controllers.
// Projections are runtime objects (Drizzle column refs), so this is a .ts file, not a .d.ts.
import { maintenanceTickets, spareParts, machinePmSchedules } from '@/db/schema'

export type TicketStatus = typeof maintenanceTickets.$inferSelect['status']

export const pmColumns = {
  id: machinePmSchedules.id,
  machineId: machinePmSchedules.machineId,
  pmType: machinePmSchedules.pmType,
  basis: machinePmSchedules.basis,
  frequencyDays: machinePmSchedules.frequencyDays,
  frequencyHours: machinePmSchedules.frequencyHours,
  lastDoneAt: machinePmSchedules.lastDoneAt,
  nextDueAt: machinePmSchedules.nextDueAt,
  isActive: machinePmSchedules.isActive,
  createdFrom: machinePmSchedules.createdAt,
}

export const sparePartColumns = {
  id: spareParts.id,
  code: spareParts.code,
  partNo: spareParts.partNo,
  name: spareParts.name,
  machineId: spareParts.machineId,
  unit: spareParts.unit,
  quantity: spareParts.quantity,
  minQuantity: spareParts.minQuantity,
  storageLocation: spareParts.storageLocation,
  unitCost: spareParts.unitCost,
  supplier: spareParts.supplier,
}

export const ticketSummaryColumns = {
  id: maintenanceTickets.id,
  ticketNo: maintenanceTickets.ticketNo,
  status: maintenanceTickets.status,
  machineId: maintenanceTickets.machineId,
}
