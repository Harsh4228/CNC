// Onboarding (feature #23), for a company admin: "Your first week" — the real work that shows the shop runs on the
// system (quote → order → work order → tablet → measurements → dispatch). Each step ticks itself off from the data,
// and has a short help video when the platform linked one. A new company can load sample data to try everything
// first, and remove it again. Shown in the dashboard's "Getting started" panel (GettingStarted.tsx).
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { CheckCircle2, Circle, PlayCircle } from 'lucide-react'
import api from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { Progress } from '@/components/ui/progress'
import { Button } from '@/components/ui/button'

interface Step { key: string; label: string; hint: string; href: string; done: boolean; videoUrl: string | null }
export interface FirstWeek { steps: Step[]; done: number; total: number; sampleData: boolean }

/** The first-week steps; null for users who cannot change company settings */
export function useFirstWeek() {
  const { can } = usePermissions()
  const allowed = can('admin.settings')
  const { data } = useQuery({
    queryKey: ['first-week'],
    queryFn: () => api.get<FirstWeek>('/admin/first-week').then((r) => r.data),
    enabled: allowed,
    staleTime: 60_000,
  })
  return allowed ? data ?? null : null
}

/** The steps and the sample-data switch; the confirm dialog for removing stays with the caller (outside the panel) */
export function FirstWeekView({ data, onLoadSample, onRemoveSample, busy }: {
  data: FirstWeek; onLoadSample: () => void; onRemoveSample: () => void; busy: boolean
}) {
  return (
    <section aria-label="Your first week">
      <p className="text-sm text-muted-foreground">{data.done} of {data.total} done — run one order through the whole shop.</p>
      <Progress value={(data.done / data.total) * 100} className="my-3 h-1.5" />
      <ol className="space-y-2">
        {data.steps.map((s, i) => (
          <li key={s.key} className="flex items-start gap-2.5 rounded-lg border p-3 text-sm">
            {s.done
              ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-label="Done" />
              : <Circle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-label="To do" />}
            <span className="min-w-0 flex-1">
              <Link to={s.href} className={s.done ? 'block font-medium text-muted-foreground line-through hover:underline' : 'block font-medium hover:underline'}>{i + 1}. {s.label}</Link>
              <span className="block text-xs text-muted-foreground">{s.hint}</span>
              {s.videoUrl && (
                <a href={s.videoUrl} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                  <PlayCircle className="h-3.5 w-3.5" aria-hidden />Watch how (video)
                </a>
              )}
            </span>
          </li>
        ))}
      </ol>
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-3 text-sm">
        {data.sampleData ? (
          <>
            <span className="text-muted-foreground">Sample data is loaded (records marked “(sample)”).</span>
            <Button size="sm" variant="outline" onClick={onRemoveSample} disabled={busy}>Remove sample data</Button>
          </>
        ) : (
          <>
            <span className="text-muted-foreground">Want to try it first?</span>
            <Button size="sm" variant="outline" onClick={onLoadSample} disabled={busy}>{busy ? 'Loading…' : 'Load sample data'}</Button>
          </>
        )}
      </div>
    </section>
  )
}
