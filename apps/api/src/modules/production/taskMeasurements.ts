// Measuring pieces on the tablet: the operator types the readings of this setup's dimensions for any piece of the
// task (calculator style). Each value is judged against the limits (OK / NG) and stored like an uploaded report
// (piece_measurements, at this operation). The setting pieces — the trial batch, or the first-off piece — fill the
// observations of the task's setting approval report (F-QA-11), so QC sees the operator's readings there.
import { and, desc, eq, inArray } from 'drizzle-orm'
import { proveFromFirstOff } from '@/modules/engineering/ncProgramVersions'
import { db } from '@/config/database'
import { currentTenant } from '@/platform/context'
import { drawingDimensions, employees, jobCards, lotTasks, pieceMeasurements, pieceOperations, productionPieces, settingApprovals, settingProductParams, users, workOrders } from '@/db/schema'
import { writeAudit } from '@/services/auditLog'
import { FIRST_OFF_CLEARED } from './taskRules'
import { AppError } from '@/middleware/errorHandler'
import { limitsOf, saveMeasurements } from '@/modules/quality/pieceMeasurements'
import { itemDrawingDimensions, stepDimensions } from '@/modules/quality/itemDimensions'
import type { Db } from '@/modules/engineering/drawingLinks'
import { announce, lockTask } from './taskEngine'
import { assertPiecesFree } from '@/modules/shopfloor/pieceClaims'

const MIN_OBS = 5

type DimRow = typeof drawingDimensions.$inferSelect
/**
 * A setup's dimensions barely ever change while it runs: kept for a minute per routing step / item, so every tap on
 * the measuring screen does not reload them (each database round trip costs ~70 ms on the hosted database).
 */
const DIM_CACHE_MS = 60_000
const dimCache = new Map<string, { at: number; rows: Promise<DimRow[]> }>()

const loadDims = (routingOperationId: string | null, itemId: string): Promise<DimRow[]> => {
  // Keyed by company (ids are unique only inside one company's database); old entries are dropped so it never grows
  const key = `${currentTenant().slug}|${routingOperationId ?? '-'}|${itemId}`
  const now = Date.now()
  const hit = dimCache.get(key)
  if (hit && now - hit.at < DIM_CACHE_MS) return hit.rows
  for (const [k, v] of dimCache) if (now - v.at >= DIM_CACHE_MS) dimCache.delete(k)
  const rows = (async () => {
    let ids = routingOperationId ? (await stepDimensions(routingOperationId)).map(d => d.id) : []
    if (!ids.length) ids = (await itemDrawingDimensions(itemId)).dims.map(d => d.id)
    const list = ids.length ? await db.select().from(drawingDimensions).where(inArray(drawingDimensions.id, ids)) : []
    const order = new Map(ids.map((id, i) => [id, i]))
    return list.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
  })()
  rows.catch(() => dimCache.delete(key))
  dimCache.set(key, { at: Date.now(), rows })
  return rows
}

const taskRow = async (conn: Db, taskId: string) => {
  const [t] = await conn.select({
    id: lotTasks.id, woId: lotTasks.woId, jobCardId: lotTasks.jobCardId, trialQty: lotTasks.trialQty, firstOffPieceId: lotTasks.firstOffPieceId,
    settingApprovalId: lotTasks.settingApprovalId, routingOperationId: jobCards.routingOperationId, itemId: workOrders.itemId,
  }).from(lotTasks).innerJoin(jobCards, eq(lotTasks.jobCardId, jobCards.id)).innerJoin(workOrders, eq(lotTasks.woId, workOrders.id))
    .where(eq(lotTasks.id, taskId)).limit(1)
  if (!t) throw new AppError('Task not found', 404)
  return t
}

/** The dimensions measured at this task's setup: the step's (as in the routing), else every drawing dimension */
async function dimensionsOfTask(conn: Db, taskId: string) {
  const task = await taskRow(conn, taskId)
  return { task, dims: await loadDims(task.routingOperationId, task.itemId) }
}

