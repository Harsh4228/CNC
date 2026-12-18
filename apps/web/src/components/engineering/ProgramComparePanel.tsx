/**
 * Our program next to the shop's own: paste or open the shop's program, press Compare, read the side-by-side. The
 * server ignores line numbers, comments and spacing, names the kind of each differing word and summarises how the two
 * differ. It does not say which one is right. Nothing is saved.
 */
import { useRef, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { FileUp, GitCompare } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/components/ui/use-toast'
import { EmptyState } from '@/components/shared/EmptyState'
import { InfoHint } from '@/components/shared/InfoHint'
import { SectionCard } from '@/components/shared/SectionCard'
import { StatTile } from '@/components/shared/StatTile'
import { proveOutApi, type CompareResult, type DiffKind, type DiffRow } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { cn } from '@/lib/utils'

const KIND_LABEL: Record<DiffKind, string> = {
  tool: 'Tool', speed: 'Speed', feed: 'Feed', offset: 'Offsets', cycle: 'Cycle', depth: 'Depth', position: 'Position', mcode: 'M-code', motion: 'Move type', other: 'Other',
}
const ROW_STYLE: Record<DiffRow['type'], string> = { same: '', changed: 'bg-amber-50', only_ours: 'bg-blue-50', only_theirs: 'bg-violet-50' }
const MAX_BYTES = 600_000

export function ProgramComparePanel({ programId, versionId, hasCode }: { programId: string; versionId: string; hasCode: boolean }) {
  const [theirs, setTheirs] = useState('')
  const [onlyDiff, setOnlyDiff] = useState(true)
  const file = useRef<HTMLInputElement>(null)
  const run = useMutation({
    mutationFn: () => proveOutApi.compare(programId, versionId, theirs),
    onError: e => toast({ title: 'Could not compare', description: apiMessage(e), variant: 'destructive' }),
  })

  const open = async (f: File | undefined) => {
    if (!f) return
    if (f.size > MAX_BYTES) { toast({ title: 'That file is too big', description: 'A program to compare can be up to 600 KB.', variant: 'destructive' }); return }
    setTheirs(await f.text())
    run.reset()
  }
  const r = run.data

  return (
    <div className="min-w-0 space-y-5">
      <SectionCard title="The shop's own program" icon={GitCompare}
        description="Paste the program your shop already runs for this part, or open its file. We show where it differs from ours. We do not say which is right."
        actions={<InfoHint text="Line numbers, comments, spacing and the program number are ignored. 10., 10.0 and 10 are the same number." />}>
        <div className="space-y-3">
          <Textarea aria-label="The shop's program" rows={8} className="font-mono text-xs" placeholder="Paste the shop program here..." value={theirs} maxLength={MAX_BYTES}
            onChange={e => { setTheirs(e.target.value); run.reset() }} />
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => run.mutate()} disabled={!theirs.trim() || !hasCode || run.isPending}>{run.isPending ? 'Comparing...' : 'Compare'}</Button>
            <input ref={file} type="file" accept=".nc,.txt,.tap,.gcode,.mpf,.cnc,.min,.ngc,text/plain" className="hidden" onChange={e => { void open(e.target.files?.[0]); e.target.value = '' }} />
            <Button variant="outline" onClick={() => file.current?.click()}><FileUp className="mr-1 h-4 w-4" />Open a file</Button>
            {!hasCode && <p className="text-xs text-amber-700">This version has no NC code yet, so there is nothing to compare with.</p>}
          </div>
        </div>
      </SectionCard>

      {run.isPending && <p className="text-sm text-muted-foreground" role="status">Comparing the two programs...</p>}
      {!r && !run.isPending && <EmptyState icon={GitCompare} title="No comparison yet" description="Paste the shop program above and press Compare." />}
      {r && <Result r={r} onlyDiff={onlyDiff} setOnlyDiff={setOnlyDiff} />}
    </div>
  )
}

function Result({ r, onlyDiff, setOnlyDiff }: { r: CompareResult; onlyDiff: boolean; setOnlyDiff: (v: boolean) => void }) {
  const s = r.summary
  const shown = onlyDiff ? r.rows.filter(x => x.type !== 'same') : r.rows
  const min = (m: number | null) => (m === null ? 'n/a' : m.toFixed(1))
  return (
    <>
      <SectionCard title="How the two differ" description="Plain differences only.">
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatTile label="Same blocks" value={s.blocks.same} />
          <StatTile label="Blocks with different words" value={s.blocks.changed} tone={s.blocks.changed ? 'warning' : 'neutral'} />
          <StatTile label="Cutting time ours / theirs" value={`${min(s.time.ours.minutes)} / ${min(s.time.theirs.minutes)}`} unit="min" />
          <StatTile label="Cut moves ours / theirs" value={`${s.cutMoves.ours} / ${s.cutMoves.theirs}`} />
        </div>
        <ul className="list-disc space-y-1 pl-5 text-sm">{s.lines.map((l, i) => <li key={i} className="break-words">{l}</li>)}</ul>
        {Object.keys(s.byKind).length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {(Object.entries(s.byKind) as [DiffKind, number][]).map(([k, n]) => <Badge key={k} variant="outline">{KIND_LABEL[k]}: {n}</Badge>)}
          </div>
        )}
      </SectionCard>

      <SectionCard title="Side by side" description="Left ours, right the shop program. Yellow: some words differ. Blue: only ours. Violet: only theirs."
        actions={<label className="flex items-center gap-2 whitespace-nowrap text-sm"><input type="checkbox" checked={onlyDiff} onChange={e => setOnlyDiff(e.target.checked)} />Only differences</label>}>
        {shown.length === 0 ? <EmptyState title="No differences" description="After ignoring numbers, comments and spacing, the two programs are the same." /> : (
          <div className="overflow-x-auto">
            <div className="min-w-[44rem] font-mono text-xs">
              {shown.map((row, i) => (
                <div key={i} className={cn('border-b last:border-0', ROW_STYLE[row.type])}>
                  <div className="grid grid-cols-2 gap-2 px-2 py-1">
                    <Cell side={row.ours} /><Cell side={row.theirs} />
                  </div>
                  {row.notes.length > 0 && row.type === 'changed' && (
                    <ul className="space-y-0.5 px-2 pb-1.5 font-sans text-xs text-muted-foreground">
                      {row.notes.map((n, j) => <li key={j} className="break-words"><Badge variant="outline" className="mr-1.5 align-middle">{KIND_LABEL[n.kind]}</Badge>{n.text}</li>)}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </SectionCard>
    </>
  )
}

function Cell({ side }: { side: { n: number; text: string } | null }) {
  if (!side) return <div className="min-w-0 text-muted-foreground">-</div>
  return <div className="min-w-0 break-all" title={side.text}><span className="mr-2 select-none text-muted-foreground">{side.n}</span>{side.text}</div>
}
