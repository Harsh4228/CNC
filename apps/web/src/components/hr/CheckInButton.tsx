// Top bar: the signed-in person's own check-in / check-out (like Odoo's attendance button). Not in yet → "Check in";
// in → the time since and "Check out"; done → today's in–out and hours. Each press sends the device's location when
// the browser shares it (only HR with hr.pii sees it); refused or unavailable, the time is still recorded.
// Hidden for logins without the permission or not linked to an employee.
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Loader2, LogIn, LogOut } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { usePermissions } from '@/hooks/usePermissions'
import { hrApi, type MyAttendanceToday } from '@/lib/api'
import { errorText } from '@/lib/errors'

interface Fix { lat: number | null; lng: number | null; accuracy: number | null; note?: string }

/** The device position, or nulls with the reason (never blocks the check-in for more than ~10 s) */
const locate = () => new Promise<Fix>((resolve) => {
  if (!('geolocation' in navigator)) { resolve({ lat: null, lng: null, accuracy: null, note: 'This device cannot share its location.' }); return }
  navigator.geolocation.getCurrentPosition(
    (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
    (e) => resolve({ lat: null, lng: null, accuracy: null, note: e.code === e.PERMISSION_DENIED ? 'Location was not allowed, so only the time was saved.' : 'Location could not be found, so only the time was saved.' }),
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
  )
})

const hours = (min: number) => `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`

export function CheckInButton() {
  const { can } = usePermissions()
  const allowed = can('hr.self_attendance')
  const qc = useQueryClient()
  const [locating, setLocating] = useState(false)
  const { data, error } = useQuery<MyAttendanceToday>({
    queryKey: ['my-attendance'], enabled: allowed, retry: false, staleTime: 60_000, refetchInterval: 5 * 60_000,
    queryFn: () => hrApi.getMyAttendance(),
  })
  const mark = useMutation({
    mutationFn: async (kind: 'in' | 'out') => {
      setLocating(true)
      const fix = await locate().finally(() => setLocating(false))
      const res = await hrApi.checkInOut({ kind, lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy })
      return { res, fix, kind }
    },
    onSuccess: ({ res, fix, kind }) => {
      qc.setQueryData(['my-attendance'], res)
      void qc.invalidateQueries({ queryKey: ['attendance-employee-month'] })
      toast({
        title: kind === 'in' ? `Checked in at ${res.inTime}` : `Checked out at ${res.outTime}${res.workedMin !== null ? ` · ${hours(res.workedMin)}` : ''}`,
        description: fix.note ?? 'Time and location saved.',
      })
    },
    onError: (e) => { void qc.invalidateQueries({ queryKey: ['my-attendance'] }); toast({ title: 'Not saved', description: errorText(e), variant: 'destructive' }) },
  })

  if (!allowed || error || !data) return null
  const busy = mark.isPending
  const spinner = <Loader2 className="h-4 w-4 animate-spin" />

  if (data.state === 'done') {
    return (
      <span className="hidden items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-800 sm:inline-flex"
        title="Today's attendance is recorded">
        <CheckCircle2 className="h-4 w-4" />
        <span className="font-mono">{data.inTime}–{data.outTime}</span>
        {data.workedMin !== null && <span className="text-emerald-700/80">· {hours(data.workedMin)}</span>}
      </span>
    )
  }
  if (data.state === 'in') {
    return (
      <div className="flex items-center gap-2">
        <span className="hidden items-center gap-1.5 text-xs text-muted-foreground lg:inline-flex">
          <span className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" /><span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" /></span>
          In since <span className="font-mono font-semibold text-foreground">{data.inTime}</span>
        </span>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => mark.mutate('out')} aria-label={`Check out (in since ${data.inTime})`}>
          {busy ? spinner : <LogOut className="h-4 w-4" />}<span className="ml-1.5 hidden sm:inline">{locating ? 'Finding location…' : 'Check out'}</span>
        </Button>
      </div>
    )
  }
  return (
    <Button size="sm" disabled={busy} onClick={() => mark.mutate('in')} className="bg-emerald-600 text-white hover:bg-emerald-700" aria-label="Check in">
      {busy ? spinner : <LogIn className="h-4 w-4" />}<span className="ml-1.5 hidden sm:inline">{locating ? 'Finding location…' : 'Check in'}</span>
    </Button>
  )
}
