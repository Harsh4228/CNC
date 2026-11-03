import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Navigate, useNavigate } from 'react-router-dom'
import { useMutation } from '@tanstack/react-query'
import { KeyRound, LogOut } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { FormField } from '@/components/shared/FormField'
import { toast } from '@/components/ui/use-toast'
import { authApi } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { useAuthStore } from '@/stores/auth.store'
import { applyAccessToken } from '@/lib/session'
import { homePathFor } from '@/hooks/usePermissions'
import { BrandLogo } from '@/components/shared/BrandLogo'

const schema = z
  .object({
    newPassword: z.string().min(8, 'At least 8 characters'),
    confirmPassword: z.string().min(1, 'Required'),
  })
  .refine((d) => d.newPassword === d.confirmPassword, { message: 'Passwords do not match', path: ['confirmPassword'] })

type FormData = z.infer<typeof schema>

/**
 * Forced screen after logging in with an initial password (new account or a reset by HR). The initial password
 * was already checked at login, so only the new one is asked (the API rejects reusing the initial one).
 * The API refuses every other request until the password is set.
 */
export default function ChangePassword() {
  const navigate = useNavigate()
  const { user, isAuthenticated, logout } = useAuth()
  const { setUser } = useAuthStore()

  const { register, handleSubmit, formState: { errors } } = useForm<FormData>({ resolver: zodResolver(schema) })

  const mutation = useMutation({
    mutationFn: (d: FormData) => authApi.setInitialPassword(d.newPassword),
    onSuccess: (result: { accessToken: string; accessExpiresIn: number }) => {
      applyAccessToken(result)
      if (user) setUser({ ...user, mustChangePassword: false })
      toast({ title: 'Password set', description: 'Use your new password from now on.' })
      navigate(homePathFor(user), { replace: true })
    },
    onError: (e: any) => toast({ title: 'Error', description: e?.response?.data?.message || 'Could not change the password', variant: 'destructive' }),
  })

  if (!isAuthenticated) return <Navigate to="/login" replace />

  return (
    <Card className="w-full max-w-md shadow-xl">
      <CardHeader className="text-center">
        <BrandLogo className="mx-auto mb-4 h-12 max-w-[200px]" />
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground">
          <KeyRound className="h-7 w-7" />
        </div>
        <CardTitle className="text-xl">Set your password</CardTitle>
        <CardDescription>
          {user?.username ? <>Welcome <b className="font-mono">{user.username}</b>. </> : null}
          Choose your own password to continue.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit((d) => mutation.mutate(d))} className="space-y-4">
          <FormField label="New password" required error={errors.newPassword?.message}>
            <Input type="password" autoComplete="new-password" {...register('newPassword')} />
          </FormField>
          <FormField label="Confirm new password" required error={errors.confirmPassword?.message}>
            <Input type="password" autoComplete="new-password" {...register('confirmPassword')} />
          </FormField>
          <Button type="submit" className="w-full" size="lg" disabled={mutation.isPending}>
            {mutation.isPending ? 'Saving…' : 'Set Password & Continue'}
          </Button>
        </form>
        <Button variant="ghost" className="mt-2 w-full" onClick={async () => { await logout(); navigate('/login', { replace: true }) }}>
          <LogOut className="mr-2 h-4 w-4" />Sign out
        </Button>
      </CardContent>
    </Card>
  )
}
