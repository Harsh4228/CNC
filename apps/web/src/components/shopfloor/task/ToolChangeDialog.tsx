// Job screen → Corner change / Insert change / Tool change. Big tablet buttons: pick the tool (pocket), then the insert
// seat (a tool can hold several inserts), then one tap. The server keeps each seat's corners and takes new inserts /
// tools off the tool crib stock (api: shopfloor/toolChanges.ts).
//   Corner: next corner; after the last corner the insert is finished and a new one from stock goes on (corner 1)
//   Insert: changed now (damaged / broken) — the old one's used corners stay in its history; a new one from stock
//   Tool:   a new tool from stock
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Modal } from '@/components/shared/Modal'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { toast } from '@/components/ui/use-toast'
import { shopfloorApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import { errMsg } from './taskUi'

export type ToolChangeType = 'CORNER' | 'INSERT' | 'TOOL'

interface Seat { seatNo: number; insertId: string | null; insertCode: string | null; cornersTotal: number; cornersUsed: number; known: boolean }
interface Line {
  toolId: string; toolCode: string; toolName: string; toolStock: number; toolWears: boolean; pocket: string
  /** The tool code on the machine now (one code = one tool) */
  fitted?: { id: string; code: string; name: string; size: string | null } | null
  insert: { id: string; code: string; name: string; corners: number; stock: number } | null
  seats: Seat[]
}

interface StoreTool { id: string; code: string; name: string; size: string | null; toolType: string | null }
const REASONS = ['Worn', 'Broken', 'Chipped', 'Bad finish', 'Size out', 'Other']
const TITLE: Record<ToolChangeType, string> = { CORNER: 'Corner change', INSERT: 'Insert change', TOOL: 'Tool change' }
const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `tc-${Date.now()}-${Math.random().toString(36).slice(2)}`)

/** ●●○○ — the corners of an insert: used ones filled, the one cutting now ringed */
function Corners({ used, total }: { used: number; total: number }) {
  return (
    <span className="inline-flex gap-1" aria-label={`Corner ${used} of ${total}`}>
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className={cn('h-3 w-3 rounded-full border-2',
          i < used - 1 ? 'border-slate-400 bg-slate-400' : i === used - 1 ? 'border-emerald-600 bg-emerald-500' : 'border-slate-300 bg-white')} />
      ))}
    </span>
  )
}

