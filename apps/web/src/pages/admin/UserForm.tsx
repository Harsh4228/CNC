import { useEffect } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { FormPage } from '@/components/shared/FormPage'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { adminApi, accessApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import type { User, UserRole, RoleInfo } from '@/types'

const schema = z.object({
  email: z.string().email('Valid email required'),
  // Built-in or custom role (Admin → Roles & Permissions)
  role: z.string().min(1, 'Pick a role'),
  employeeId: z.string().optional(),
  password: z.string().min(8, 'Min 8 characters').optional(),
})

type FormData = z.infer<typeof schema>

/** New user (/admin/users/new) or edit user (/admin/users/:id/edit). */
export default function UserForm() {
  const { id } = useParams<{ id: string }>()
  const location = useLocation()
  const navigate = useNavigate()
  const qc = useQueryClient()
  // Roles from Admin → Roles & Permissions; only an Admin may give a privileged one (the API checks it too)
  const { isAdmin } = usePermissions()
  const { data: allRoles = [] } = useQuery<RoleInfo[]>({ queryKey: ['access-roles'], queryFn: accessApi.roles })
  const roleChoices = allRoles.filter((r) => isAdmin || !r.privileged)

  // The row is passed from the list; otherwise (reload / direct link) it is fetched
  const fromState = (location.state as { user?: User } | null)?.user
  const { data: fetched, isLoading } = useQuery<User>({
    queryKey: ['admin-user', id],
    queryFn: () => adminApi.getUser(id!),
    enabled: !!id && !fromState,
  })
  const editUser: User | null = id ? (fromState ?? fetched ?? null) : null

  const { register, handleSubmit, reset, setValue, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
  })

  useEffect(() => {
    if (!editUser) return
    reset({ email: editUser.email ?? '', role: editUser.role, employeeId: editUser.employeeId || '' })
  }, [editUser, reset])

  const createMutation = useMutation({
    mutationFn: adminApi.createUser,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin-users'] })
      toast({ title: 'User created', description: 'Credentials have been set' })
      navigate('/admin/users')
    },
    onError: (e: any) => toast({ title: 'Error', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: unknown }) => adminApi.updateUser(id, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin-users'] })
      toast({ title: 'User updated' })
      navigate('/admin/users')
    },
    onError: (e: any) => toast({ title: 'Error', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  const onSubmit = (d: FormData) =>
    editUser ? updateMutation.mutate({ id: editUser.id, data: { role: d.role, employeeId: d.employeeId } }) : createMutation.mutate(d)

  if (id && !fromState && isLoading) return <MachineLoader label="Loading user..." />
  if (id && !editUser) return <div className="p-6 text-sm text-muted-foreground">User not found.</div>

  return (
    <FormPage
      title={editUser ? 'Edit User' : 'Create New User'}
      breadcrumbs={[{ label: 'Admin' }, { label: 'Users', href: '/admin/users' }, { label: editUser ? 'Edit' : 'New' }]}
      backTo="/admin/users"
      onSubmit={handleSubmit(onSubmit)}
      saving={createMutation.isPending || updateMutation.isPending}
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Email" required error={errors.email?.message} className="md:col-span-2">
          <Input {...register('email')} type="email" disabled={!!editUser} />
        </FormField>
        <FormField label="Role" required error={errors.role?.message}>
          <Select onValueChange={(v) => setValue('role', v as UserRole)} defaultValue={editUser?.role}>
            <SelectTrigger><SelectValue placeholder="Select role" /></SelectTrigger>
            <SelectContent>
              {roleChoices.map((r) => <SelectItem key={r.code} value={r.code}>{r.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </FormField>
        <FormField label="Employee ID" error={errors.employeeId?.message}>
          <Input {...register('employeeId')} placeholder="Link to employee record" />
        </FormField>
        {!editUser && (
          <FormField label="Initial Password" required error={errors.password?.message} className="md:col-span-2">
            <Input {...register('password')} type="password" placeholder="Min 8 characters" />
          </FormField>
        )}
      </div>
    </FormPage>
  )
}