/** Setting pieces of the task: the trial batch (its first pieces), else the first-off piece */
async function settingPieceIds(conn: Db, task: { id: string; trialQty: number; firstOffPieceId: string | null; settingApprovalId: string | null }) {
  if (task.settingApprovalId) {
    const [sa] = await conn.select({ ids: settingApprovals.trialPieceIds }).from(settingApprovals).where(eq(settingApprovals.id, task.settingApprovalId)).limit(1)
    if (sa?.ids?.length) return sa.ids
  }
  if (task.trialQty > 0) {
    const rows = await conn.select({ pieceId: pieceOperations.pieceId, pieceNo: productionPieces.pieceNo }).from(pieceOperations)
      .innerJoin(productionPieces, eq(pieceOperations.pieceId, productionPieces.id))
      .where(eq(pieceOperations.taskId, task.id))
    return rows.sort((a, b) => a.pieceNo - b.pieceNo).slice(0, task.trialQty).map(r => r.pieceId)
  }
  return task.firstOffPieceId ? [task.firstOffPieceId] : []
}

/** What the measuring screen needs: the dimensions with limits, the readings so far, which pieces are setting pieces */
export async function taskMeasureSheet(taskId: string) {
  const task = await taskRow(db, taskId)
  // Everything else at once (one round trip each, side by side)
  const [dims, pieces, readings, settingIds] = await Promise.all([
    loadDims(task.routingOperationId, task.itemId),
    db.select({ id: productionPieces.id, pieceNo: productionPieces.pieceNo, serialNo: productionPieces.serialNo })
      .from(pieceOperations).innerJoin(productionPieces, eq(pieceOperations.pieceId, productionPieces.id))
      .where(eq(pieceOperations.taskId, taskId)),
    db.select({ pieceId: pieceMeasurements.pieceId, dimensionId: pieceMeasurements.dimensionId, measured: pieceMeasurements.measured,
      measuredText: pieceMeasurements.measuredText, result: pieceMeasurements.result, measuredAt: pieceMeasurements.measuredAt,
      by: employees.name, username: users.username })
      .from(pieceMeasurements)
      .innerJoin(pieceOperations, and(eq(pieceOperations.pieceId, pieceMeasurements.pieceId), eq(pieceOperations.taskId, taskId)))
      .leftJoin(users, eq(pieceMeasurements.measuredBy, users.id)).leftJoin(employees, eq(users.employeeId, employees.id))
      .where(eq(pieceMeasurements.jobCardId, task.jobCardId)),
    settingPieceIds(db, task),
  ])
  pieces.sort((a, b) => a.pieceNo - b.pieceNo)
  const lastOf = (pieceId: string) => readings.filter(r => r.pieceId === pieceId).sort((a, b) => b.measuredAt.getTime() - a.measuredAt.getTime())[0]
  const setting = new Set(settingIds)
  return {
    dimensions: dims.map(d => {
      const { lower, upper, nominal } = limitsOf(d)
      return {
        id: d.id, balloonNo: d.balloonNo, name: d.dimensionName, feature: d.featureDescription, nominal, lower, upper,
        tolerance: d.toleranceText, unit: d.unit ?? 'mm', instrument: d.measuringInstrument,
      }
    }),
    pieces: pieces.map(p => ({
      id: p.id, pieceNo: p.pieceNo, serialNo: p.serialNo, setting: setting.has(p.id),
      /** Last saved readings of this piece here: when and by whom (two people never overwrite each other unseen) */
      measuredAt: lastOf(p.id)?.measuredAt ?? null, measuredBy: lastOf(p.id) ? lastOf(p.id)!.by ?? lastOf(p.id)!.username : null,
      readings: Object.fromEntries(readings.filter(r => r.pieceId === p.id && r.dimensionId).map(r => [r.dimensionId!, {
        value: r.measured != null ? Number(r.measured) : null, text: r.measuredText, result: r.result,
      }])),
    })),
  }
}

