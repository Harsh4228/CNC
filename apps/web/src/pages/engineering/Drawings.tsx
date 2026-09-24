import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { FileImage, ChevronDown, ChevronUp, Download, CheckCircle, AlertCircle } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { PageHeader } from '@/components/shared/PageHeader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { engineeringApi } from '@/lib/api'
import { formatDate, formatDateTime, getFileUrl } from '@/lib/utils'

type DrawingRow = {
  id: string
  itemId: string
  currentRevision: string | null
  item: { name: string | null; code: string | null; drawingNo: string | null }
  currentRevisionData: {
    id: string
    filePath: string | null
    changeNotes: string | null
    approvedAt: string | null
    createdAt: string
  } | null
}

// ── Computed upper/lower limit from nominal + tolerance ───────────────────────
function computeLimits(nominal: string | null, tolPlus: string | null, tolMinus: string | null) {
  const n = parseFloat(nominal ?? '')
  if (isNaN(n)) return { ul: null, ll: null }
  const p = parseFloat(tolPlus ?? '0')
  const m = parseFloat(tolMinus ?? '0')
  const ul = isNaN(p) ? null : n + p
  const ll = isNaN(m) ? null : n - m
  return { ul, ll }
}

function fmt(v: number | null, decimals = 3) {
  if (v === null) return '—'
  return v.toFixed(decimals)
}

