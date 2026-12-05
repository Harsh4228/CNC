// HTTP handlers for task-based production (docs/production-tasks.md §3, §4).
//
//   Planner: work order board / pieces, resume, finished goods; assign / split / move pieces / merge tasks, machine
//            queue order. QC decides the first-off; a supervisor may override it. Outsourced steps: send pieces to
//            the vendor, receive them back OK / rejected.
//   Operator: take / start / pause / resume / finish a task, start and finish pieces (OK / rejected / rework),
//             activity timers, first-off request.
//
// Planner handlers act as the logged-in user; shop-floor handlers resolve the operator like the job-card flow
// (operators are themselves, supervisors may pass operatorId). Every write runs in ONE transaction that locks the
// work order and then the task(s) — the locks, piece states, timers and totals are in ../taskEngine.ts.
// Shared bits of the task handlers: request helpers and the action input shapes.
import { Request, Response, NextFunction, RequestHandler } from 'express'
import { count } from 'drizzle-orm'
import { type ActivityType } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'

export const handle = (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
  async (req: Request, res: Response, next: NextFunction) => {
    try { await fn(req, res) } catch (err) { next(err) }
  }

export const userIdOf = (req: Request) => req.user?.userId ?? null
export const bodyOf = <T>(req: Request) => req.body as T

/** In-house / outside work is never put on a machine */
export const noMachine = (op: { workType?: string | null }, taskNo: string) =>
  new AppError(`${taskNo} is ${op.workType === 'OUTSIDE' ? 'outside work (a vendor does it)' : 'in-house work without a machine'} — it is not put on a machine`, 400)

export interface AssignInput { machineId?: string | null; operatorId?: string | null; queueRank?: number | null }

/** expectedPieceCount: pieces in the task as the planner saw them (its planned qty) — a retried split is refused */
export interface SplitInput { pieceIds?: string[]; count?: number; machineId?: string | null; operatorId?: string | null; expectedPieceCount?: number | null }

export interface PieceResultInput { pieceIds: string[]; result: 'OK' | 'REJECTED' | 'REWORK'; reason?: string | null; notes?: string | null; startFirst?: boolean }

/** clientAt: when the operator tapped (tapTime); clientId: the browser tab, echoed in the live event so it skips its own */
export interface TimerTap { clientAt?: Date | null; clientId?: string | null }
export interface TaskActivityInput extends TimerTap { activity: ActivityType; label?: string | null; pieceId?: string | null; notes?: string | null }

export interface SendInput {
  pieceIds?: string[]; vendorId?: string | null; challanNo?: string; expectedReturn?: Date | null; vehicleNo?: string
  process?: string | null; valuePerPiece?: number; transporter?: string | null; transporterId?: string | null; lrNo?: string | null; distanceKm?: number; notes?: string | null
  transportName?: string | null; loadingName?: string | null; loadingTime?: string | null
}

export interface ReceiveInput { okPieceIds: string[]; rejectedPieceIds: string[]; reason?: string | null }