/** Saves the readings of one piece; the setting approval of the task takes the setting pieces' readings. */
export async function saveTaskMeasurements(
  taskId: string, pieceId: string, rows: { dimensionId: string; measured?: number | null; measuredText?: string | null }[], userId: string,
  /** The piece's last save the screen showed (null = none): someone else saving in between is refused */
  expectedMeasuredAt?: string | null,
) {
  assertPiecesFree([pieceId], userId)
  const task = await taskRow(db, taskId)
  const [dims, lastRows, hereRows, userRows, settingIds] = await Promise.all([
    loadDims(task.routingOperationId, task.itemId),
    db.select({ at: pieceMeasurements.measuredAt, by: employees.name, username: users.username, measuredBy: pieceMeasurements.measuredBy })
      .from(pieceMeasurements).leftJoin(users, eq(pieceMeasurements.measuredBy, users.id)).leftJoin(employees, eq(users.employeeId, employees.id))
      .where(and(eq(pieceMeasurements.jobCardId, task.jobCardId), eq(pieceMeasurements.pieceId, pieceId)))
      .orderBy(desc(pieceMeasurements.measuredAt)).limit(1),
    db.select({ id: pieceOperations.id }).from(pieceOperations)
      .where(and(eq(pieceOperations.taskId, taskId), eq(pieceOperations.pieceId, pieceId))).limit(1),
    db.select({ employeeId: users.employeeId }).from(users).where(eq(users.id, userId)).limit(1),
    settingPieceIds(db, task),
  ])
  if (expectedMeasuredAt !== undefined) {
    const [last] = lastRows
    const seen = expectedMeasuredAt ? new Date(expectedMeasuredAt).getTime() : null
    if (last && (seen === null || last.at.getTime() > seen + 999) && last.measuredBy !== userId) {
      const who = last.by ?? last.username ?? 'someone'
      throw new AppError(`This piece was just measured by ${who} at ${last.at.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })} — check their readings before saving yours`, 409)
    }
  }
  if (!hereRows[0]) throw new AppError('This piece is not part of the task', 404)
  const known = new Set(dims.map(d => d.id))
  const valid = rows.filter(r => known.has(r.dimensionId) && (r.measured != null || r.measuredText))
  if (!valid.length) throw new AppError('Enter at least one reading', 422)
  const [u] = userRows
  const setting = settingIds.includes(pieceId)
  const saved = await saveMeasurements(valid.map(r => ({ ...r, pieceId })), dims, {
    jobCardId: task.jobCardId, userId, employeeId: u?.employeeId ?? null, source: 'MANUAL', inspectionType: setting ? 'FIRST_PIECE' : 'PATROL',
  })
  if (setting && task.settingApprovalId) await syncSettingObservations(db, task.id)
  // Judged values of this piece, for the screen
  const now = await db.select({ dimensionId: pieceMeasurements.dimensionId, result: pieceMeasurements.result }).from(pieceMeasurements)
    .where(and(eq(pieceMeasurements.jobCardId, task.jobCardId), eq(pieceMeasurements.pieceId, pieceId)))
  const ng = now.filter(r => r.result === 'NG').map(r => dims.find(d => d.id === r.dimensionId)).filter(Boolean)
  announce('task-pieces', { taskId, woId: task.woId })
  return {
    ...saved, setting,
    result: ng.length ? 'NG' as const : 'OK' as const,
    /** Out of limits, for the reject reason */
    outOfLimits: ng.map(d => `${d!.balloonNo ? `#${d!.balloonNo} ` : ''}${d!.dimensionName}`),
  }
}

/**
 * The task's setting approval report takes the readings of its setting pieces: observation 1 = the first setting
 * piece, 2 = the second… matched to each characteristic by balloon no. (the report's "#3 Ø25 …"), else by name.
 */
export async function syncSettingObservations(conn: Db, taskId: string) {
  const [task] = await conn.select({ id: lotTasks.id, jobCardId: lotTasks.jobCardId, trialQty: lotTasks.trialQty, firstOffPieceId: lotTasks.firstOffPieceId, settingApprovalId: lotTasks.settingApprovalId })
    .from(lotTasks).where(eq(lotTasks.id, taskId)).limit(1)
  if (!task?.settingApprovalId) return
  const pieceIds = await settingPieceIds(conn, task)
  if (!pieceIds.length) return
  const readings = await conn.select({ pieceId: pieceMeasurements.pieceId, balloonNo: pieceMeasurements.balloonNo, characteristic: pieceMeasurements.characteristic, measured: pieceMeasurements.measured })
    .from(pieceMeasurements).where(and(eq(pieceMeasurements.jobCardId, task.jobCardId), inArray(pieceMeasurements.pieceId, pieceIds)))
  if (!readings.length) return
  const params = await conn.select().from(settingProductParams).where(eq(settingProductParams.settingApprovalId, task.settingApprovalId))
  for (const p of params) {
    const text = p.productCharacteristic ?? ''
    const balloon = /^#(\S+)/.exec(text)?.[1] ?? null
    const name = text.replace(/^#\S+\s*/, '').split(' — ')[0].trim().toLowerCase()
    const obs = [...(p.observations ?? [])]
    while (obs.length < Math.max(MIN_OBS, pieceIds.length)) obs.push(null)
    let changed = false
    pieceIds.forEach((pid, j) => {
      const r = readings.find(x => x.pieceId === pid && (balloon ? x.balloonNo === balloon : x.characteristic.trim().toLowerCase() === name))
      if (r?.measured != null && obs[j] !== Number(r.measured)) { obs[j] = Number(r.measured); changed = true }
    })
    if (changed) await conn.update(settingProductParams).set({ observations: obs }).where(eq(settingProductParams.id, p.id))
  }
}

/**
 * A setter / programmer (permission shopfloor.approve_own_setup) passes the setup himself — no QC wait: every setting
 * piece is measured on every dimension of the setup and all readings are inside the limits. The task's setting
 * approval report (if any) is marked approved by him.
 */
export async function selfApproveSetup(taskId: string, userId: string, pieceId?: string | null) {
  const { task: t, dims } = await dimensionsOfTask(db, taskId)
  let pieceIds = await settingPieceIds(db, t)
  if (!pieceIds.length && pieceId) pieceIds = [pieceId]
  if (!pieceIds.length) throw new AppError('Make the first piece and measure it first', 409)
  const readings = await db.select({ pieceId: pieceMeasurements.pieceId, dimensionId: pieceMeasurements.dimensionId, result: pieceMeasurements.result })
    .from(pieceMeasurements).where(and(eq(pieceMeasurements.jobCardId, t.jobCardId), inArray(pieceMeasurements.pieceId, pieceIds)))
  const nos = new Map((await db.select({ id: productionPieces.id, no: productionPieces.pieceNo }).from(productionPieces)
    .where(inArray(productionPieces.id, pieceIds))).map(r => [r.id, r.no]))
  for (const pid of pieceIds) {
    const mine = readings.filter(r => r.pieceId === pid)
    const missing = dims.filter(d => !mine.some(r => r.dimensionId === d.id))
    if (missing.length) throw new AppError(`Measure piece ${nos.get(pid) ?? ''} first — ${missing.length} of ${dims.length} dimension(s) not measured`, 409)
    if (mine.some(r => r.result === 'NG')) throw new AppError(`Piece ${nos.get(pid) ?? ''} has readings out of limits — correct the setup, or reject the piece`, 409)
  }
  const [u] = await db.select({ employeeId: users.employeeId, name: employees.name, username: users.username }).from(users)
    .leftJoin(employees, eq(users.employeeId, employees.id)).where(eq(users.id, userId)).limit(1)
  const who = u?.name ?? u?.username ?? 'setter'
  const result = await db.transaction(async (tx) => {
    const { task } = await lockTask(tx, taskId, 'changed')
    if (FIRST_OFF_CLEARED.includes(task.firstOffStatus)) throw new AppError(`The setting of ${task.taskNo} is already approved`, 409)
    const now = new Date()
    const note = `Approved by ${who} (setter) — ${pieceIds.length} piece(s) measured, all in limits`
    await tx.update(lotTasks).set({
      firstOffStatus: 'APPROVED', firstOffBy: userId, firstOffAt: now, firstOffNote: note,
      firstOffPieceId: task.firstOffPieceId ?? pieceIds[0], updatedAt: now,
    }).where(eq(lotTasks.id, task.id))
    if (task.settingApprovalId) {
      await tx.update(settingApprovals).set({
        status: 'QUALITY_APPROVED', inspectorId: u?.employeeId ?? null, inspectorUserId: userId, inspectorApprovedAt: now,
        qualityId: u?.employeeId ?? null, qualityUserId: userId, qualityApprovedAt: now,
      }).where(and(eq(settingApprovals.id, task.settingApprovalId), inArray(settingApprovals.status, ['PENDING', 'INSPECTOR_APPROVED'])))
      await syncSettingObservations(tx, task.id)
    }
    // The run of an NC program sent for prove-out: this approval (all trial pieces measured in limits) proves it
    await proveFromFirstOff(tx, task.id, userId)
    await writeAudit(tx, {
      userId, action: 'SETUP_SELF_APPROVED', entityType: 'lot_task', entityId: task.id,
      oldValues: { taskNo: task.taskNo, firstOffStatus: task.firstOffStatus }, newValues: { firstOffStatus: 'APPROVED', note },
    })
    return { id: task.id, taskNo: task.taskNo, woId: task.woId, machineId: task.machineId, note }
  })
  announce('first-off-decided', { taskId, woId: result.woId, machineId: result.machineId, status: 'APPROVED' })
  return { id: result.id, taskNo: result.taskNo, note: result.note }
}
