import { useState } from 'react'
import { PageHeader } from '@/components/shared/PageHeader'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { platformApi, errorMessage } from '@/lib/platformApi'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { FormField } from '@/components/shared/FormField'
import { PasswordInput } from '@/components/auth/PasswordInput'
import { PasswordStrength } from '@/components/auth/PasswordStrength'
import { toast } from '@/components/ui/use-toast'
import { fmtDate } from './shared'
import { MfaSettings } from '@/components/auth/MfaSettings'
import { confirmAction } from '@/lib/confirmAction'

export default function Admins() {
  const qc = useQueryClient()
  const me = useQuery({ queryKey: ['platform', 'me'], queryFn: platformApi.me })
  const list = useQuery({ queryKey: ['platform', 'admins'], queryFn: platformApi.admins })
  const [form, setForm] = useState({ name: '', email: '', password: '' })
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '' })

  const onError = (err: unknown) => toast({ title: 'Not done', description: errorMessage(err), variant: 'destructive' })
  const add = useMutation({
    mutationFn: () => platformApi.addAdmin(form),
    onSuccess: () => { setForm({ name: '', email: '', password: '' }); toast({ title: 'Super admin added' }); void qc.invalidateQueries({ queryKey: ['platform', 'admins'] }) },
    onError,
  })
  const resetMfa = useMutation({
    mutationFn: (id: string) => platformApi.resetAdminMfa(id),
    onSuccess: () => { toast({ title: 'Two-step sign-in reset' }); void qc.invalidateQueries({ queryKey: ['platform', 'admins'] }) },
    onError,
  })
  const toggle = useMutation({
    mutationFn: (v: { id: string; isActive: boolean }) => platformApi.setAdminActive(v.id, v.isActive),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['platform', 'admins'] }),
    onError,
  })
  const change = useMutation({
    mutationFn: () => platformApi.changePassword(pw.currentPassword, pw.newPassword),
    onSuccess: () => { setPw({ currentPassword: '', newPassword: '' }); toast({ title: 'Password changed', description: 'Your other browsers are signed out.' }) },
    onError,
  })

  return (
    <div className="space-y-6">
      <PageHeader title="Super admins" description="Who can manage companies on this platform" />
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Who can manage companies</CardTitle>
          <CardDescription>Super admins approve companies and change their plans and modules. Deactivating signs them out at once.</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="divide-y">
            {list.data?.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                <span>
                  <span className="font-medium">{a.name}</span> <span className="text-muted-foreground">{a.email}</span>
                  <span className="block text-xs text-muted-foreground">
                    Last sign-in {fmtDate(a.lastLoginAt, true)} · 2-step sign-in {a.mfaEnabledAt ? 'on' : 'off'}
                    {a.mfaEnabledAt && a.id !== me.data?.id && (
                      <button
                        type="button"
                        className="ml-2 text-primary hover:underline"
                        disabled={resetMfa.isPending}
                        onClick={() => { void confirmAction(`Switch off 2-step sign-in for ${a.name}? Use it only when they lost their phone.`).then((ok) => { if (ok) resetMfa.mutate(a.id) }) }}
                      >
                        Reset 2-step
                      </button>
                    )}
                  </span>
                </span>
                <label className="flex items-center gap-2 text-sm text-muted-foreground">
                  {a.isActive ? 'Active' : 'Inactive'}
                  <Switch
                    checked={!!a.isActive}
                    disabled={a.id === me.data?.id || toggle.isPending}
                    onCheckedChange={(v) => toggle.mutate({ id: a.id, isActive: v })}
                    aria-label={`${a.name} active`}
                  />
                </label>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <MfaSettings
        queryKey={['platform', 'mfa']}
        recommended
        api={{
          status: platformApi.mfaStatus,
          setup: platformApi.mfaSetup,
          enable: platformApi.mfaEnable,
          disable: platformApi.mfaDisable,
          recoveryCodes: platformApi.mfaRecoveryCodes,
        }}
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-base">Add a super admin</CardTitle></CardHeader>
          <CardContent>
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); add.mutate() }}>
              <FormField label="Name" required><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></FormField>
              <FormField label="E-mail" required><Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></FormField>
              <FormField label="First password" required hint="Give it to them in person; they should change it after signing in">
                <PasswordInput autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
              </FormField>
              <PasswordStrength password={form.password} context={{ email: form.email, name: form.name }} />
              <Button type="submit" disabled={add.isPending || !form.name || !form.email || !form.password}>Add super admin</Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-base">Your password</CardTitle></CardHeader>
          <CardContent>
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); change.mutate() }}>
              <FormField label="Current password" required>
                <PasswordInput autoComplete="current-password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} />
              </FormField>
              <FormField label="New password" required>
                <PasswordInput autoComplete="new-password" value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} />
              </FormField>
              <PasswordStrength password={pw.newPassword} context={{ email: me.data?.email, name: me.data?.name }} />
              <Button type="submit" disabled={change.isPending || !pw.currentPassword || !pw.newPassword}>Change password</Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
