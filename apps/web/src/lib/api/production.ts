// API calls: Production planning (batches, tasks, job work). Import from '@/lib/api', not from this file.
import type { SchedulePlan, CanDeliver } from '@/types/schedule'
import api from './client'
import type { ProductionLot, TimeAnalysis } from '@/types'
import type { WorkOrderBoard, PiecesMatrix, MachineQueues, FirstOffRequest, ReleaseResult, SplitResult, FinishedGoodsResult } from '@/types/production'

// ─── Production ───────────────────────────────────────────────────────────────

/** A return challan: the customer's material sent back as it is */
export interface MaterialReturnRow {
  id: string; returnNo: string; returnDate: string; qty: number; reason: string; vehicleNo: string | null; transporter: string | null; notes: string | null
  valuePerPiece: string; woId: string | null; itemLotId: string | null; customerId: string; customerName: string; itemId: string; itemCode: string; itemName: string
  unit: string | null; hsnCode: string | null; woNo: string | null; lotNo: string | null; lines: { stage: string; qty: number }[]
  /** Debit / credit notes made from this challan (not cancelled), and replacement pieces the customer sent for it */
  linkedNotes?: { noteNo: string; kind: 'DEBIT' | 'CREDIT'; status: string; qty: number }[]
  replacements?: { receiptNo: string; qty: number }[]
  /** Customer returns: that item was already invoiced to that customer (only then is a credit note possible) */
  invoiced?: boolean
  receiptLineId: string | null; invoiceId: string | null; invoiceNo: string | null; itemType: string | null
  /** Where it came from: a batch part-way, a store lot unworked, rejected at the gate */
  source?: 'WORK_ORDER' | 'LOT' | 'INWARD_REJECT' | 'MATERIAL_LOT' | 'GRN_REJECT'; returnType?: 'CUSTOMER' | 'SUPPLIER'; receiptNo?: string | null
}
export interface ReturnStages {
  woId: string; woNo: string; status: string; returnable: boolean; busy: number; alreadyReturned: number
  /** Our own material (sold, tax invoice in the same step) vs the customer's (goes back on a challan) */
  ownGoods: boolean; itemType: string | null
  stages: { key: string; label: string; jobCardId: string | null; qty: number }[]
  customer: { id: string; name: string } | null
}
export const productionApi = {
  /** Automatic finite-capacity plan by due date (autoSchedule.ts) */
  getPlan: (): Promise<SchedulePlan> => api.get('/production/scheduling/plan').then((r) => r.data),
  /** Gantt drag: plan the operation not before `start` (null = unpin); returns the new plan */
  pinOperation: (jobCardId: string, start: string | null): Promise<SchedulePlan> =>
    api.post('/production/scheduling/pin', { jobCardId, start }).then((r) => r.data),
  canDeliver: (params: { itemId: string; qty: number; by: string }): Promise<CanDeliver> =>
    api.get('/production/scheduling/can-deliver', { params }).then((r) => r.data),
  /** Production lots of a batch (pieces numbered 1…n) */
  getLots: (woId: string): Promise<ProductionLot[]> => api.get(`/production/work-orders/${woId}/lots`).then((r) => r.data),
  createLot: (woId: string, data: { qty: number; materialLotId?: string | null; notes?: string; allowExcess?: boolean }) =>
    api.post(`/production/work-orders/${woId}/lots`, data).then((r) => r.data),
  /** Actual time per operation vs the routing plan */
  getWorkOrderJobCards: (woId: string) => api.get(`/production/work-orders/${woId}/job-cards`).then((r) => r.data),
  getTimeAnalysis: (woId: string): Promise<TimeAnalysis> => api.get(`/production/work-orders/${woId}/time-analysis`).then((r) => r.data),
  /** Items that have batches (same filters), with counts — Batches page */
  getWorkOrdersByItem: (params?: Record<string, unknown>) =>
    api.get('/production/work-orders/by-item', { params }).then((r) => r.data),
  getWorkOrders: (params?: Record<string, unknown>) =>
    api.get('/production/work-orders', { params }).then((r) => r.data),
  getStockToPlan: (itemId: string, soId?: string) =>
    api.get('/production/work-orders/stock-to-plan', { params: { itemId, soId: soId || undefined } }).then((r) => r.data),
  /** The bar of a batch whose item starts from bar: needed and issued so far */
  getWorkOrderMaterial: (id: string) => api.get(`/production/work-orders/${id}/material`).then((r) => r.data),
  getWorkOrder: (id: string) =>
    api.get(`/production/work-orders/${id}`).then((r) => r.data),
  createWorkOrder: (data: unknown) =>
    api.post('/production/work-orders', data).then((r) => r.data),
  updateWorkOrder: (id: string, data: unknown) =>
    api.put(`/production/work-orders/${id}`, data).then((r) => r.data),
  /** Creates the operations, 1 lot (whole qty) and 1 task per operation */
  releaseWorkOrder: (id: string): Promise<ReleaseResult> =>
    api.post(`/production/work-orders/${id}/release`).then((r) => r.data),
  cancelWorkOrder: (id: string, reason?: string) =>
    api.post(`/production/work-orders/${id}/cancel`, { reason }).then((r) => r.data),
  holdWorkOrder: (id: string) =>
    api.post(`/production/work-orders/${id}/hold`).then((r) => r.data),
  /** Un-hold: back to RELEASED / IN_PROGRESS */
  resumeWorkOrder: (id: string) =>
    api.post(`/production/work-orders/${id}/resume`).then((r) => r.data),

  // ── Tasks: board, pieces matrix, planning, machine queues, first-off, outsourcing (docs/production-tasks.md) ──
  /**
   * Quality report data: setting approval (first n pieces) or in-process (all) of one setup — a job card, or a routing
   * step before release — or the final inspection of the batch ('final', every drawing dimension)
   */
  getInspectionSheet: (woId: string, setup: { jobCardId?: string | null; routingOperationId?: string | null }, pieces: number | 'all' | 'final') =>
    api.get(`/production/work-orders/${woId}/inspection-sheet`, {
      params: { ...(setup.jobCardId ? { jobCardId: setup.jobCardId } : setup.routingOperationId ? { routingOperationId: setup.routingOperationId } : {}), pieces },
    }).then((r) => r.data),
  /** The setups quality reports are made for: job cards once released, else the item's routing steps */
  getQualitySetups: (woId: string): Promise<{ setupNo: number; jobCardId: string | null; routingOperationId: string | null; label: string; jcNo: string | null; machine: string | null }[]> =>
    api.get(`/production/work-orders/${woId}/quality-setups`).then((r) => r.data),
  getBoard: (woId: string): Promise<WorkOrderBoard> =>
    api.get(`/production/work-orders/${woId}/board`).then((r) => r.data),
  getPiecesMatrix: (woId: string): Promise<PiecesMatrix> =>
    api.get(`/production/work-orders/${woId}/pieces`).then((r) => r.data),
  /** Pieces OK at the last operation → finished goods; qty omitted = all available; expectedMoved = FG total shown (a retry is refused) */
  moveToFinishedGoods: (woId: string, data: { qty?: number; storageLocation?: string; expectedMoved?: number } = {}): Promise<FinishedGoodsResult> =>
    api.post(`/production/work-orders/${woId}/finished-goods`, data).then((r) => r.data),
  /** Every batch with pieces done at the last operation, not in finished goods yet (all batches) */
  getFinishedGoodsReady: (): Promise<{ woId: string; woNo: string; status: string; qty: number; dueDate: string | null; itemId: string; itemCode: string; itemName: string; unit: string | null; customerName: string | null; soNo: string | null; lastOperation: string; batchNo: string | null; okAtLast: number; moved: number; ready: number }[]> =>
    api.get('/production/finished-goods/ready').then((r) => r.data),
  /** The batch no. a new batch of this item would get (<customer part code>-<batch count>-<batch size>) */
  getNextBatchNo: (itemId: string, qty: number): Promise<{ batchNo: string }> =>
    api.get('/production/batch-number/next', { params: { itemId, qty } }).then((r) => r.data),
  /** Return to customer: what can go back from the batch, stage by stage */
  getReturnStages: (woId: string): Promise<ReturnStages> => api.get(`/production/work-orders/${woId}/return-stages`).then((r) => r.data),
  returnToCustomer: (woId: string, data: unknown) => api.post(`/production/work-orders/${woId}/return-to-customer`, data).then((r) => r.data),
  getMaterialReturns: (params: { woId?: string; itemLotId?: string; itemId?: string; customerId?: string; receiptLineId?: string; returnType?: 'CUSTOMER' | 'SUPPLIER'; search?: string } = {}): Promise<MaterialReturnRow[]> =>
    api.get('/production/material-returns', { params }).then((r) => r.data),
  getMaterialReturn: (id: string) => api.get(`/production/material-returns/${id}`).then((r) => r.data),
  /** null clears the machine / operator; omitted leaves it */
  assignTask: (taskId: string, data: { machineId?: string | null; operatorId?: string | null; queueRank?: number }) =>
    api.post(`/production/tasks/${taskId}/assign`, data).then((r) => r.data),
  /** Not-started pieces (or a count — the highest piece numbers) to a new task of the same operation; expectedPieceCount = pieces shown (a retry is refused) */
  splitTask: (taskId: string, data: { pieceIds?: string[]; count?: number; machineId?: string | null; operatorId?: string | null; expectedPieceCount?: number }): Promise<SplitResult> =>
    api.post(`/production/tasks/${taskId}/split`, data).then((r) => r.data),
  /** Plan machines: one operation (job card) onto machines; machineId null = any machine. Counts add up to its pieces not started */
  // ── Changing a released batch's route (this order only; the item's routing stays) ──
  /** Skip operations: their open work is cancelled, pieces go from the operation before to the one after */
  skipOperations: (woId: string, data: { jobCardIds: string[]; reason: string }) =>
    api.post(`/production/work-orders/${woId}/operations/skip`, data).then((r) => r.data),
  /** Every operation after this one is skipped: pieces OK here are the finished pieces */
  finishAfterOperation: (woId: string, data: { jobCardId: string; reason: string }) =>
    api.post(`/production/work-orders/${woId}/operations/finish-after`, data).then((r) => r.data),
  restoreOperation: (woId: string, jobCardId: string) =>
    api.post(`/production/work-orders/${woId}/operations/${jobCardId}/restore`).then((r) => r.data),
  addWoOperation: (woId: string, data: { operationId: string; afterJobCardId: string | null; workType?: 'MACHINE' | 'MANUAL' | 'OUTSIDE'; vendorId?: string | null }) =>
    api.post(`/production/work-orders/${woId}/operations`, data).then((r) => r.data),
  holdOperation: (woId: string, jobCardId: string, reason?: string) =>
    api.post(`/production/work-orders/${woId}/operations/${jobCardId}/hold`, { reason }).then((r) => r.data),
  releaseOperation: (woId: string, jobCardId: string) =>
    api.post(`/production/work-orders/${woId}/operations/${jobCardId}/release-hold`).then((r) => r.data),
  planMachines: (jobCardId: string, data: { parts: { machineId: string | null; count: number }[]; expectedPieceCount?: number }) =>
    api.post(`/production/job-cards/${jobCardId}/plan-machines`, data).then((r) => r.data),
  /** A task onto one or more machines at once; the counts must add up to its pieces not started */
  distributeTask: (taskId: string, data: { parts: { machineId: string; count: number }[]; expectedPieceCount?: number }) =>
    api.post(`/production/tasks/${taskId}/distribute`, data).then((r) => r.data),
  moveTaskPieces: (taskId: string, data: { pieceIds: string[]; toTaskId: string }) =>
    api.post(`/production/tasks/${taskId}/move-pieces`, data).then((r) => r.data),
  /** All not-started pieces of `fromTaskId` into this task */
  mergeTasks: (taskId: string, fromTaskId: string) =>
    api.post(`/production/tasks/${taskId}/merge`, { fromTaskId }).then((r) => r.data),
  getMachineQueues: (machineType?: string): Promise<MachineQueues> =>
    api.get('/production/machine-queues', { params: machineType ? { machineType } : undefined }).then((r) => r.data),
  /** The listed tasks first, in this order */
  reorderMachineQueue: (machineId: string, taskIds: string[]) =>
    api.post('/production/machine-queues/reorder', { machineId, taskIds }).then((r) => r.data),
  getFirstOffRequests: (): Promise<FirstOffRequest[]> =>
    api.get('/production/first-off-requests').then((r) => r.data),
  /** QC; a note is required to reject */
  decideFirstOff: (taskId: string, data: { approved: boolean; note?: string }) =>
    api.post(`/production/tasks/${taskId}/first-off/decide`, data).then((r) => r.data),
  overrideFirstOff: (taskId: string, reason: string) =>
    api.post(`/production/tasks/${taskId}/first-off/override`, { reason }).then((r) => r.data),
  /** Outsourced step: pieceIds omitted = all ready pieces */
  sendTaskToVendor: (taskId: string, data: { pieceIds?: string[]; vendorId?: string | null; challanNo?: string; expectedReturn?: string | null; vehicleNo?: string; process?: string; valuePerPiece?: number; transporter?: string; transporterId?: string; lrNo?: string; distanceKm?: number; notes?: string; transportName?: string; loadingName?: string; loadingTime?: string }) =>
    api.post(`/production/tasks/${taskId}/send`, data).then((r) => r.data),

  // Job work: challans of outsourced steps, ITC-04
  getJobWorkChallans: (params?: Record<string, unknown>) =>
    api.get('/production/job-work/challans', { params }).then((r) => r.data),
  getJobWorkChallan: (id: string) =>
    api.get(`/production/job-work/challans/${id}`).then((r) => r.data),
  updateJobWorkChallan: (id: string, data: unknown) =>
    api.put(`/production/job-work/challans/${id}`, data).then((r) => r.data),
  addJobWorkChallan: (data: unknown) =>
    api.post('/production/job-work/challans', data).then((r) => r.data),
  receiveJobWorkChallan: (id: string, data: unknown) =>
    api.post(`/production/job-work/challans/${id}/receive`, data).then((r) => r.data),
  getItc04: (from: string, to: string) =>
    api.get('/production/job-work/itc04', { params: { from, to } }).then((r) => r.data),
  receiveTaskFromVendor: (taskId: string, data: { okPieceIds: string[]; rejectedPieceIds: string[]; reason?: string }) =>
    api.post(`/production/tasks/${taskId}/receive`, data).then((r) => r.data),

  getJobCards: (params?: Record<string, unknown>) =>
    api.get('/production/job-cards', { params }).then((r) => r.data),
  getJobCard: (id: string) =>
    api.get(`/production/job-cards/${id}`).then((r) => r.data),
  updateJobCard: (id: string, data: unknown) =>
    api.put(`/production/job-cards/${id}`, data).then((r) => r.data),
  assignJobCard: (id: string, data: unknown) =>
    api.post(`/production/job-cards/${id}/assign`, data).then((r) => r.data),

  getSchedule: (params?: Record<string, unknown>) =>
    api.get('/production/scheduling', { params }).then((r) => r.data),
  getCapacity: (params?: Record<string, unknown>) =>
    api.get('/production/capacity', { params }).then((r) => r.data),

  getLiveBoard: (): Promise<import('@/types/production').MachineLiveSnapshot[]> =>
    api.get('/production/live').then((r) => r.data),
}