// ── Per-drawing accordion card ────────────────────────────────────────────────
function DrawingCard({ drawing }: { drawing: DrawingRow }) {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const revId = drawing.currentRevisionData?.id

  const { data: detail, isLoading: detailLoading } = useQuery({
    queryKey: ['drawing-detail', drawing.id],
    queryFn: () => engineeringApi.getDrawing(drawing.id),
    enabled: open,
  })

  const { data: extraction } = useQuery({
    queryKey: ['drawing-extraction', revId],
    queryFn: () => engineeringApi.getDrawingExtraction(revId!),
    enabled: open && !!revId,
    retry: false,
  })

  const revisions: any[] = (detail as any)?.revisions ?? []
  const ext = extraction as any
  const titleBlock = ext?.extraction
  const dimensions: any[] = ext?.dimensions ?? []
  const mapped = dimensions.filter(d => d.routingOperationId).length
  const fileUrl = getFileUrl(drawing.currentRevisionData?.filePath)

  return (
    <div className="rounded-lg border bg-card shadow-sm overflow-hidden">
      {/* Header — always visible */}
      <button
        className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left hover:bg-muted/30 transition-colors"
        onClick={() => setOpen(v => !v)}
      >
        <div className="flex items-center gap-3 min-w-0">
          <FileImage className="h-4 w-4 text-muted-foreground shrink-0" />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="font-medium text-sm truncate">{drawing.item?.name ?? '—'}</p>
              {titleBlock?.title && titleBlock.title !== drawing.item?.name && (
                <p className="text-xs text-muted-foreground truncate hidden sm:block">({titleBlock.title})</p>
              )}
            </div>
            <p className="text-xs text-muted-foreground font-mono">
              {drawing.item?.code}
              {(titleBlock?.drawingNo ?? drawing.item?.drawingNo) && (
                <> · Dwg {titleBlock?.drawingNo ?? drawing.item?.drawingNo}</>
              )}
              {titleBlock?.material && <> · {titleBlock.material}</>}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {drawing.currentRevision ? (
            <Badge variant="outline" className="font-mono text-xs">Rev {drawing.currentRevision}</Badge>
          ) : (
            <Badge variant="secondary" className="text-xs">No revision</Badge>
          )}
          {drawing.currentRevisionData?.approvedAt ? (
            <Badge className="text-xs bg-green-100 text-green-700 border-green-200">
              <CheckCircle className="h-3 w-3 mr-1" />Approved
            </Badge>
          ) : drawing.currentRevisionData ? (
            <Badge variant="outline" className="text-xs text-orange-600 border-orange-300">
              <AlertCircle className="h-3 w-3 mr-1" />Pending
            </Badge>
          ) : null}
          {dimensions.length > 0 && (
            <span className="text-xs text-muted-foreground hidden md:block">
              {mapped}/{dimensions.length} ops mapped
            </span>
          )}
          {open ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
        </div>
      </button>

      {/* Expanded body */}
      {open && (
        <div className="border-t divide-y">

          {/* ── Drawing info (title block) ─────────────────────── */}
          <div className="px-4 py-4">
            <div className="flex items-center justify-between mb-3">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Drawing Info</p>
              <Button
                variant="ghost"
                size="sm"
                className="text-xs h-7"
                onClick={() => navigate(`/master/items/${drawing.itemId}`)}
              >
                → Open Item
              </Button>
            </div>
            {titleBlock ? (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-2 text-sm">
                {[
                  ['Drawing No.', titleBlock.drawingNo],
                  ['Material', titleBlock.material],
                  ['Issue Date', titleBlock.issueDate],
                  ['Issue No.', titleBlock.issueNo],
                  ['Scale', titleBlock.scale],
                  ['Drawn By', titleBlock.drawnBy],
                  ['Checked By', titleBlock.checkedBy],
                  ['Approved By', titleBlock.approvedBy],
                  ['Company', titleBlock.company],
                ].filter(([, v]) => v).map(([label, value]) => (
                  <div key={label as string}>
                    <p className="text-xs text-muted-foreground">{label}</p>
                    <p className="font-medium">{value}</p>
                  </div>
                ))}
                {titleBlock.balloonNumbers?.length > 0 && (
                  <div>
                    <p className="text-xs text-muted-foreground">Balloons detected</p>
                    <p className="font-medium">{titleBlock.balloonNumbers.length}</p>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground italic">
                No extraction available — open the Item page to extract from PDF.
              </p>
            )}
          </div>

          {/* ── Dimension sheet grouped by operation ──────────── */}
          {dimensions.length > 0 && (
            <div className="px-4 py-4 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Dimension Sheet</p>
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <div className="h-1.5 w-20 bg-muted rounded-full overflow-hidden">
                    <div className="h-full bg-primary rounded-full" style={{ width: `${Math.round(mapped / dimensions.length * 100)}%` }} />
                  </div>
                  {mapped}/{dimensions.length} ops mapped
                </div>
              </div>
              {/* Group by operation */}
              {(() => {
                const groups = new Map<string, { name: string; dims: any[] }>()
                const unassigned: any[] = []
                dimensions.forEach(d => {
                  const rop = d.routingOperation
                  if (d.routingOperationId && rop) {
                    const label = `Op ${rop.sequence} — ${rop.operation?.name ?? '?'}${rop.machineType ? ` (${rop.machineType})` : ''}`
                    if (!groups.has(d.routingOperationId)) groups.set(d.routingOperationId, { name: label, dims: [] })
                    groups.get(d.routingOperationId)!.dims.push(d)
                  } else {
                    unassigned.push(d)
                  }
                })
                const DimTable = ({ dims }: { dims: any[] }) => (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="border-b bg-muted/30 text-left">
                          <th className="px-2 py-1 font-medium text-muted-foreground w-8 text-center">Bal</th>
                          <th className="px-2 py-1 font-medium text-muted-foreground">Feature / Characteristic</th>
                          <th className="px-2 py-1 font-medium text-muted-foreground">Type</th>
                          <th className="px-2 py-1 font-medium text-muted-foreground text-right">Nominal</th>
                          <th className="px-2 py-1 font-medium text-green-700 text-right">Upper Limit</th>
                          <th className="px-2 py-1 font-medium text-red-700 text-right">Lower Limit</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {dims.map(dim => {
                          const { ul, ll } = computeLimits(dim.nominalValue, dim.tolerancePlus, dim.toleranceMinus)
                          return (
                            <tr key={dim.id} className="hover:bg-muted/10">
                              <td className="px-2 py-1.5 text-center font-mono font-bold">{dim.balloonNumber ?? '—'}</td>
                              <td className="px-2 py-1.5 font-medium">{dim.label}</td>
                              <td className="px-2 py-1.5">
                                <span className="inline-block rounded-full px-1.5 py-0.5 text-[10px] bg-muted text-muted-foreground font-medium">{dim.dimensionType}</span>
                              </td>
                              <td className="px-2 py-1.5 text-right font-mono">
                                {dim.nominalValue ?? <span className="text-muted-foreground italic">not set</span>}
                              </td>
                              <td className="px-2 py-1.5 text-right font-mono font-semibold text-green-700">
                                {ul ?? <span className="text-muted-foreground font-normal">—</span>}
                              </td>
                              <td className="px-2 py-1.5 text-right font-mono font-semibold text-red-700">
                                {ll ?? <span className="text-muted-foreground font-normal">—</span>}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )
                return (
                  <>
                    {[...groups.entries()].sort(([, a], [, b]) => a.name.localeCompare(b.name)).map(([id, { name, dims }]) => (
                      <div key={id} className="rounded-md border overflow-hidden">
                        <div className="flex items-center justify-between bg-muted/50 px-3 py-1.5">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold">{name}</span>
                            <span className="text-xs text-muted-foreground">{dims.length} dim{dims.length !== 1 ? 's' : ''}</span>
                          </div>
                        </div>
                        <DimTable dims={dims} />
                      </div>
                    ))}
                    {unassigned.length > 0 && (
                      <div className="rounded-md border border-dashed border-muted-foreground/30 overflow-hidden">
                        <div className="bg-muted/20 px-3 py-1.5">
                          <span className="text-xs text-muted-foreground italic">Unassigned — {unassigned.length} dim{unassigned.length !== 1 ? 's' : ''}</span>
                        </div>
                        <DimTable dims={unassigned} />
                      </div>
                    )}
                  </>
                )
              })()}
            </div>
          )}

          {/* ── Revision history ───────────────────────────────── */}
          <div className="px-4 py-4">
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-3">Revision History</p>
            {detailLoading ? (
              <p className="text-sm text-muted-foreground py-2">Loading…</p>
            ) : revisions.length === 0 ? (
              <p className="text-sm text-muted-foreground">No revisions uploaded yet.</p>
            ) : (
              <div className="space-y-1.5">
                {revisions.map((rev: any) => {
                  const rUrl = getFileUrl(rev.filePath)
                  return (
                    <div
                      key={rev.id}
                      className={`flex items-center justify-between gap-3 rounded-md px-3 py-2 border text-sm ${rev.isCurrent ? 'border-primary/40 bg-primary/5' : 'bg-muted/10'}`}
                    >
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge variant={rev.isCurrent ? 'default' : 'outline'} className="font-mono text-xs">
                          {rev.revision}
                        </Badge>
                        {rev.isCurrent && <Badge variant="secondary" className="text-xs">Current</Badge>}
                        {rev.approvedAt
                          ? <Badge className="text-xs bg-green-100 text-green-700 border-0">Approved {formatDate(rev.approvedAt)}</Badge>
                          : <Badge variant="outline" className="text-xs text-orange-600">Pending approval</Badge>}
                        <span className="text-xs text-muted-foreground">{formatDateTime(rev.createdAt)}</span>
                        {rev.changeNotes && (
                          <span className="text-xs text-muted-foreground">— {rev.changeNotes}</span>
                        )}
                      </div>
                      {rUrl && (
                        <a href={rUrl} target="_blank" rel="noreferrer">
                          <Button variant="ghost" size="sm" className="h-7 w-7 p-0 shrink-0">
                            <Download className="h-3.5 w-3.5" />
                          </Button>
                        </a>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>

        </div>
      )}
    </div>
  )
}

// ── Main page ─────────────────────────────────────────────────────────────────
export default function Drawings() {
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const PAGE_SIZE = 20

  const { data, isLoading } = useQuery({
    queryKey: ['drawings', page, search],
    queryFn: () => engineeringApi.getDrawings({ page, pageSize: PAGE_SIZE, search: search || undefined }),
    select: (d: any) => d,
  })

  const items: DrawingRow[] = data?.items ?? []
  const total: number = data?.total ?? 0
  const totalPages = Math.ceil(total / PAGE_SIZE)

  return (
    <div>
      <PageHeader
        title="Drawing Library"
        description="Reference view — title block, dimension sheet with limits, revision history &amp; process mapping"
        breadcrumbs={[{ label: 'Engineering' }, { label: 'Drawings' }]}
      />

      {/* Search */}
      <div className="mb-4 flex gap-2">
        <Input
          className="max-w-sm"
          placeholder="Search by item name or code…"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { setSearch(searchInput); setPage(1) } }}
        />
        <Button variant="outline" onClick={() => { setSearch(searchInput); setPage(1) }}>Search</Button>
        {search && (
          <Button variant="ghost" onClick={() => { setSearch(''); setSearchInput(''); setPage(1) }}>Clear</Button>
        )}
      </div>

      {/* Note */}
      <p className="text-xs text-muted-foreground mb-4">
        To upload revisions, approve, extract dimensions, or edit — go to <strong>Master → Items → [Item] → Drawings tab</strong>.
      </p>

      {/* Cards */}
      {isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3].map(i => <div key={i} className="h-14 rounded-lg border bg-muted/20 animate-pulse" />)}
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
          <FileImage className="mb-3 h-10 w-10 opacity-30" />
          <p className="text-sm">{search ? 'No drawings match your search.' : 'No drawings yet.'}</p>
          <p className="text-xs mt-1">Upload drawing revisions from the Item page.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((drawing) => (
            <DrawingCard key={drawing.id} drawing={drawing} />
          ))}
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="mt-4 flex items-center justify-between text-sm text-muted-foreground">
          <span>Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of {total}</span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page === 1} onClick={() => setPage(p => p - 1)}>Previous</Button>
            <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage(p => p + 1)}>Next</Button>
          </div>
        </div>
      )}
    </div>
  )
}
