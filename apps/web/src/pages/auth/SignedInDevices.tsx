import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNow } from 'date-fns'
import { Laptop, Smartphone, MonitorSmartphone, LogOut, ShieldCheck } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import { authApi } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import type { UserSession } from '@/types'
import { apiMessage } from '@/lib/errors'

/** "Chrome on Windows" from a user-agent string (good enough to recognise one's own devices). */
function describeDevice(ua: string | null): { label: string; mobile: boolean } {
  if (!ua) return { label: 'Unknown device', mobile: false }
  const browser =
    /Edg\//.test(ua) ? 'Edge'
    : /OPR\//.test(ua) ? 'Opera'
    : /Chrome\//.test(ua) ? 'Chrome'
    : /Firefox\//.test(ua) ? 'Firefox'
    : /Safari\//.test(ua) ? 'Safari'
    : 'Browser'
  const os =
    /Android/.test(ua) ? 'Android'
    : /iPhone|iPad|iPod/.test(ua) ? 'iOS'
    : /Windows/.test(ua) ? 'Windows'
    : /Mac OS X/.test(ua) ? 'macOS'
    : /Linux/.test(ua) ? 'Linux'
    : ''
  return { label: os ? `${browser} on ${os}` : browser, mobile: /Android|iPhone|iPad|Mobile/.test(ua) }
}

const ago = (d: string) => formatDistanceToNow(new Date(d), { addSuffix: true })

/** Profile → every browser / device signed in to this account; sign out one, or all but this one. */
export function SignedInDevices() {
  const qc = useQueryClient()
  const { data: sessions = [], isLoading } = useQuery<UserSession[]>({
    queryKey: ['auth-sessions'],
    queryFn: authApi.sessions,
    staleTime: 30_000,
  })
  const others = sessions.filter((s) => !s.current)

  const revokeOne = useMutation({
    mutationFn: (id: string) => authApi.revokeSession(id),
    onSuccess: () => {
      toast({ title: 'Device signed out' })
      void qc.invalidateQueries({ queryKey: ['auth-sessions'] })
    },
    onError: (e: unknown) => toast({ title: 'Error', description: apiMessage(e) || 'Could not sign out that device', variant: 'destructive' }),
  })

  const revokeOthers = useMutation({
    mutationFn: () => authApi.revokeOtherSessions(),
    onSuccess: () => {
      toast({ title: 'Signed out of all other devices', description: 'Only this device is signed in now.' })
      void qc.invalidateQueries({ queryKey: ['auth-sessions'] })
    },
    onError: (e: unknown) => toast({ title: 'Error', description: apiMessage(e) || 'Could not sign out other devices', variant: 'destructive' }),
  })

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MonitorSmartphone className="h-5 w-5" />
            <CardTitle>Signed-in Devices</CardTitle>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={!others.length || revokeOthers.isPending}
            onClick={() => revokeOthers.mutate()}
          >
            <ShieldCheck className="mr-2 h-4 w-4" />
            {revokeOthers.isPending ? 'Signing out…' : 'Keep only this device'}
          </Button>
        </div>
        <CardDescription>
          Where your account is signed in. Don't recognise one, or left yourself signed in somewhere? Sign it out.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <MachineLoader label="Loading devices..." size="sm" />
        ) : (
          <ul className="divide-y">
            {sessions.map((s) => {
              const device = describeDevice(s.userAgent)
              const Icon = device.mobile ? Smartphone : Laptop
              return (
                <li key={s.id} className="flex items-center gap-3 py-3">
                  <Icon className="h-5 w-5 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="flex flex-wrap items-center gap-2 font-medium">
                      {device.label}
                      {s.current && <Badge variant="success">This device</Badge>}
                      {s.sharedDevice && <Badge variant="outline">Shared device</Badge>}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {s.current ? 'Active now' : `Last active ${ago(s.lastSeenAt)}`}
                      {s.ip ? ` · ${s.ip}` : ''} · Signed in {formatDateTime(s.createdAt)}
                    </p>
                  </div>
                  {!s.current && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={revokeOne.isPending}
                      onClick={() => revokeOne.mutate(s.id)}
                    >
                      <LogOut className="mr-1 h-4 w-4" />Sign out
                    </Button>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
