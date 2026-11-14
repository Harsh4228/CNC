import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Mail } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { FormField } from '@/components/shared/FormField'
import { PasswordInput } from '@/components/auth/PasswordInput'
import { toast } from '@/components/ui/use-toast'
import { authApi } from '@/lib/api'
import { useAuthStore } from '@/stores/auth.store'

/**
 * Profile: the e-mail "Forgot password" sends the link to. Most staff sign in with an employee ID and have none —
 * then only HR / an admin can give them a new password. Saving needs the current password.
 */
export function OwnEmailCard() {
  const { user, setUser } = useAuthStore()
  const [email, setEmail] = useState(user?.email ?? '')
  const [password, setPassword] = useState('')
  const save = useMutation({
    mutationFn: () => authApi.setOwnEmail(email.trim(), password),
    onSuccess: (r) => {
      if (user) setUser({ ...user, email: r.email })
      setPassword('')
      toast({ title: r.email ? 'E-mail saved' : 'E-mail removed', description: r.email ? 'Forgot password now sends the link there.' : undefined })
    },
    onError: (e) => toast({ title: 'Not saved', description: (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? 'Try again', variant: 'destructive' }),
  })
  const changed = email.trim().toLowerCase() !== (user?.email ?? '')

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2"><Mail className="h-5 w-5" /><CardTitle>E-mail for password resets</CardTitle></div>
        <CardDescription>
          {user?.email
            ? <>If you forget your password, the link to set a new one goes to <b className="text-foreground">{user.email}</b>.</>
            : 'No e-mail yet: if you forget your password, only HR or an admin can give you a new one. Add your e-mail to reset it yourself.'}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form className="grid max-w-md gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
          <FormField label="E-mail">
            <Input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" />
          </FormField>
          {changed && (
            <FormField label="Your password" required hint="To confirm it is you">
              <PasswordInput autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </FormField>
          )}
          <div><Button type="submit" disabled={!changed || !password || save.isPending}>{save.isPending ? 'Saving…' : 'Save e-mail'}</Button></div>
        </form>
      </CardContent>
    </Card>
  )
}
