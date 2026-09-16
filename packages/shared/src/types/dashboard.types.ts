export interface ManagementDashboardData {
  activeWorkOrders: number
  workOrdersAtRisk: number
  machinesRunning: number
  machinesIdle: number
  machinesBreakdown: number
  todayProduction: number
  pendingInvoicesAmount: number
  qualityRejectionRate: number
  breakdownsToday: number
  lowStockMaterials: number
  machineStatuses: MachineStatus[]
  weeklyProductionChart: { day: string; planned: number; actual: number }[]
  rejectionReasonChart: { reason: string; count: number }[]
  ordersAtRisk: OrderAtRisk[]
  recentMaintenanceTickets: MaintenanceTicketSummary[]
}

export interface MachineStatus {
  id: string
  code: string
  name: string
  status: string
  currentJobCardId?: string
  currentJobCardNo?: string
  currentItemName?: string
  operatorName?: string
  runningSince?: string
  goodQty?: number
  targetQty?: number
}

export interface MaintenanceTicketSummary {
  id: string
  ticketNo: string
  machineName: string
  machineCode: string
  ticketType: string
  priority: string
  status: string
  description: string
  reportedAt: string
}

export interface OwnerDashboardData {
  machinesRunning: number
  machinesIdle: number
  machinesBreakdown: number
  todayActual: number
  todayTarget: number
  pendingDeliveriesToday: PendingDelivery[]
  pendingDeliveriesTomorrow: PendingDelivery[]
  topAtRiskOrders: OrderAtRisk[]
  overdueInvoicesAmount: number
}

export interface OrderAtRisk {
  woNo: string
  itemName: string
  dueDate: string
  completionPct: number
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH'
}

export interface PendingDelivery {
  soNo: string
  customerName: string
  itemName: string
  qty: number
  dueDate: string
}

export interface OperatorDashboardData {
  assignedJobCards: ShopfloorJobCard[]
  todayGoodQty: number
  todayRejectQty: number
  todayEfficiency: number
}

export interface ShopfloorJobCard {
  id: string
  jcNo: string
  woNo: string
  itemName: string
  itemCode: string
  operationName: string
  machineName?: string
  machineCode?: string
  plannedQty: number
  goodQty: number
  rejectQty: number
  status: string
  startedAt?: string
}
