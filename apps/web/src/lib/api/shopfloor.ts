// API calls: Operator tablet (shop floor). Import from '@/lib/api', not from this file.
import { serverNow } from '@/lib/serverClock'
import api from './client'
import type { MeasureSheet, TaskTooling, ToolingRejectInput, ToolingRejectLine, WorkTimer } from '@/types/production'
import type { ActivityType, JobPieces, JobTimeline } from '@/types'
import type {
  MyQueue,
  TaskDetail,
  CompleteTaskResult,
  PieceResultResponse,
  PieceResult,
  DowntimeReason,
  TimerTap,
  TimerAnswer,
  OperatorBreak,
  StartBreakInput,
  HandoverInput,
  StopReason,
} from '@/types/production'
import { sendOperatorAction, type Queued } from '@/lib/outbox'

// ─── Shopfloor ────────────────────────────────────────────────────────────────

export const shopfloorApi = {
  scan: (qrCode: string) =>
    api.post('/shopfloor/scan', { qrCode }).then((r) => r.data),
  getMyJobs: () =>
    api.get('/shopfloor/my-jobs').then((r) => r.data),
  getMyHistory: () =>
    api.get('/shopfloor/my-history').then((r) => r.data),
  getJobCardStatus: (jobCardId: string) =>
    api.get(`/shopfloor/job-cards/${jobCardId}/status`).then((r) => r.data),
  startJob: (jobCardId: string, data?: unknown) =>
    api.post(`/shopfloor/${jobCardId}/start`, data ?? {}).then((r) => r.data),
  pauseJob: (jobCardId: string, data: unknown) =>
    api.post(`/shopfloor/${jobCardId}/pause`, data).then((r) => r.data),
  resumeJob: (jobCardId: string, data?: unknown) =>
    api.post(`/shopfloor/${jobCardId}/resume`, data ?? {}).then((r) => r.data),
  completeJob: (jobCardId: string, data?: unknown) =>
    api.post(`/shopfloor/${jobCardId}/complete`, data ?? {}).then((r) => r.data),
  reopenJob: (jobCardId: string, data?: unknown) =>
    api.post(`/shopfloor/${jobCardId}/reopen`, data ?? {}).then((r) => r.data),
  logPieces: (jobCardId: string, data: unknown) =>
    api.post(`/shopfloor/${jobCardId}/log-pieces`, data).then((r) => r.data),
  // ── Lots, pieces and activity timers (one timer per job card; starting one ends the previous) ──
  getJobPieces: (jobCardId: string): Promise<JobPieces> =>
    api.get(`/shopfloor/job-cards/${jobCardId}/pieces`).then((r) => r.data),
  getJobTimeline: (jobCardId: string): Promise<JobTimeline> =>
    api.get(`/shopfloor/job-cards/${jobCardId}/timeline`).then((r) => r.data),
  startActivity: (jobCardId: string, data: { activity: ActivityType; pieceId?: string | null; notes?: string }) =>
    api.post(`/shopfloor/job-cards/${jobCardId}/activity`, data).then((r) => r.data),
  stopActivity: (jobCardId: string) =>
    api.post(`/shopfloor/job-cards/${jobCardId}/activity/stop`, {}).then((r) => r.data),
  completePiece: (jobCardId: string, pieceId: string, data: { result: 'OK' | 'REJECTED' | 'REWORK'; rejectReason?: string | null; notes?: string }) =>
    api.post(`/shopfloor/job-cards/${jobCardId}/pieces/${pieceId}/complete`, data).then((r) => r.data),
  // ── Tasks (docs/production-tasks.md). operatorId: supervisors acting on behalf; operators are themselves ──
  /** On a tablet, the machine it is signed in at comes first with its whole queue */
  getMyQueue: (operatorId?: string): Promise<MyQueue> => {
    const machineId = (() => { try { return sessionStorage.getItem('tablet-machine-id') || undefined } catch { return undefined } })()
    return api.get('/shopfloor/my-queue', { params: { ...(operatorId ? { operatorId } : {}), ...(machineId ? { machineId } : {}) } }).then((r) => r.data)
  },
  getTask: (taskId: string): Promise<TaskDetail> =>
    api.get(`/shopfloor/tasks/${taskId}`).then((r) => r.data),
  takeTask: (taskId: string, data: { machineId?: string | null; operatorId?: string } = {}) =>
    api.post(`/shopfloor/tasks/${taskId}/take`, data).then((r) => r.data),
  startTask: (taskId: string, data: { machineId?: string | null; operatorId?: string } = {}) =>
    api.post(`/shopfloor/tasks/${taskId}/start`, data).then((r) => r.data),
  // Operator actions go through the tablet's outbox (lib/outbox): saved on the device, sent in order, kept while offline
  pauseTask: (taskId: string, data: { reason: DowntimeReason; notes?: string; operatorId?: string }) =>
    sendOperatorAction<unknown>(`/shopfloor/tasks/${taskId}/pause`, data, { label: 'Pause', taskId }),
  resumeTask: (taskId: string, data: { operatorId?: string } = {}) =>
    sendOperatorAction<unknown>(`/shopfloor/tasks/${taskId}/resume`, data, { label: 'Resume', taskId }),
  // ── Shift floor: breaks, handover, urgent stop, P1 pre-empt (api: shiftFloor.controller.ts) ──
  getCurrentBreak: (operatorId?: string): Promise<OperatorBreak | null> =>
    api.get('/shopfloor/breaks/current', { params: operatorId ? { operatorId } : undefined }).then((r) => r.data),
  startBreak: (data: StartBreakInput) => api.post('/shopfloor/breaks/start', data).then((r) => r.data),
  endBreak: (data: { operatorId?: string; endedAt?: string } = {}) => api.post('/shopfloor/breaks/end', data).then((r) => r.data),
  handover: (data: HandoverInput) => api.post('/shopfloor/handover', data).then((r) => r.data),
  /** Pause / stop reasons for the operator's popup (Admin → Settings) */
  getStopReasons: (): Promise<StopReason[]> => api.get('/shopfloor/stop-reasons').then((r) => r.data),
  /** The work timer buttons of the job screen (Admin → Operator panel) */
  getWorkTimers: (): Promise<WorkTimer[]> => api.get('/shopfloor/work-timers').then((r) => r.data),
  urgentStop: (taskId: string, data: { reason: string; piece: 'KEEP' | 'REWORK'; operatorId?: string }) =>
    api.post(`/shopfloor/tasks/${taskId}/urgent-stop`, data).then((r) => r.data),
  preemptTask: (runningTaskId: string, data: { p1TaskId: string; notes?: string }) =>
    api.post(`/shopfloor/tasks/${runningTaskId}/preempt`, data).then((r) => r.data),
  /** completed = false: pieces still to do (remainingPieces) — split them or keep the task open; splitRemaining moves them to a new task */
  completeTask: (taskId: string, data: { splitRemaining?: boolean; operatorId?: string } = {}): Promise<CompleteTaskResult> =>
    api.post(`/shopfloor/tasks/${taskId}/complete`, data).then((r) => r.data),
  /** Measuring on the tablet: this setup's dimensions with limits, readings so far, which pieces are setting pieces */
  getMeasureSheet: (taskId: string): Promise<MeasureSheet> =>
    api.get(`/shopfloor/tasks/${taskId}/measure-sheet`).then((r) => r.data),
  /** Tools / inserts to offer in "Tool / insert rejected": this step's first; q searches every active one */
  getTaskTooling: (taskId: string, q?: string): Promise<TaskTooling> =>
    api.get(`/shopfloor/tasks/${taskId}/tooling`, { params: q ? { q } : undefined }).then((r) => r.data),
  /** The step's tools and what is fitted on each insert seat of this machine (corners used) */
  getToolSeats: (taskId: string) => api.get(`/shopfloor/tasks/${taskId}/tool-seats`).then((r) => r.data),
  /** Corner change / insert change / tool change: new inserts and tools come off the tool crib stock */
  recordToolEvent: (taskId: string, data: { type: 'CORNER' | 'INSERT' | 'TOOL'; toolId: string; pocket?: string | null; seatNo?: number; reason?: string | null }, key: string) =>
    api.post(`/shopfloor/tasks/${taskId}/tool-events`, data, { headers: { 'Idempotency-Key': key } }).then((r) => r.data),
  /** Broken / worn-out tools and inserts: taken off the tool crib stock. key = one per save, so a retry is not counted twice */
  rejectTooling: (taskId: string, data: ToolingRejectInput, key: string): Promise<ToolingRejectLine[]> =>
    api.post(`/shopfloor/tasks/${taskId}/tooling-reject`, data, { headers: { 'Idempotency-Key': key } }).then((r) => r.data),
  /** expectedMeasuredAt: the piece's last save the screen showed — someone else saving in between is refused (409) */
  saveTaskMeasurements: (taskId: string, pieceId: string, rows: { dimensionId: string; measured?: number | null; measuredText?: string | null }[], expectedMeasuredAt?: string | null): Promise<{ result: 'OK' | 'NG'; outOfLimits: string[]; setting: boolean }> =>
    api.post(`/shopfloor/tasks/${taskId}/pieces/${pieceId}/measurements`, { rows, expectedMeasuredAt: expectedMeasuredAt ?? null }).then((r) => r.data),
  /** Setter / programmer passes the setup himself (setting pieces measured, all in limits) */
  selfApproveSetup: (taskId: string, pieceId?: string | null) =>
    api.post(`/shopfloor/tasks/${taskId}/first-off/self-approve`, { pieceId: pieceId ?? null }).then((r) => r.data),
  startTaskPieces: (taskId: string, pieceIds: string[], operatorId?: string) =>
    sendOperatorAction<{ started: number; skipped: number }>(`/shopfloor/tasks/${taskId}/pieces/start`, { pieceIds, operatorId }, { label: 'Start pieces', taskId }),
  /** Bulk result; reason required for REJECTED; OK needs the first-off cleared */
  /** startFirst: pieces not started yet are started and recorded in the same request */
  completeTaskPieces: (taskId: string, data: { pieceIds: string[]; result: PieceResult; reason?: string | null; notes?: string; operatorId?: string; startFirst?: boolean }): Promise<PieceResultResponse | Queued> =>
    sendOperatorAction<PieceResultResponse>(`/shopfloor/tasks/${taskId}/pieces/complete`, { ...data, clientAt: new Date(serverNow()).toISOString() }, { label: `${data.pieceIds.length} piece${data.pieceIds.length === 1 ? '' : 's'} ${data.result}`, taskId }),
  /** A piece already OK / rejected at this task: change its result (OK ⇄ rejected) */
  changePieceResult: (taskId: string, pieceId: string, data: { result: 'OK' | 'REJECTED'; reason?: string | null; notes?: string }): Promise<{ changed: number; pieceNo: number; result: string; ncrNo: string | null } | Queued> =>
    sendOperatorAction(`/shopfloor/tasks/${taskId}/pieces/${pieceId}/result`, data, { label: `Piece ${data.result === 'OK' ? 'OK' : 'rejected'}`, taskId }),
  /** The first N pieces (trial batch) are made: send them for setting approval */
  sendTrial: (taskId: string, operatorId?: string): Promise<{ id: string; taskNo: string; settingApprovalId: string; approvalNo: string; qty: number }> =>
    api.post(`/shopfloor/tasks/${taskId}/trial/send`, { operatorId }).then((r) => r.data),
  requestFirstOff: (taskId: string, pieceId: string, operatorId?: string) =>
    api.post(`/shopfloor/tasks/${taskId}/first-off/request`, { pieceId, operatorId }).then((r) => r.data),
  /** clientAt: the tap on the server clock (lib/serverClock); the answer has the task's new timeline */
  startTaskActivity: (taskId: string, data: TimerTap & { activity: ActivityType; label?: string | null; pieceId?: string | null; notes?: string; operatorId?: string }): Promise<TimerAnswer | Queued> =>
    sendOperatorAction<TimerAnswer>(`/shopfloor/tasks/${taskId}/activity`, { clientAt: new Date(serverNow()).toISOString(), ...data }, { label: `Timer: ${data.label ?? data.activity}`, taskId }),
  stopTaskActivity: (taskId: string, data: TimerTap & { operatorId?: string } = {}): Promise<TimerAnswer | Queued> =>
    sendOperatorAction<TimerAnswer>(`/shopfloor/tasks/${taskId}/activity/stop`, { clientAt: new Date(serverNow()).toISOString(), ...data }, { label: 'Timer stop', taskId }),
  getDailyProductionReport: (params?: Record<string, unknown>) =>
    api.get('/shopfloor/reports/daily-production', { params }).then((r) => r.data),
  getDowntimeReport: (params?: Record<string, unknown>) =>
    api.get('/shopfloor/reports/downtime', { params }).then((r) => r.data),
}
