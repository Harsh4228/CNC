// Manufacturability report of one model: findings grouped by how serious they are, one line each, the reason on
// expand. Mount it beside the 3D view; onSelect gets the feature id (H0, P1) so the viewer can highlight it.
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { Skeleton } from '@/components/ui/skeleton'
import { camApi, type DfmFinding, type DfmReportData, type DfmSeverity } from '@/lib/api'
import { apiMessage } from '@/lib/errors'

const TOP = 5
const LOOK: Record<DfmSeverity, { label: string; dot: string; text: string }> = {
  risk: { label: 'Needs attention', dot: 'bg-red-500', text: 'text-red-700' },
  warn: { label: 'Check', dot: 'bg-amber-500', text: 'text-amber-700' },
  info: { label: 'Good to know', dot: 'bg-slate-400', text: 'text-slate-600' },
}
const ORDER: DfmSeverity[] = ['risk', 'warn', 'info']
const DIFFICULTY = ['Very easy', 'Easy', 'Medium', 'Hard', 'Very hard']

export const useDfm = (revId: string | undefined) => useQuery({
  queryKey: ['cam', 'dfm', revId],
  queryFn: () => camApi.dfm(revId!),
  enabled: !!revId,
  staleTime: 60_000,
})

function Row({ f, onSelect }: { f: DfmFinding; onSelect?: (id: string) => void }) {
  const [open, setOpen] = useState(false)
  const pick = f.where !== 'PART' && onSelect
  return (
    <li className="py-1.5">
      <div className="flex items-start gap-2">
        <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} aria-label={open ? 'Hide the reason' : 'Show the reason'} className="mt-0.5 text-muted-foreground hover:text-foreground">
          {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        </button>
        <div className="min-w-0 flex-1">
          <p className="text-sm leading-snug">
            {pick && (
              <button type="button" onClick={() => onSelect(f.where)} className="mr-1.5 rounded bg-muted px-1.5 py-0.5 text-2xs font-medium hover:bg-accent" title="Show on the model">
                {f.where}
              </button>
            )}
            {f.message}
          </p>
          {open && (
            <div className="mt-1.5 space-y-1 text-xs text-muted-foreground">
              <p><span className="font-medium text-foreground">What to do: </span>{f.suggestion}</p>
              <p><span className="font-medium text-foreground">Why it matters: </span>{f.why}</p>
              <p className="text-2xs">Source: {f.source}</p>
            </div>
          )}
        </div>
      </div>
    </li>
  )
}

export function DfmReport({ revId, onSelect }: { revId: string; onSelect?: (featureId: string) => void }) {
  const { data, isLoading, error } = useDfm(revId)
  const [all, setAll] = useState(false)
  if (isLoading) return <Skeleton className="h-32 w-full" />
  if (error || !data) return <p className="text-sm text-muted-foreground">{apiMessage(error) ?? 'The manufacturability check could not be made for this model.'}</p>
  const { summary, findings } = data
  const shown = all ? findings : findings.slice(0, TOP)
  return (
    <section className="space-y-3" aria-label="Manufacturability report">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <span className="font-medium">Manufacturability</span>
        <span className="text-muted-foreground">{DIFFICULTY[summary.difficulty - 1]} ({summary.difficulty} of 5)</span>
        <span className="text-muted-foreground">{summary.setups} set-up{summary.setups === 1 ? '' : 's'}</span>
      </header>
      {summary.specialTools.length > 0 && (
        <p className="text-xs text-muted-foreground"><span className="font-medium text-foreground">Special tools: </span>{summary.specialTools.join(', ')}</p>
      )}
      {findings.length === 0 && <p className="text-sm text-muted-foreground">Nothing found. The model looks simple to make.</p>}
      {ORDER.map((sev) => {
        const rows = shown.filter(f => f.severity === sev)
        if (!rows.length) return null
        return (
          <div key={sev}>
            <h4 className={`flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide ${LOOK[sev].text}`}>
              <span className={`h-2 w-2 rounded-full ${LOOK[sev].dot}`} />{LOOK[sev].label} ({summary.counts[sev]})
            </h4>
            <ul className="divide-y">{rows.map((f, i) => <Row key={`${f.rule}-${f.where}-${i}`} f={f} onSelect={onSelect} />)}</ul>
          </div>
        )
      })}
      {findings.length > TOP && (
        <button type="button" onClick={() => setAll(a => !a)} className="text-xs font-medium text-primary hover:underline">
          {all ? 'Show the top 5 only' : `Show all ${findings.length}`}
        </button>
      )}
    </section>
  )
}

/** A small chip for the item page: the worst thing found, and how hard the part is. Wrap in a link if wanted. */
export function DfmChip({ revId, data }: { revId?: string; data?: DfmReportData }) {
  const query = useDfm(data ? undefined : revId)
  const report = data ?? query.data
  if (!report) return null
  const { counts, difficulty } = report.summary
  const worst: DfmSeverity = counts.risk ? 'risk' : counts.warn ? 'warn' : 'info'
  const text = counts.risk ? `${counts.risk} to fix` : counts.warn ? `${counts.warn} to check` : 'Simple'
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-2xs font-medium" title={`Manufacturability: ${DIFFICULTY[difficulty - 1]}, ${report.summary.setups} set-up(s)`}>
      <span className={`h-2 w-2 rounded-full ${LOOK[worst].dot}`} />
      {text} · {difficulty}/5
    </span>
  )
}
