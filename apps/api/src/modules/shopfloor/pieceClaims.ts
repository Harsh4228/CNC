// "This piece is mine right now": an operator who opens a piece (measuring it, recording it) claims it for a short
// while; every other tablet sees "in use by …" live and cannot pick it, and the server refuses readings / results
// on it from anyone else. A claim lasts CLAIM_MS and the tablet renews it while the piece stays open; closing,
// switching piece or recording it releases it. Kept in memory: one API process, and a restart simply frees them.
import { AppError } from '@/middleware/errorHandler'
import { emitToRoom } from '@/sockets'
import { currentTenant } from '@/platform/context'

const CLAIM_MS = 45_000

interface Claim { taskId: string; userId: string; name: string; until: number }
// Per company (Constitution 3.1): piece ids are unique only inside one company's database
const claimsByCompany = new Map<string, Map<string, Claim>>()   // company → pieceId → claim
const companyClaims = () => {
  const slug = currentTenant().slug
  let claims = claimsByCompany.get(slug)
  if (!claims) { claims = new Map(); claimsByCompany.set(slug, claims) }
  return claims
}

const alive = (c: Claim | undefined) => !!c && c.until > Date.now()
const announceClaims = (taskId: string) => {
  emitToRoom('shopfloor', 'piece-claims', { taskId })
  emitToRoom('production', 'piece-claims', { taskId })
}

/** Claims (or renews) a piece; refused when someone else holds it */
export function claimPiece(taskId: string, pieceId: string, user: { userId: string; name: string }) {
  const claims = companyClaims()
  const c = claims.get(pieceId)
  if (alive(c) && c!.userId !== user.userId) return { ok: false as const, by: c!.name }
  const isNew = !alive(c)
  claims.set(pieceId, { taskId, userId: user.userId, name: user.name, until: Date.now() + CLAIM_MS })
  if (isNew) announceClaims(taskId)
  return { ok: true as const }
}

/** Frees the pieces this user holds (all of a task's when no piece is given) */
export function releasePieces(taskId: string, userId: string, pieceIds?: string[]) {
  const claims = companyClaims()
  let changed = false
  for (const [pid, c] of claims) {
    if (c.taskId === taskId && c.userId === userId && (!pieceIds || pieceIds.includes(pid))) { claims.delete(pid); changed = true }
  }
  if (changed) announceClaims(taskId)
}

/** The task's pieces held right now: pieceId → who */
export function claimsOf(taskId: string) {
  const out: Record<string, { userId: string; name: string }> = {}
  const claims = companyClaims()
  for (const [pid, c] of claims) {
    if (!alive(c)) { claims.delete(pid); continue }
    if (c.taskId === taskId) out[pid] = { userId: c.userId, name: c.name }
  }
  return out
}

/** Readings / results on pieces someone else holds are refused */
export function assertPiecesFree(pieceIds: string[], userId: string | null | undefined) {
  const claims = companyClaims()
  for (const pid of pieceIds) {
    const c = claims.get(pid)
    if (alive(c) && c!.userId !== userId) throw new AppError(`This piece is being worked on by ${c!.name} right now — pick another piece`, 409)
  }
}
