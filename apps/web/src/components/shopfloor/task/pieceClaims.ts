// Live "in use by …" for the pieces of a task: which pieces other operators have open right now (measuring /
// recording), refreshed by the 'piece-claims' socket event. The piece this tablet has open is claimed while open.
import { useEffect, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import api from '@/lib/api'
import { useLiveEvents } from '@/lib/live'
import { useAuth } from '@/hooks/useAuth'

type Claims = Record<string, { userId: string; name: string }>

const getClaims = (taskId: string): Promise<Claims> => api.get(`/shopfloor/tasks/${taskId}/claims`).then((r) => r.data)
const claim = (taskId: string, pieceId: string): Promise<{ ok: boolean; by?: string }> =>
  api.post(`/shopfloor/tasks/${taskId}/pieces/${pieceId}/claim`).then((r) => r.data)
const release = (taskId: string, pieceIds?: string[]) =>
  api.post(`/shopfloor/tasks/${taskId}/claims/release`, { pieceIds }).catch(() => undefined)

/** Pieces other operators have open: pieceId → their name */
export function usePieceClaims(taskId: string, enabled = true) {
  const qc = useQueryClient()
  const { user } = useAuth()
  const { data = {} } = useQuery({ queryKey: ['piece-claims', taskId], queryFn: () => getClaims(taskId), enabled, refetchInterval: enabled ? 30_000 : false })
  useLiveEvents(['piece-claims', 'task-pieces'], (_e, d) => {
    if (!enabled || (d.taskId && d.taskId !== taskId)) return
    void qc.invalidateQueries({ queryKey: ['piece-claims', taskId] })
    void qc.invalidateQueries({ queryKey: ['measure-sheet', taskId] })
  })
  const others: Record<string, string> = {}
  for (const [pid, c] of Object.entries(data)) if (c.userId !== user?.id) others[pid] = c.name
  return others
}

/**
 * Holds the piece open on this tablet (renewed every 20 s); released when another piece is opened or the screen
 * closes. onRefused: someone else had it first.
 */
export function useClaimPiece(taskId: string, pieceId: string | null | undefined, onRefused: (by: string) => void) {
  const refused = useRef(onRefused)
  refused.current = onRefused
  useEffect(() => {
    if (!pieceId) return
    let alive = true
    const take = () => claim(taskId, pieceId).then((r) => { if (alive && !r.ok) refused.current(r.by ?? 'another operator') }).catch(() => undefined)
    void take()
    const t = setInterval(() => { void take() }, 20_000)
    return () => { alive = false; clearInterval(t); void release(taskId, [pieceId]) }
  }, [taskId, pieceId])
}
