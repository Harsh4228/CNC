import { useEffect } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { User, Lock, Save } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { PasswordInput } from '@/components/auth/PasswordInput'
import { PasswordStrength } from '@/components/auth/PasswordStrength'
import { passwordProblem } from '@/lib/passwordPolicy'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { toast } from '@/components/ui/use-toast'
import { authApi } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { useAuthStore } from '@/stores/auth.store'
import { applyAccessToken } from '@/lib/session'
import { SignedInDevices } from './SignedInDevices'
import { getInitials } from '@/lib/utils'
import type { User as UserType } from '@/types'
import { MfaSettings } from '@/components/auth/MfaSettings'
import { OwnEmailCard } from '@/components/auth/OwnEmailCard'

const pwSchema = z
  .object({
    currentPassword: z.string().min(1, 'Required'),
    newPassword: z.string().min(1, 'Required').refine((p) => !passwordProblem(p), (p) => ({ message: passwordProblem(p) ?? '' })),
    confirmPassword: z.string().min(1, 'Required'),
  })
  .refine((d) => d.newPassword === d.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  })

type PwForm = z.infer<typeof pwSchema>

export default function Profile() {
  const { user: storedUser } = useAuth()
  const { setUser } = useAuthStore()
  const qc = useQueryClient()

  // Fresh account details from the server (the copy saved at login can be older)
  const { data: me } = useQuery<UserType>({ queryKey: ['auth-me'], queryFn: authApi.me, staleTime: 60_000 })
  useEffect(() => {
    if (me && storedUser) setUser({ ...storedUser, ...me })
  }, [me]) // eslint-disable-line react-hooks/exhaustive-deps
  const user = me ?? storedUser

  const { register, handleSubmit, reset, watch, formState: { errors } } = useForm<PwForm>({
    resolver: zodResolver(pwSchema),
  })

  const changePwMutation = useMutation({
    mutationFn: ({ currentPassword, newPassword }: { currentPassword: string; newPassword: string }) =>
      authApi.changePassword(currentPassword, newPassword),
    // The server signs out every other device and returns a fresh access token for this session
    onSuccess: (result: { accessToken: string; accessExpiresIn: number }) => {
      applyAccessToken(result)
      void qc.invalidateQueries({ queryKey: ['auth-sessions'] })
      toast({ title: 'Password changed successfully', description: 'You were signed out on other devices.' })
      reset()
    },
    onError: (e: any) =>
      toast({ title: 'Error', description: e?.response?.data?.message || 'Incorrect current password', variant: 'destructive' }),
  })

  const loginName = user?.username ?? user?.email ?? ''
  // Same initials as the top bar
  const emailInitials = getInitials(user?.name ?? loginName) || '??'

  return (
    <div className="space-y-6 max-w-2xl">
      <PageHeader
        title="My Profile"
        description="View your account information and update your password"
        breadcrumbs={[{ label: 'Profile' }]}
      />

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <User className="h-5 w-5" />
            <CardTitle>Account Information</CardTitle>
          </div>
        </CardHeader>
        <CardContent>
          <div className="flex items-center gap-4 mb-6">
            <div className="h-16 w-16 rounded-full bg-primary flex items-center justify-center text-primary-foreground text-xl font-bold">
              {emailInitials}
            </div>
            <div>
              <p className="text-lg font-semibold">{user?.name ?? loginName}</p>
              <p className="text-muted-foreground text-sm">
                {user?.username ? <>Username <span className="font-mono">{user.username}</span> · </> : null}{user?.role}
              </p>
            </div>
          </div>
          <Separator className="mb-4" />
          <div className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <p className="text-muted-foreground">Role</p>
              <Badge className="mt-1">{user?.role}</Badge>
            </div>
            <div>
              <p className="text-muted-foreground">Status</p>
              {/* Signed in means the account is active; only an explicit false reads as inactive */}
              <Badge variant={user?.isActive === false ? 'destructive' : 'success'} className="mt-1">
                {user?.isActive === false ? 'Inactive' : 'Active'}
              </Badge>
            </div>
            {user?.username && (
              <div className="col-span-2">
                <p className="text-muted-foreground">Employee ID</p>
                <p className="font-mono font-medium mt-1">{user.username}</p>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Lock className="h-5 w-5" />
            <CardTitle>Change Password</CardTitle>
          </div>
          <CardDescription>
            Use a strong password with at least 8 characters, including numbers and symbols.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form className="space-y-4 max-w-sm" onSubmit={handleSubmit((d) => changePwMutation.mutate(d))}>
            <FormField label="Current Password" required error={errors.currentPassword?.message}>
              <PasswordInput {...register('currentPassword')} autoComplete="current-password" />
            </FormField>
            <FormField label="New Password" required error={errors.newPassword?.message}>
              <PasswordInput {...register('newPassword')} autoComplete="new-password" />
            </FormField>
            <PasswordStrength password={watch('newPassword') ?? ''} context={{ username: storedUser?.username, email: storedUser?.email, name: storedUser?.name }} />
            <FormField label="Confirm New Password" required error={errors.confirmPassword?.message}>
              <PasswordInput {...register('confirmPassword')} autoComplete="new-password" />
            </FormField>
            <Button type="submit" disabled={changePwMutation.isPending}>
              <Save className="mr-2 h-4 w-4" />
              {changePwMutation.isPending ? 'Saving...' : 'Change Password'}
            </Button>
          </form>
        </CardContent>
      </Card>

      {storedUser?.role !== 'OPERATOR' && <OwnEmailCard />}

      {storedUser?.role !== 'OPERATOR' && (
        <MfaSettings
          queryKey={['mfa-status']}
          recommended={storedUser?.role === 'ADMIN'}
          api={{
            status: authApi.mfaStatus,
            setup: authApi.mfaSetup,
            enable: authApi.mfaEnable,
            disable: authApi.mfaDisable,
            recoveryCodes: authApi.mfaRecoveryCodes,
          }}
        />
      )}

      <SignedInDevices />
    </div>
  )
}