export function ToolChangeDialog({ open, onOpenChange, taskId, type }: { open: boolean; onOpenChange: (o: boolean) => void; taskId: string; type: ToolChangeType }) {
  const qc = useQueryClient()
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['tool-seats', taskId],
    queryFn: () => shopfloorApi.getToolSeats(taskId) as Promise<{ machine: string | null; lines: Line[]; storeTools?: StoreTool[] }>,
    enabled: open,
  })
  const [lineKey, setLineKey] = useState<string | null>(null)
  const [seatNo, setSeatNo] = useState<number | null>(null)
  const [newToolId, setNewToolId] = useState<string | null>(null)
  const [key, setKey] = useState(newKey)
  useEffect(() => { if (open) { setLineKey(null); setSeatNo(null); setNewToolId(null); setKey(newKey()) } }, [open, type])

  // Corner / insert change need a tool with an insert; tool change any tool
  const lines = (data?.lines ?? []).filter((l) => (type === 'TOOL' ? true : !!l.insert))
  const keyOf = (l: Line) => `${l.toolId}|${l.pocket}`
  const line = lines.find((l) => keyOf(l) === lineKey) ?? (lines.length === 1 ? lines[0] : undefined)
  const seat = line?.seats.find((s) => s.seatNo === seatNo) ?? (line && line.seats.length === 1 ? line.seats[0] : undefined)

  const save = useMutation({
    mutationFn: (reason: string | null) => shopfloorApi.recordToolEvent(taskId, {
      type, toolId: line!.toolId, pocket: line!.pocket || null, seatNo: seat?.seatNo, reason, ...(type === 'TOOL' ? { newToolId } : {}),
    }, key),
    onSuccess: (r: { message: string; stock?: { code: string; left: number; fromCrib: number } }) => {
      toast({
        title: r.message,
        description: r.stock ? (r.stock.left >= 0 ? `${r.stock.code}: 1 used, ${r.stock.left} left` : `${r.stock.code}: 1 used (stock ${r.stock.left} — not entered yet)`) : undefined,
      })
      void qc.invalidateQueries({ queryKey: ['tool-seats', taskId] })
      void qc.invalidateQueries({ queryKey: ['task-tooling', taskId] })
      onOpenChange(false)
    },
    onError: (e) => { setKey(newKey()); toast({ title: `Could not save the ${TITLE[type].toLowerCase()}`, description: errMsg(e), variant: 'destructive' }) },
  })

  const lastCorner = seat ? seat.cornersUsed >= seat.cornersTotal : false
  return (
    <Modal open={open} onOpenChange={(o) => { if (!save.isPending) onOpenChange(o) }} title={TITLE[type]}
      description={data?.machine ? `On ${data.machine}` : undefined} size="lg">
      {isLoading ? <MachineLoader size="sm" /> : isError ? (
        <div className="flex items-center justify-between rounded-xl border border-red-300 p-3 text-sm text-red-700">
          Could not load the tools.<button type="button" className="rounded-lg border px-3 py-2 font-semibold" onClick={() => void refetch()}>Retry</button>
        </div>
      ) : !lines.length ? (
        <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
          {type === 'TOOL' ? 'No tools on this setup in its routing.' : 'No tool with an insert on this setup in its routing.'}
        </p>
      ) : (
        <div className="space-y-4">
          {/* 1 · the tool */}
          <div>
            <p className="mb-1.5 text-sm font-semibold">Which tool?</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {lines.map((l) => {
                const on = line && keyOf(line) === keyOf(l)
                return (
                  <button key={keyOf(l)} type="button" onClick={() => { setLineKey(keyOf(l)); setSeatNo(null) }}
                    className={cn('rounded-xl border-2 p-2 text-left', on ? 'border-primary bg-primary/5' : 'border-border hover:border-muted-foreground')}>
                    <p className="text-xs font-bold text-muted-foreground">{l.pocket || 'Pocket —'}</p>
                    <p className="truncate font-bold">{type === 'TOOL' ? (l.fitted?.code ?? l.toolCode) : l.toolCode}</p>
                    <p className="truncate text-xs text-muted-foreground">{type === 'TOOL' ? [l.fitted?.name ?? l.toolName, l.fitted?.size].filter(Boolean).join(' · ') : `${l.insert?.code} · ${l.seats.length} insert${l.seats.length === 1 ? '' : 's'}`}</p>
                  </button>
                )
              })}
            </div>
          </div>

          {/* 2 · the insert seat */}
          {type !== 'TOOL' && line && (
            <div>
              <p className="mb-1.5 text-sm font-semibold">Which insert?</p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {line.seats.map((s) => {
                  const on = seat?.seatNo === s.seatNo
                  return (
                    <button key={s.seatNo} type="button" onClick={() => setSeatNo(s.seatNo)}
                      className={cn('rounded-xl border-2 p-2 text-left', on ? 'border-primary bg-primary/5' : 'border-border hover:border-muted-foreground')}>
                      <p className="text-xs font-bold text-muted-foreground">Insert {s.seatNo}</p>
                      <p className="truncate text-sm font-semibold">{s.insertCode}</p>
                      <div className="mt-1 flex items-center gap-1.5"><Corners used={s.cornersUsed} total={s.cornersTotal} /><span className="text-xs tabular-nums">{s.cornersUsed}/{s.cornersTotal}</span></div>
                    </button>
                  )
                })}
              </div>
              {line.insert && <p className="mt-1 text-xs text-muted-foreground">{line.insert.code}: {line.insert.stock} in stock</p>}
            </div>
          )}

          {/* 2 · tool change: the new tool code that goes on (the one on the machine is rejected) */}
          {type === 'TOOL' && line && (() => {
            const ref = line.fitted ?? { name: line.toolName, size: null as string | null }
            const same = (t: StoreTool) => t.name === ref.name && (t.size ?? '') === (ref.size ?? '')
            const list = [...(data?.storeTools ?? [])].sort((a, b) => Number(same(b)) - Number(same(a)) || a.code.localeCompare(b.code))
            return (
              <div>
                <p className="mb-1.5 text-sm font-semibold">New tool <span className="font-normal text-muted-foreground">— {line.fitted?.code ?? line.toolCode} will be rejected</span></p>
                {!list.length ? <p className="rounded-xl border border-dashed p-3 text-sm text-muted-foreground">No tool in the store — the change is still saved.</p> : (
                  <div className="grid max-h-48 grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3">
                    {list.slice(0, 60).map((t) => (
                      <button key={t.id} type="button" onClick={() => setNewToolId(newToolId === t.id ? null : t.id)}
                        className={cn('rounded-xl border-2 p-2 text-left', newToolId === t.id ? 'border-primary bg-primary/10' : same(t) ? 'border-green-400 bg-green-50' : 'border-border')}>
                        <p className="truncate font-bold">{t.code}</p>
                        <p className="truncate text-xs text-muted-foreground">{[t.name, t.size].filter(Boolean).join(' · ')}</p>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )
          })()}

          {/* 3 · one tap */}
          {line && (type === 'TOOL' || seat) && (
            type === 'CORNER' ? (
              <button type="button" disabled={save.isPending} onClick={() => save.mutate(null)}
                className={cn('flex h-16 w-full flex-col items-center justify-center rounded-2xl text-lg font-black text-white disabled:opacity-50', lastCorner ? 'bg-amber-600' : 'bg-emerald-600')}>
                {save.isPending ? 'Saving…' : lastCorner ? 'All corners used — fit a new insert' : `Turn to corner ${seat!.cornersUsed + 1} of ${seat!.cornersTotal}`}
                {lastCorner && <span className="text-xs font-semibold opacity-90">1 insert from stock</span>}
              </button>
            ) : (
              <div>
                <p className="mb-1.5 text-sm font-semibold">Why? <span className="font-normal text-muted-foreground">(tap = saved{type === 'TOOL' ? ', old tool rejected' : ', 1 insert used'})</span></p>
                <div className="grid grid-cols-3 gap-2">
                  {REASONS.map((r) => (
                    <button key={r} type="button" disabled={save.isPending} onClick={() => save.mutate(r)}
                      className="h-14 rounded-xl bg-red-600 px-2 text-sm font-bold text-white hover:bg-red-700 disabled:opacity-50">
                      {save.isPending && save.variables === r ? 'Saving…' : r}
                    </button>
                  ))}
                </div>
                {type === 'INSERT' && seat && <p className="mt-1.5 text-xs text-muted-foreground">The insert now on it has used {seat.cornersUsed} of {seat.cornersTotal} corners — they stay in its history.</p>}
              </div>
            )
          )}
        </div>
      )}
    </Modal>
  )
}
