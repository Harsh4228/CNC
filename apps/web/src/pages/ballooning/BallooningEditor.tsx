/**
 * One drawing's balloons: the drawing on the left, the list on the right. Numbers, values, places, new and removed
 * balloons are all kept on the screen until Save (Discard throws them away). Typing a number in use moves the
 * others along; removing a balloon closes its gap. A dimension can be typed in first and put on the drawing later,
 * and the balloons' colour and size can be chosen for all of them or one.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useBlocker, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Download, Plus, Save, ScanSearch, Sparkles, Trash2, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import { AiProgress } from '@/components/shared/AiProgress'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { PageHeader } from '@/components/shared/PageHeader'
import { tabNavigation, useIsActiveTab } from '@/components/shared/tabsCore'
import { useAuth } from '@/hooks/useAuth'
import { useDropPick } from '@/hooks/useDropPick'
import { usePermissions } from '@/hooks/usePermissions'
import { ballooningApi, runAiJob, type BalloonDimension, type BalloonSave, type PlaceCheck } from '@/lib/api'
import { besideClick, byNumber, commonStyle, fromControl, movedWith, moveNumber, nextNumber, removeRow, resized } from '@/lib/ballooning'
import { apiMessage } from '@/lib/errors'
import { BalloonStyleBar } from './BalloonStyleBar'
import { BalloonedDrawing, type PlaceFlag } from '@/pages/master/dimensions/BalloonedDrawing'
import { DIMENSION_TYPES } from '@/pages/master/dimensions/dimensionParts'
import { confirmAction } from '@/lib/confirmAction'

type Row = BalloonSave['rows'][number] & { key: string }
interface Draft { rows: Row[]; deletes: string[] }

const toRow = (d: BalloonDimension): Row => ({
  key: d.id, id: d.id, balloonNo: d.balloonNo, page: d.balloonPage,
  x: d.balloonX == null ? null : Number(d.balloonX), y: d.balloonY == null ? null : Number(d.balloonY),
  anchorX: d.anchorX == null ? null : Number(d.anchorX), anchorY: d.anchorY == null ? null : Number(d.anchorY),
  balloonColor: d.balloonColor, balloonSize: d.balloonSize,
  markW: d.markW == null ? null : Number(d.markW), markH: d.markH == null ? null : Number(d.markH),
  dimensionName: d.dimensionName, dimensionType: d.dimensionType, nominalValue: d.nominalValue,
  tolerancePlus: d.tolerancePlus, toleranceMinus: d.toleranceMinus,
})

export default function BallooningEditor() {
  const { revId = '' } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const qc = useQueryClient()
  const { user } = useAuth()
  const canEdit = usePermissions().can('ballooning.edit')
  const [draft, setDraft] = useState<Draft | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [locate, setLocate] = useState(0)
  useDropPick(picked, () => setPicked(null))
  const [elapsed, setElapsed] = useState(0)
  /** Balloons the check found at the wrong spot (by dimension id); gone once moved, kept or the drawing is read again */
  const [flags, setFlags] = useState<Record<string, PlaceFlag>>({})
  const unflag = (key: string) => setFlags(f => { if (!(key in f)) return f; const { [key]: _gone, ...rest } = f; return rest })
  const newKey = useRef(0)

  const queryKey = ['ballooning', revId]
  const { data, isLoading, error } = useQuery({ queryKey, queryFn: () => ballooningApi.open(revId), retry: false })
  const stored = useMemo(() => (data?.dimensions ?? []).map(toRow), [data])
  const rows = useMemo(() => [...(draft?.rows ?? stored)].sort(byNumber), [draft, stored])
  const dirty = draft !== null
  const editable = canEdit && !!data && !data.drawing.approvedAt

  const change = (fn: (d: Draft) => Draft) => setDraft(d => fn(d ?? { rows: stored, deletes: [] }))
  const setRow = (key: string, patch: Partial<Row>) => change(d => ({ ...d, rows: d.rows.map(r => r.key === key ? { ...r, ...patch } : r) }))
  const pick = (key: string) => {
    setPicked(key)
    requestAnimationFrame(() => document.getElementById(`balloon-row-${key}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
  }
  /** A row clicked: show it on the drawing. From one of its boxes, without moving the page. */
  const show = (key: string, from: EventTarget) => {
    setPicked(key)
    if (!fromControl(from)) setLocate(n => n + 1)
  }
  /** A new row, on the drawing where it was clicked — or, typed in by hand, not on it yet */
  const addRow = (spot?: { page: number; x: number; y: number }) => {
    const key = `new-${++newKey.current}`
    change(d => {
      const style = commonStyle(d.rows)
      return { ...d, rows: [...d.rows, {
        key, balloonNo: nextNumber(d.rows), ...(spot ? { page: spot.page, ...besideClick(spot.x, spot.y, style.balloonSize) } : { page: null, x: null, y: null }),
        ...style, dimensionName: '', dimensionType: 'LENGTH', nominalValue: null, tolerancePlus: null, toleranceMinus: null,
      }] }
    })
    pick(key)
  }
  const refresh = () => {
    qc.invalidateQueries({ queryKey })
    qc.invalidateQueries({ queryKey: ['ballooning-list'] })
    qc.invalidateQueries({ queryKey: ['item-dimensions', revId] })
    qc.invalidateQueries({ queryKey: ['drawing-extraction', revId] })
  }

  const save = useMutation({
    mutationFn: (d: Draft) => ballooningApi.save(revId, {
      rows: d.rows.map(({ key: _key, ...r }) => ({
        ...r, nominalValue: r.nominalValue?.trim() || null, tolerancePlus: r.tolerancePlus?.trim() || null, toleranceMinus: r.toleranceMinus?.trim() || null,
      })),
      deletes: d.deletes,
    }),
    onSuccess: (saved) => {
      qc.setQueryData(queryKey, saved)
      setDraft(null)
      setPicked(null)
      refresh()
      toast({ title: 'Saved' })
    },
    onError: (e) => toast({ title: 'Not saved', description: apiMessage(e), variant: 'destructive' }),
  })
  const read = useMutation({
    mutationFn: () => { setElapsed(0); return runAiJob(() => ballooningApi.read(revId), setElapsed, '/ballooning/jobs') },
    onSuccess: async () => {
      setFlags({})
      refresh()
      // A reading can finish with nothing found: say that, not "ballooned"
      const found = (await ballooningApi.open(revId).catch(() => null))?.dimensions.length
      toast(found === 0
        ? { title: 'No dimensions found', description: 'Nothing could be read from this drawing. Press "Add balloon" and click on each dimension.', variant: 'destructive' }
        : { title: 'Drawing read and ballooned', description: 'Check every balloon against the drawing; change what is wrong and Save.' })
    },
    onError: (e) => toast({ title: 'Reading failed', description: apiMessage(e), variant: 'destructive' }),
  })
  const check = useMutation({
    mutationFn: () => { setElapsed(0); return runAiJob<PlaceCheck>(() => ballooningApi.check(revId), setElapsed, '/ballooning/jobs') },
    onSuccess: (r) => {
      setFlags(Object.fromEntries(r.wrong.map(w => [w.id, { page: w.page, x: w.x, y: w.y }])))
      toast(r.wrong.length
        ? { title: `${r.wrong.length} of ${r.checked} balloons look wrong`, description: 'They are orange. Click one to move it to the suggested place, or keep it.' }
        : { title: r.checked ? `All ${r.checked} balloons are on their dimensions` : 'Nothing to check', description: r.notChecked ? `${r.notChecked} could not be checked.` : undefined })
    },
    onError: (e) => toast({ title: 'Not checked', description: apiMessage(e), variant: 'destructive' }),
  })
  /** Take a flagged balloon to the place the check suggested: its dimension's place and its circle move together */
  const acceptFlag = (key: string) => {
    const f = flags[key]
    const row = rows.find(r => r.key === key)
    if (!f || f.x == null || f.y == null || !row) return
    const circle = row.x != null && row.y != null ? { x: row.x, y: row.y } : null
    const from = row.anchorX != null && row.anchorY != null ? { x: row.anchorX, y: row.anchorY } : null
    const to = { x: f.x, y: f.y }
    setRow(key, { page: f.page, anchorX: to.x, anchorY: to.y, ...(circle && from ? movedWith(circle, from, to) : besideClick(to.x, to.y, row.balloonSize ?? 100)) })
    unflag(key)
  }
  const auto = useMutation({
    mutationFn: (renumber: boolean) => ballooningApi.auto(revId, renumber),
    onSuccess: (r) => {
      refresh()
      const l = r.located
      // What was used to find the places: the drawing's own text (exact), text picked on the picture, or the grid
      toast({
        title: `${r.placed} of ${r.total} balloons on the drawing`,
        description: l ? `Text in the file: ${l.textPieces} pieces, marks on the picture: ${l.marks}. Placed from the text ${l.exact}, by tag ${l.tagged}, from the grid ${l.ai}; not found ${l.missing} (place those by hand).` : undefined,
      })
    },
    onError: (e) => toast({ title: 'Not ballooned', description: apiMessage(e), variant: 'destructive' }),
  })

  // Opening a drawing here is asking for balloons: one that was only read (no circle yet) gets them by itself
  const ballooned = useRef('')
  useEffect(() => {
    if (!editable || dirty || read.isPending || !stored.length || stored.some(r => r.x != null)) return
    const which = stored.map(r => r.key).join()
    if (ballooned.current === which) return
    ballooned.current = which
    auto.mutate(false)
  }, [editable, dirty, read.isPending, stored]) // eslint-disable-line react-hooks/exhaustive-deps

  // Sent here from the upload dialog with "read it now"
  const readOnce = useRef(!!(location.state as { read?: boolean } | null)?.read)
  useEffect(() => {
    if (!readOnce.current || !editable) return
    readOnce.current = false
    navigate(location.pathname, { replace: true, state: null })
    read.mutate()
  }, [editable]) // eslint-disable-line react-hooks/exhaustive-deps

  // Leaving with changes not saved: ask first
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  const activeTab = useIsActiveTab()
  const blocker = useBlocker(({ currentLocation, nextLocation }) => activeTab && !tabNavigation.on && dirty && currentLocation.pathname !== nextLocation.pathname)
  useEffect(() => {
    if (blocker.state !== 'blocked') return
    void confirmAction('The balloons are not saved. Leave and lose the changes?').then((ok) => { if (ok) blocker.proceed(); else blocker.reset() })
  }, [blocker.state]) // eslint-disable-line react-hooks/exhaustive-deps

  if (isLoading) return <MachineLoader label="Opening the drawing..." size="sm" />
  if (!data) return <p className="py-10 text-center text-sm text-red-700">{apiMessage(error)}</p>

  const { drawing } = data
  const hasAi = user?.company?.modules.includes('ai') ?? false
  const busy = read.isPending || save.isPending || check.isPending

  const download = async () => {
    try {
      const a = document.createElement('a')
      a.href = URL.createObjectURL(await ballooningApi.excel(revId))
      a.download = `${drawing.drawingNo}-dimensions.xlsx`
      a.click()
      URL.revokeObjectURL(a.href)
    } catch (e) {
      toast({ title: 'Not downloaded', description: apiMessage(e), variant: 'destructive' })
    }
  }

  const cell = (row: Row, field: 'nominalValue' | 'tolerancePlus' | 'toleranceMinus', label: string) => editable
    ? <Input aria-label={label} value={row[field] ?? ''} maxLength={50} onChange={e => setRow(row.key, { [field]: e.target.value })} className="h-7 w-full px-1 text-right text-xs" />
    : <span className="block text-right">{row[field] ?? ''}</span>

  return (
    <div className="space-y-3">
      <PageHeader
        title={`${drawing.drawingNo} · Rev ${drawing.revision}`}
        description={[drawing.title, drawing.itemCode && `Item ${drawing.itemCode}`].filter(Boolean).join(' · ') || undefined}
        backHref={drawing.itemId ? `/master/items/${drawing.itemId}?tab=dimensions` : '/ballooning'}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {dirty && <Badge variant="warning">Not saved yet</Badge>}
            {editable && hasAi && (
              <Button variant="outline" disabled={busy || dirty} title={dirty ? 'Save or discard your changes first' : undefined}
                onClick={() => void (!rows.length ? Promise.resolve(true) : confirmAction('Read the drawing again with AI? Balloons the AI made are replaced; the ones you added are kept.')).then((ok) => ok && read.mutate())}>
                <Sparkles className="mr-2 h-4 w-4" />{rows.length ? 'Read again with AI' : 'Read drawing with AI'}
              </Button>
            )}
            {editable && hasAi && rows.some(r => r.anchorX != null) && (
              <Button variant="outline" disabled={busy || dirty} title={dirty ? 'Save or discard your changes first' : 'The AI looks again at where every balloon points; the ones on the wrong spot turn orange'}
                onClick={() => check.mutate()}>
                <ScanSearch className="mr-2 h-4 w-4" />{check.isPending ? 'Checking…' : 'Check places'}
              </Button>
            )}
            <Button variant="outline" disabled={!rows.length || dirty} title={dirty ? 'Save first' : 'The list of dimensions in Excel'} onClick={download}>
              <Download className="mr-2 h-4 w-4" />Excel
            </Button>
            {editable && (
              <>
                <Button variant="outline" disabled={!dirty || busy} onClick={() => { setDraft(null); setPicked(null) }}><Undo2 className="mr-2 h-4 w-4" />Discard</Button>
                <Button disabled={!dirty || busy} onClick={() => draft && save.mutate(draft)}><Save className="mr-2 h-4 w-4" />{save.isPending ? 'Saving…' : 'Save'}</Button>
              </>
            )}
          </div>
        }
      />
      {drawing.approvedAt && <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"><Badge variant="success" className="mr-2">Approved</Badge>This drawing is approved, so it can only be viewed and downloaded here.</p>}
      {read.isPending && <AiProgress label="Reading the drawing and placing the balloons…" elapsedSec={elapsed} />}
      {check.isPending && <AiProgress label="Checking where each balloon points…" elapsedSec={elapsed} />}

      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_32rem]">
        <div className="min-w-0 space-y-2">
          {editable && rows.length > 0 && (
            <BalloonStyleBar rows={rows} picked={rows.find(r => r.key === picked) ?? null}
              onApply={(key, { balloonSize, ...style }) => change(d => ({ ...d, rows: d.rows.map(r => key !== null && r.key !== key ? r : { ...(balloonSize ? resized(r, balloonSize) : r), ...style }) }))} />
          )}
          <BalloonedDrawing
            pageKey={revId} loadPage={page => ballooningApi.page(revId, page)} tall wheelZoom
            dims={rows.map(r => ({ id: r.key, balloonNo: r.balloonNo, dimensionName: r.dimensionName, balloonPage: r.page, balloonX: r.x, balloonY: r.y, anchorX: r.anchorX, anchorY: r.anchorY, balloonColor: r.balloonColor, balloonSize: r.balloonSize, markW: r.markW, markH: r.markH }))}
            editing={editable && !read.isPending} selected={picked} locate={locate} onSelect={pick} fileName={drawing.drawingNo} busy={auto.isPending}
            // A first click for a balloon not yet on the drawing is on its dimension; a drag moves only the circle
            flags={flags} onAcceptFlag={acceptFlag} onDismissFlag={unflag}
            onMove={(key, spot) => { unflag(key); setRow(key, rows.find(r => r.key === key)?.x != null ? { page: spot.page, x: spot.x, y: spot.y } : { page: spot.page, ...besideClick(spot.x, spot.y, rows.find(r => r.key === key)?.balloonSize ?? 100) }) }}
            onAdd={addRow}
            onMoveMark={(key, place) => { unflag(key); setRow(key, place) }}
            onSizeMark={(key, size) => setRow(key, size)}
            onAuto={editable && !dirty ? () => auto.mutate(false) : undefined}
            onRenumber={editable && !dirty ? () => auto.mutate(true) : undefined}
          />
        </div>

        <div className="max-h-[82vh] overflow-auto rounded-md border">
          {rows.length === 0 ? (
            <p className="px-4 py-10 text-center text-sm text-muted-foreground">
              No balloons yet.{editable ? ` ${hasAi ? 'Press "Read drawing with AI" above, or press' : 'Press'} "Add balloon" and click on the drawing. To type a dimension in first, press "Add dimension" below.` : ''}
            </p>
          ) : (
            <table className="w-full border-collapse text-xs">
              <thead className="sticky top-0 z-10 bg-muted">
                <tr className="text-left text-muted-foreground">
                  <th className="w-14 px-2 py-1.5 font-medium">No</th>
                  <th className="px-2 py-1.5 font-medium">Dimension</th>
                  <th className="w-20 px-1 py-1.5 text-right font-medium">Nominal</th>
                  <th className="w-16 px-1 py-1.5 text-right font-medium">+ Tol</th>
                  <th className="w-16 px-1 py-1.5 text-right font-medium">− Tol</th>
                  {editable && <th className="w-8" />}
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map(row => (
                  <tr key={row.key} id={`balloon-row-${row.key}`} data-keeps-pick tabIndex={0} onClick={e => show(row.key, e.target)} onFocus={() => setPicked(row.key)}
                    onKeyDown={e => { if (e.key === 'Enter' && e.target === e.currentTarget) show(row.key, e.target) }}
                    className={`cursor-pointer ${picked === row.key ? 'bg-red-50' : 'hover:bg-muted/40'}`}>
                    <td className="px-2 py-1 align-top">
                      {editable ? (
                        // Applied when you leave the box or press Enter, so the rows do not jump while typing
                        <Input key={`${row.key}-${row.balloonNo}`} aria-label="Balloon number" defaultValue={row.balloonNo ?? ''} maxLength={10}
                          onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
                          onBlur={e => { const v = e.target.value; if (v.trim() !== (row.balloonNo ?? '')) change(d => ({ ...d, rows: moveNumber(d.rows, row.key, v) })) }}
                          className="h-7 w-12 px-1 text-center font-mono font-bold" />
                      ) : <span className="font-mono font-bold">{row.balloonNo ?? '—'}</span>}
                    </td>
                    <td className="px-2 py-1">
                      {editable ? (
                        <div className="space-y-0.5">
                          <Input aria-label="Dimension" value={row.dimensionName} maxLength={100} placeholder="e.g. Ø25 h6" onChange={e => setRow(row.key, { dimensionName: e.target.value })} className="h-7 px-1 text-xs" />
                          <select aria-label="Type" value={row.dimensionType} onChange={e => setRow(row.key, { dimensionType: e.target.value })} className="h-6 rounded border bg-background px-1 text-2xs">
                            {DIMENSION_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                          </select>
                        </div>
                      ) : <><span>{row.dimensionName}</span><span className="block text-2xs text-muted-foreground">{row.dimensionType}</span></>}
                    </td>
                    <td className="px-1 py-1 align-top">{cell(row, 'nominalValue', 'Nominal')}</td>
                    <td className="px-1 py-1 align-top">{cell(row, 'tolerancePlus', 'Upper tolerance')}</td>
                    <td className="px-1 py-1 align-top">{cell(row, 'toleranceMinus', 'Lower tolerance')}</td>
                    {editable && (
                      <td className="px-1 py-1 text-center align-top">
                        <button type="button" title="Remove this balloon (the numbers after it come down)" className="rounded p-1 text-muted-foreground hover:bg-red-50 hover:text-red-600"
                          onClick={e => { e.stopPropagation(); change(d => ({ rows: removeRow(d.rows, row.key), deletes: row.id ? [...d.deletes, row.id] : d.deletes })) }}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {editable && (
            <div data-keeps-pick className="border-t p-2">
              <Button variant="outline" size="sm" className="h-7 text-xs" disabled={busy} onClick={() => addRow()}>
                <Plus className="mr-1 h-3 w-3" />Add dimension
              </Button>
              <span className="ml-2 text-2xs text-muted-foreground">Type the number you want; the numbers from there on move up.</span>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
