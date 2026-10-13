// HTTP handlers for task-based production (docs/production-tasks.md §4). Planner handlers act as the logged-in
// user; shop-floor handlers resolve the operator like the job-card flow (operators are themselves, supervisors
// may pass operatorId).
import { Request, Response, NextFunction, RequestHandler } from 'express'
import { success } from '@/utils/response'
import { AppError } from '@/middleware/errorHandler'
import { resolveActor, resolveListOperator } from '@/modules/shopfloor/shopfloor.controller'
import * as tasks from './tasks.service'
import * as views from './tasks.queries'
import type {
  AssignTaskBody, SplitTaskBody, SendTaskBody, ReceiveTaskBody, CompletePiecesBody, TaskActivityBody, TaskStopActivityBody, PauseTaskBody,
} from './tasks.validators'

const handle = (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
  async (req: Request, res: Response, next: NextFunction) => {
    try { await fn(req, res) } catch (err) { next(err) }
  }

const userId = (req: Request) => req.user?.userId ?? null
const bodyOf = <T>(req: Request) => req.body as T

export const tasksController = {
  // ── Work order (planner) ────────────────────────────────────────────────
  board: handle(async (req, res) => success(res, await views.workOrderBoard(req.params.id))),
  pieces: handle(async (req, res) => success(res, await views.workOrderPieces(req.params.id))),
  resumeWorkOrder: handle(async (req, res) => success(res, await tasks.resumeWorkOrder(req.params.id), 'Work order resumed')),
  finishedGoods: handle(async (req, res) => {
    const body = bodyOf<{ qty?: number; storageLocation?: string | null; expectedMoved?: number }>(req)
    success(res, await tasks.moveToFinishedGoods(req.params.id, body), 'Moved to finished goods', 201)
  }),

  // ── Tasks (planner) ─────────────────────────────────────────────────────
  assign: handle(async (req, res) =>
    success(res, await tasks.assignTask(req.params.id, bodyOf<AssignTaskBody>(req), userId(req)), 'Task assigned')),
  split: handle(async (req, res) =>
    success(res, await tasks.splitTask(req.params.id, bodyOf<SplitTaskBody>(req), userId(req)), 'Task split', 201)),
  movePieces: handle(async (req, res) => {
    const { pieceIds, toTaskId } = bodyOf<{ pieceIds: string[]; toTaskId: string }>(req)
    success(res, await tasks.movePieces(req.params.id, { pieceIds, toTaskId }), 'Pieces moved')
  }),
  merge: handle(async (req, res) =>
    success(res, await tasks.mergeTasks(req.params.id, bodyOf<{ fromTaskId: string }>(req).fromTaskId), 'Tasks merged')),
  machineQueues: handle(async (req, res) =>
    success(res, await views.machineQueues((req.query as { machineType?: string }).machineType ?? null))),
  reorderQueue: handle(async (req, res) => {
    const { machineId, taskIds } = bodyOf<{ machineId: string; taskIds: string[] }>(req)
    success(res, await tasks.reorderMachineQueue(machineId, taskIds), 'Queue updated')
  }),

  // ── First-off (QC / supervisor) ─────────────────────────────────────────
  firstOffRequests: handle(async (_req, res) => success(res, await views.firstOffRequests())),
  decideFirstOff: handle(async (req, res) => {
    const { approved, note } = bodyOf<{ approved: boolean; note?: string | null }>(req)
    success(res, await tasks.decideFirstOff(req.params.id, userId(req), approved, note), approved ? 'First-off approved' : 'First-off rejected')
  }),
  overrideFirstOff: handle(async (req, res) =>
    success(res, await tasks.overrideFirstOff(req.params.id, userId(req), bodyOf<{ reason: string }>(req).reason), 'First-off overridden')),

  // ── Outsourcing ─────────────────────────────────────────────────────────
  send: handle(async (req, res) =>
    success(res, await tasks.sendToVendor(req.params.id, bodyOf<SendTaskBody>(req)), 'Sent to vendor')),
  receive: handle(async (req, res) =>
    success(res, await tasks.receiveFromVendor(req.params.id, userId(req), bodyOf<ReceiveTaskBody>(req)), 'Received from vendor')),

  // ── Operator ────────────────────────────────────────────────────────────
  myQueue: handle(async (req, res) => {
    const operatorId = await resolveListOperator(req)
    success(res, operatorId ? await views.myQueue(operatorId) : { machines: [], canTake: [] })
  }),
  taskDetail: handle(async (req, res) => success(res, await views.taskDetail(req.params.id))),
  take: handle(async (req, res) => {
    const body = bodyOf<{ operatorId?: string | null; machineId?: string | null }>(req)
    success(res, await tasks.takeTask(req.params.id, await resolveActor(req, body.operatorId), body.machineId), 'Task taken')
  }),
  start: handle(async (req, res) => {
    const body = bodyOf<{ operatorId?: string | null; machineId?: string | null }>(req)
    success(res, await tasks.startTask(req.params.id, await resolveActor(req, body.operatorId), body.machineId), 'Task started')
  }),
  pause: handle(async (req, res) => {
    const body = bodyOf<PauseTaskBody>(req)
    success(res, await tasks.pauseTask(req.params.id, await resolveActor(req, body.operatorId), body.reason, body.notes), 'Task paused')
  }),
  resume: handle(async (req, res) => {
    const body = bodyOf<{ operatorId?: string | null }>(req)
    success(res, await tasks.resumeTask(req.params.id, await resolveActor(req, body.operatorId)), 'Task resumed')
  }),
  complete: handle(async (req, res) => {
    const body = bodyOf<{ operatorId?: string | null; splitRemaining?: boolean }>(req)
    const result = await tasks.completeTask(req.params.id, await resolveActor(req, body.operatorId), { splitRemaining: body.splitRemaining })
    success(res, result, result.completed ? 'Task finished' : result.message ?? 'Pieces still to do')
  }),
  startPieces: handle(async (req, res) => {
    const body = bodyOf<{ operatorId?: string | null; pieceIds: string[] }>(req)
    success(res, await tasks.startTaskPieces(req.params.id, await resolveActor(req, body.operatorId), body.pieceIds), 'Pieces started')
  }),
  completePieces: handle(async (req, res) => {
    const body = bodyOf<CompletePiecesBody>(req)
    const actor = await resolveActor(req, body.operatorId)
    success(res, await tasks.completeTaskPieces(req.params.id, actor, body), 'Pieces recorded')
  }),
  requestFirstOff: handle(async (req, res) => {
    const body = bodyOf<{ operatorId?: string | null; pieceId: string }>(req)
    if (!body.pieceId) throw new AppError('Choose the first-off piece', 422)
    success(res, await tasks.requestFirstOff(req.params.id, await resolveActor(req, body.operatorId), body.pieceId), 'First-off requested')
  }),
  // Timers answer with the task's new timeline: the tablet shows it without loading the whole task again
  startActivity: handle(async (req, res) => {
    const body = bodyOf<TaskActivityBody>(req)
    const { taskChanged } = await tasks.startTaskActivity(req.params.id, await resolveActor(req, body.operatorId), body)
    success(res, { timeline: await views.taskTimeline(req.params.id), taskChanged }, 'Timer started')
  }),
  stopActivity: handle(async (req, res) => {
    const body = bodyOf<TaskStopActivityBody>(req)
    const { taskChanged } = await tasks.stopTaskActivity(req.params.id, await resolveActor(req, body.operatorId), body)
    success(res, { timeline: await views.taskTimeline(req.params.id), taskChanged }, 'Timer stopped')
  }),
}
