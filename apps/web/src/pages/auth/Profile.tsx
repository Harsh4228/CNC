import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useMutation } from '@tanstack/react-query'
import { User, Lock, Save } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { toast } from '@/components/ui/use-toast'
import { authApi } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'

const pwSchema = z
  .object({
    currentPassword: z.string().min(1, 'Required'),
    newPassword: z.string().min(8, 'At least 8 characters'),
    confirmPassword: z.string().min(1, 'Required'),
  })
  .refine((d) => d.newPassword === d.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  })

type PwForm = z.infer<typeof pwSchema>

export default function Profile() {
  const { user } = useAuth()

  const { register, handleSubmit, reset, formState: { errors } } = useForm<PwForm>({
    resolver: zodResolver(pwSchema),
  })

  const changePwMutation = useMutation({
    mutationFn: ({ currentPassword, newPassword }: { currentPassword: string; newPassword: string }) =>
      authApi.changePassword(currentPassword, newPassword),
    onSuccess: () => {
      toast({ title: 'Password changed successfully' })
      reset()
    },
    onError: (e: any) =>
      toast({ title: 'Error', description: e?.response?.data?.message || 'Incorrect current password', variant: 'destructive' }),
  })

  const emailInitials = user?.email
    ? user.email.split('@')[0].slice(0, 2).toUpperCase()
    : '??'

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
              <p className="text-lg font-semibold">{user?.email}</p>
              <p className="text-muted-foreground text-sm">{user?.role}</p>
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
              <Badge variant={user?.isActive ? 'default' : 'destructive'} className="mt-1">
                {user?.isActive ? 'Active' : 'Inactive'}
              </Badge>
            </div>
            {user?.employeeId && (
              <div className="col-span-2">
                <p className="text-muted-foreground">Employee ID</p>
                <p className="font-mono font-medium mt-1">{user.employeeId}</p>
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
              <Input {...register('currentPassword')} type="password" autoComplete="current-password" />
            </FormField>
            <FormField label="New Password" required error={errors.newPassword?.message}>
              <Input {...register('newPassword')} type="password" autoComplete="new-password" />
            </FormField>
            <FormField label="Confirm New Password" required error={errors.confirmPassword?.message}>
              <Input {...register('confirmPassword')} type="password" autoComplete="new-password" />
            </FormField>
            <Button type="submit" disabled={changePwMutation.isPending}>
              <Save className="mr-2 h-4 w-4" />
              {changePwMutation.isPending ? 'Saving...' : 'Change Password'}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
