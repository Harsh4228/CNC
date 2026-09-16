// ─── Machine ─────────────────────────────────────────────────────────────────

export const MACHINE_STATUS_LABELS: Record<string, string> = {
  RUNNING: 'Running',
  IDLE: 'Idle',
  BREAKDOWN: 'Breakdown',
  MAINTENANCE: 'In Maintenance',
  OFFLINE: 'Offline',
}

export const MACHINE_TYPE_LABELS: Record<string, string> = {
  VMC: 'Vertical Machining Centre (VMC)',
  VTL: 'Vertical Turning Lathe (VTL)',
  LATHE: 'CNC Lathe',
  DRILLING: 'Drilling Machine',
  GRINDING: 'Grinding Machine',
  EDM: 'EDM Machine',
  WELDING: 'Welding',
  INSPECTION: 'CMM / Inspection',
  OTHER: 'Other',
}

// ─── Work Order ───────────────────────────────────────────────────────────────

export const WORK_ORDER_STATUS_LABELS: Record<string, string> = {
  PLANNED: 'Planned',
  RELEASED: 'Released',
  IN_PROGRESS: 'In Progress',
  COMPLETED: 'Completed',
  CLOSED: 'Closed',
  CANCELLED: 'Cancelled',
}

export const WO_PRIORITY_LABELS: Record<string, string> = {
  LOW: 'Low',
  NORMAL: 'Normal',
  HIGH: 'High',
  URGENT: 'Urgent',
}

// ─── Job Card ─────────────────────────────────────────────────────────────────

export const JOB_CARD_STATUS_LABELS: Record<string, string> = {
  PENDING: 'Pending',
  ASSIGNED: 'Assigned',
  IN_PROGRESS: 'In Progress',
  PAUSED: 'Paused',
  COMPLETED: 'Completed',
  ON_HOLD: 'On Hold',
}

// ─── Downtime ─────────────────────────────────────────────────────────────────

export const DOWNTIME_CATEGORY_LABELS: Record<string, string> = {
  BREAKDOWN: 'Machine Breakdown',
  NO_MATERIAL: 'No Material',
  POWER_CUT: 'Power Cut',
  CHANGEOVER: 'Changeover / Setup',
  WAITING_INSPECTION: 'Waiting for Inspection',
  NO_OPERATOR: 'No Operator',
  PLANNED_MAINTENANCE: 'Planned Maintenance',
  OTHER: 'Other',
}

// ─── Sales ────────────────────────────────────────────────────────────────────

export const RFQ_STATUS_LABELS: Record<string, string> = {
  OPEN: 'Open',
  QUOTED: 'Quoted',
  ACCEPTED: 'Accepted',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
}

export const QUOTATION_STATUS_LABELS: Record<string, string> = {
  DRAFT: 'Draft',
  SENT: 'Sent',
  ACCEPTED: 'Accepted',
  REJECTED: 'Rejected',
  EXPIRED: 'Expired',
}

export const SALES_ORDER_STATUS_LABELS: Record<string, string> = {
  OPEN: 'Open',
  IN_PROGRESS: 'In Progress',
  DISPATCHED: 'Dispatched',
  INVOICED: 'Invoiced',
  CLOSED: 'Closed',
  CANCELLED: 'Cancelled',
}

// ─── Procurement ──────────────────────────────────────────────────────────────

export const PO_TYPE_LABELS: Record<string, string> = {
  MATERIAL: 'Material',
  SERVICE: 'Service',
  SUBCONTRACT: 'Subcontract',
}

export const PO_STATUS_LABELS: Record<string, string> = {
  DRAFT: 'Draft',
  SENT: 'Sent',
  PARTIAL: 'Partially Received',
  RECEIVED: 'Received',
  CLOSED: 'Closed',
  CANCELLED: 'Cancelled',
}

// ─── Quality ──────────────────────────────────────────────────────────────────

export const INSPECTION_TYPE_LABELS: Record<string, string> = {
  FIRST_PIECE: 'First Piece Inspection',
  PATROL: 'Patrol Inspection',
  FINAL: 'Final Inspection',
  INCOMING: 'Incoming Inspection',
}

export const INSPECTION_STATUS_LABELS: Record<string, string> = {
  PENDING: 'Pending',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  CONDITIONAL: 'Conditional',
}

export const DISPOSITION_LABELS: Record<string, string> = {
  SCRAP: 'Scrap',
  REWORK: 'Rework',
  USE_AS_IS: 'Use As-Is',
  RETURN_TO_VENDOR: 'Return to Vendor',
}

export const CAPA_STATUS_LABELS: Record<string, string> = {
  OPEN: 'Open',
  IN_PROGRESS: 'In Progress',
  VERIFIED: 'Verified',
  CLOSED: 'Closed',
}

// ─── Maintenance ──────────────────────────────────────────────────────────────

export const TICKET_TYPE_LABELS: Record<string, string> = {
  BREAKDOWN: 'Breakdown',
  PREVENTIVE: 'Preventive Maintenance',
  PREDICTIVE: 'Predictive Maintenance',
  MODIFICATION: 'Modification',
}

export const TICKET_STATUS_LABELS: Record<string, string> = {
  OPEN: 'Open',
  IN_PROGRESS: 'In Progress',
  ON_HOLD: 'On Hold',
  RESOLVED: 'Resolved',
  CLOSED: 'Closed',
}

export const TICKET_PRIORITY_LABELS: Record<string, string> = {
  LOW: 'Low',
  MEDIUM: 'Medium',
  HIGH: 'High',
  CRITICAL: 'Critical',
}

// ─── Dispatch ─────────────────────────────────────────────────────────────────

export const INVOICE_STATUS_LABELS: Record<string, string> = {
  DRAFT: 'Draft',
  SENT: 'Sent',
  PARTIALLY_PAID: 'Partially Paid',
  PAID: 'Paid',
  OVERDUE: 'Overdue',
  CANCELLED: 'Cancelled',
}

export const PAYMENT_MODE_LABELS: Record<string, string> = {
  CASH: 'Cash',
  CHEQUE: 'Cheque',
  NEFT: 'NEFT',
  RTGS: 'RTGS',
  UPI: 'UPI',
}

// ─── Material ────────────────────────────────────────────────────────────────

export const MATERIAL_TYPE_LABELS: Record<string, string> = {
  RAW_MATERIAL: 'Raw Material',
  CONSUMABLE: 'Consumable',
  SPARE_PART: 'Spare Part',
}

export const VENDOR_TYPE_LABELS: Record<string, string> = {
  MATERIAL: 'Material Supplier',
  SERVICE: 'Service Provider',
  BOTH: 'Material & Service',
}

export const OPERATION_TYPE_LABELS: Record<string, string> = {
  MACHINING: 'Machining',
  INSPECTION: 'Inspection',
  QUALITY_CHECK: 'Quality Check',
  EXTERNAL: 'External / Outsource',
  DEBURRING: 'Deburring',
  ASSEMBLY: 'Assembly',
}

export const CALIBRATION_STATUS_LABELS: Record<string, string> = {
  VALID: 'Valid',
  OVERDUE: 'Overdue',
  IN_CALIBRATION: 'In Calibration',
}

export const TOOL_LIFE_UNIT_LABELS: Record<string, string> = {
  HOURS: 'Hours',
  PIECES: 'Pieces',
}
