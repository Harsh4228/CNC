// Onboarding (feature #23), on the dashboard of a company admin: "Your first week" — the real work that shows the
// shop runs on the system (quote → order → work order → tablet → measurements → dispatch). Each step ticks itself
// off from the data, and has a short help video when the platform linked one. A new company can load sample data to
// try everything first, and remove it again.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Circle, PlayCircle, X } from 'lucide-react'
import api from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { usePermissions } from '@/hooks/usePermissions'
import { Progress } from '@/components/ui/progress'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/shared/Modal'
import { toast } from '@/components/ui/use-toast'

interface Step { key: string; label: string; hint: string; href: string; done: boolean; videoUrl: string | null }
interface FirstWeek { steps: Step[]; done: number; total: number; sampleData: boolean }

const hideKey = (company: string) => `cnc-first-week-hidden:${company}`
const errText = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? 'Something went wrong — try again'

export function FirstWeekChecklist() {
  const { user } = useAuth()
  const { can } = usePermissions()
  const qc = useQueryClient()
  const company = user?.company?.code ?? ''
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(hideKey(company)) === '1' } catch { return false } })
  const [confirmRemove, setConfirmRemove] = useState(false)
  const allowed = can('admin.settings') && !hidden
  const { data } = useQuery({
    queryKey: ['first-week'],
    queryFn: () => api.get<FirstWeek>('/admin/first-week').then((r) => r.data),
    enabled: allowed,
    staleTime: 60_000,
  })
  const refresh = () => { for (const k of ['first-week', 'setup-status']) void qc.invalidateQueries({ queryKey: [k] }) }
  const load = useMutation({
    mutationFn: () => api.post('/admin/sample-data', {}).then((r) => r.data),
    onSuccess: () => { toast({ title: 'Sample data loaded', description: 'Machines, a customer, materials and an item with a routing — all marked (sample).' }); refresh() },
    onError: (e) => toast({ title: 'Not loaded', description: errText(e), variant: 'destructive' }),
  })
  const remove = useMutation({
    mutationFn: () => api.delete<{ removed: number; deactivated: number }>('/admin/sample-data').then((r) => r.data),
    onSuccess: (r) => {
      setConfirmRemove(false)
      toast({ title: 'Sample data removed', description: r.deactivated ? `${r.deactivated} record(s) already used by your work were switched off instead.` : undefined })
      refresh()
    },
    onError: (e) => toast({ title: 'Not removed', description: errText(e), variant: 'destructive' }),
  })

  if (!allowed || !data || data.done === data.total) return null
  return (
    <section aria-labelledby="first-week-title" className="rounded-xl border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="first-week-title" className="font-semibold">Your first week</h2>
          <p className="text-sm text-muted-foreground">{data.done} of {data.total} done — run one order through the whole shop.</p>
        </div>
        <button type="button" aria-label="Hide the first-week checklist" title="Hide (on this device)"
          className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          onClick={() => { setHidden(true); try { localStorage.setItem(hideKey(company), '1') } catch { /* private mode */ } }}>
          <X className="h-4 w-4" />
        </button>
      </div>
      <Progress value={(data.done / data.total) * 100} className="my-3 h-1.5" />
      <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {data.steps.map((s, i) => (
          <li key={s.key} className="flex h-full items-start gap-2.5 rounded-lg border p-3 text-sm">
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
            <Button size="sm" variant="outline" onClick={() => setConfirmRemove(true)} disabled={remove.isPending}>Remove sample data</Button>
          </>
        ) : (
          <>
            <span className="text-muted-foreground">Want to try it first?</span>
            <Button size="sm" variant="outline" onClick={() => load.mutate()} disabled={load.isPending}>{load.isPending ? 'Loading…' : 'Load sample data'}</Button>
          </>
        )}
      </div>
      <Modal open={confirmRemove} onOpenChange={setConfirmRemove} size="sm" title="Remove the sample data?"
        footer={<>
          <Button variant="outline" onClick={() => setConfirmRemove(false)} disabled={remove.isPending}>Keep it</Button>
          <Button variant="destructive" onClick={() => remove.mutate()} disabled={remove.isPending}>Remove sample data</Button>
        </>}>
        <p className="text-sm">The machines, customer, vendor, materials, operations and item marked “(sample)” are removed. Any of them your own work already uses are switched off instead, so that work stays correct.</p>
      </Modal>
    </section>
  )
}
