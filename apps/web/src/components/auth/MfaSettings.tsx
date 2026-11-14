import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, Download, ShieldCheck, ShieldOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { FormField } from '@/components/shared/FormField'
import { PasswordInput } from '@/components/auth/PasswordInput'
import { toast } from '@/components/ui/use-toast'

export interface MfaApi {
  status: () => Promise<{ enabled: boolean; enabledAt: string | null; recoveryCodesLeft: number }>
  setup: () => Promise<{ uri: string; qr: string; secret: string }>
  enable: (code: string) => Promise<{ recoveryCodes: string[] }>
  disable: (password: string) => Promise<void>
  recoveryCodes: (password: string) => Promise<{ recoveryCodes: string[] }>
}

const errorText = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? 'Something went wrong'

/**
 * Two-step sign-in settings (Profile, and Super admins → Your account): switch on with an authenticator app
 * (scan the QR, confirm one code), keep the 10 recovery codes, make new ones, or switch it off with the password.
 */
export function MfaSettings({ api, queryKey, recommended }: { api: MfaApi; queryKey: unknown[]; recommended?: boolean }) {
  const qc = useQueryClient()
  const status = useQuery({ queryKey, queryFn: api.status })
  const [enrol, setEnrol] = useState<{ qr: string; secret: string } | null>(null)
  const [code, setCode] = useState('')
  const [codes, setCodes] = useState<string[] | null>(null)
  const [pwFor, setPwFor] = useState<'disable' | 'codes' | null>(null)
  const [password, setPassword] = useState('')
  const refresh = () => void qc.invalidateQueries({ queryKey })
  const onError = (e: unknown) => toast({ title: 'Not done', description: errorText(e), variant: 'destructive' })

  const setup = useMutation({ mutationFn: api.setup, onSuccess: (r) => { setEnrol(r); setCode('') }, onError })
  const enable = useMutation({
    mutationFn: () => api.enable(code),
    onSuccess: (r) => { setEnrol(null); setCodes(r.recoveryCodes); refresh() },
    onError,
  })
  const withPassword = useMutation({
    mutationFn: async () => {
      if (pwFor === 'disable') { await api.disable(password); return null }
      return (await api.recoveryCodes(password)).recoveryCodes
    },
    onSuccess: (r) => {
      if (r) setCodes(r)
      else toast({ title: 'Two-step sign-in is off' })
      setPwFor(null); setPassword(''); refresh()
    },
    onError,
  })

  const s = status.data
  const codesText = codes?.join('\n') ?? ''

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          Two-step sign-in
          {s && (s.enabled ? <Badge variant="success">On</Badge> : <Badge variant="secondary">Off</Badge>)}
        </CardTitle>
        <CardDescription>
          After your password, a 6-digit code from an app on your phone (Google Authenticator, Microsoft Authenticator,
          Authy…). Someone who learns your password still cannot sign in.
          {recommended && !s?.enabled && <b className="text-foreground"> Strongly recommended for this account.</b>}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {s?.enabled ? (
          <>
            <p className="text-sm text-muted-foreground">
              {s.recoveryCodesLeft} recovery code{s.recoveryCodesLeft === 1 ? '' : 's'} left.
              {s.recoveryCodesLeft <= 3 && ' Make new ones soon.'}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => setPwFor('codes')}><ShieldCheck className="mr-2 h-4 w-4" />New recovery codes</Button>
              <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setPwFor('disable')}>
                <ShieldOff className="mr-2 h-4 w-4" />Switch off
              </Button>
            </div>
          </>
        ) : enrol ? (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); enable.mutate() }}>
            <ol className="list-decimal space-y-1 pl-5 text-sm">
              <li>Open the authenticator app and add an account (+).</li>
              <li>Scan this code — or type the key below.</li>
              <li>Enter the 6-digit code the app shows.</li>
            </ol>
            <div className="flex flex-wrap items-center gap-4">
              <img src={enrol.qr} alt="QR code for your authenticator app" width={180} height={180} className="rounded border bg-white p-1" />
              <div className="space-y-1">
                <p className="text-xs text-muted-foreground">Key (if you cannot scan)</p>
                <code className="block break-all rounded bg-muted px-2 py-1 font-mono text-sm">{enrol.secret}</code>
              </div>
            </div>
            <FormField label="Code from the app" required>
              <Input
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                inputMode="numeric" autoComplete="one-time-code" placeholder="123456" className="max-w-[10rem] font-mono tracking-widest"
              />
            </FormField>
            <div className="flex gap-2">
              <Button type="submit" disabled={code.length !== 6 || enable.isPending}>{enable.isPending ? 'Checking…' : 'Switch on'}</Button>
              <Button type="button" variant="ghost" onClick={() => setEnrol(null)}>Cancel</Button>
            </div>
          </form>
        ) : (
          <Button onClick={() => setup.mutate()} disabled={setup.isPending || status.isLoading}>
            <ShieldCheck className="mr-2 h-4 w-4" />Set up two-step sign-in
          </Button>
        )}
      </CardContent>

      {/* Recovery codes: shown once */}
      <Dialog open={!!codes} onOpenChange={(o) => { if (!o) setCodes(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Your recovery codes</DialogTitle>
            <DialogDescription>
              If you lose your phone, each of these signs you in once instead of the app code. Keep them somewhere safe
              (printed, or in a password manager). They are not shown again.
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-2 rounded-lg border bg-muted/40 p-3 font-mono text-sm">
            {codes?.map((c) => <span key={c}>{c}</span>)}
          </div>
          <DialogFooter className="gap-2 sm:justify-between">
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => { void navigator.clipboard?.writeText(codesText); toast({ title: 'Copied' }) }}>
                <Copy className="mr-1.5 h-4 w-4" />Copy
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const a = document.createElement('a')
                  a.href = URL.createObjectURL(new Blob([`CNC MES recovery codes\n\n${codesText}\n`], { type: 'text/plain' }))
                  a.download = 'cnc-mes-recovery-codes.txt'
                  a.click()
                  URL.revokeObjectURL(a.href)
                }}
              >
                <Download className="mr-1.5 h-4 w-4" />Download
              </Button>
            </div>
            <Button onClick={() => setCodes(null)}>I have saved them</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Password before switching off / new codes */}
      <Dialog open={!!pwFor} onOpenChange={(o) => { if (!o) { setPwFor(null); setPassword('') } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{pwFor === 'disable' ? 'Switch off two-step sign-in?' : 'Make new recovery codes?'}</DialogTitle>
            <DialogDescription>
              {pwFor === 'disable'
                ? 'Your account will be protected by the password alone. Enter your password to confirm.'
                : 'Your old recovery codes stop working. Enter your password to confirm.'}
            </DialogDescription>
          </DialogHeader>
          <form id="mfa-password" onSubmit={(e) => { e.preventDefault(); withPassword.mutate() }}>
            <FormField label="Password" required>
              <PasswordInput autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
            </FormField>
          </form>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPwFor(null)}>Cancel</Button>
            <Button type="submit" form="mfa-password" variant={pwFor === 'disable' ? 'destructive' : 'default'} disabled={!password || withPassword.isPending}>
              {pwFor === 'disable' ? 'Switch off' : 'Make new codes'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
