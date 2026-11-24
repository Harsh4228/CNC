import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { CheckCircle2, Circle, PlayCircle, X } from 'lucide-react'
import api from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { usePermissions } from '@/hooks/usePermissions'
import { Progress } from '@/components/ui/progress'

interface SetupStep { key: string; label: string; hint: string; href: string; done: boolean; videoUrl?: string | null }
interface SetupStatus { steps: SetupStep[]; done: number; total: number }

const hideKey = (company: string) => `cnc-setup-hidden:${company}`

/**
 * "Get your workspace ready" for a new company's admin: each step is done when its data exists (the API checks),
 * so the card fills itself in as they work and disappears once everything is there. It can also be hidden.
 */
export function SetupChecklist() {
  const { user } = useAuth()
  const { can } = usePermissions()
  const company = user?.company?.code ?? ''
  const [hidden, setHidden] = useState(() => {
    try { return localStorage.getItem(hideKey(company)) === '1' } catch { return false }
  })
  const allowed = can('admin.settings') && !hidden
  const { data } = useQuery({
    queryKey: ['setup-status'],
    queryFn: () => api.get<SetupStatus>('/admin/setup-status').then((r) => r.data),
    enabled: allowed,
    staleTime: 60_000,
  })

  if (!allowed || !data || data.done === data.total) return null

  return (
    <section aria-labelledby="setup-title" className="rounded-xl border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="setup-title" className="font-semibold">Get your workspace ready</h2>
          <p className="text-sm text-muted-foreground">{data.done} of {data.total} done — each step ticks itself off when you add the data.</p>
        </div>
        <button
          type="button"
          aria-label="Hide the setup checklist"
          title="Hide (on this device)"
          className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          onClick={() => {
            setHidden(true)
            try { localStorage.setItem(hideKey(company), '1') } catch { /* private mode */ }
          }}
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <Progress value={(data.done / data.total) * 100} className="my-3 h-1.5" />
      <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {/* One card per step: the step link and its video link both inside the card's border, so nothing spills
            into the row below (a link under an h-full card overlapped the next card) */}
        {data.steps.map((s, i) => (
          <li key={s.key} className="flex h-full flex-col rounded-lg border text-sm transition-colors hover:border-primary/40 hover:bg-muted/40">
            <Link to={s.href} className="flex flex-1 items-start gap-2.5 rounded-lg p-3">
              {s.done
                ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-label="Done" />
                : <Circle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-label="To do" />}
              <span>
                <span className={s.done ? 'block font-medium text-muted-foreground line-through' : 'block font-medium'}>{i + 1}. {s.label}</span>
                <span className="block text-xs text-muted-foreground">{s.hint}</span>
              </span>
            </Link>
            {s.videoUrl && (
              <a href={s.videoUrl} target="_blank" rel="noopener noreferrer"
                className="-mt-1 mb-2 ml-[2.125rem] inline-flex w-fit items-center gap-1 text-xs font-medium text-primary hover:underline">
                <PlayCircle className="h-3.5 w-3.5" aria-hidden />Watch how (video)
              </a>
            )}
          </li>
        ))}
      </ol>
    </section>
  )
}
