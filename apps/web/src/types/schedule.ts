// Automatic scheduling (feature #19) — what /production/scheduling/plan and /can-deliver return.
export interface ScheduleBar {
  jobCardId: string
  jcNo: string
  woId: string
  woNo: string
  sequence: number
  machineId: string | null
  machineCode: string | null
  start: string | null
  end: string | null
  minutes: number
  pinned: boolean
  inProgress: boolean
  unplaceable: boolean
}

export interface ScheduleWorkOrder {
  woId: string
  woNo: string
  itemName: string | null
  priority: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT'
  dueDate: string | null
  plannedFinish: string | null
  late: boolean
  lateByDays: number
}

export interface SchedulePlan {
  generatedAt: string
  machines: { id: string; code: string; machineType: string; dayMinutes: number }[]
  bars: ScheduleBar[]
  workOrders: ScheduleWorkOrder[]
  summary: { workOrders: number; late: number; unplaceable: number }
}

export interface CanDeliver {
  item: { id: string; code: string; name: string }
  qty: number
  by: string
  possible: boolean
  plannedFinish: string | null
  missingMachineTypes: string[]
  steps: { sequence: number; machineType: string | null; machineId: string | null; minutes: number; start: string | null; end: string | null }[]
}
