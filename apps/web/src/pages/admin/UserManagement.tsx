import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Edit, UserX, KeyRound } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import { adminApi, accessApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { formatDate } from '@/lib/utils'
import type { User, UserRole, RoleInfo } from '@/types'

const schema = z.object({
  email: z.string().email('Valid email required'),
  // Built-in or custom role (Admin → Roles & Permissions)
  role: z.string().min(1, 'Pick a role'),
  employeeId: z.string().optional(),
  password: z.string().min(8, 'Min 8 characters').optional(),
})

type FormData = z.infer<typeof schema>

export default function UserManagement() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editUser, setEditUser] = useState<User | null>(null)
  const [deactivateId, setDeactivateId] = useState<string | null>(null)
  // Roles from Admin → Roles & Permissions; only an Admin may give a privileged one (the API checks it too)
  const { isAdmin } = usePermissions()
  const { data: allRoles = [] } = useQuery<RoleInfo[]>({ queryKey: ['access-roles'], queryFn: accessApi.roles })
  const roleChoices = allRoles.filter((r) => isAdmin || !r.privileged)
  const [resetPwId, setResetPwId] = useState<string | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['admin-users', page, search],
    queryFn: () => adminApi.getUsers({ page, limit: 20, search }),
  })

  const { register, handleSubmit, reset, setValue, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
  })

  const createMutation = useMutation({
    mutationFn: adminApi.createUser,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin-users'] })
      toast({ title: 'User created', description: 'Credentials have been set' })
      setModalOpen(false)
      reset()
    },
    onError: (e: any) => toast({ title: 'Error', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: unknown }) => adminApi.updateUser(id, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin-users'] })
      toast({ title: 'User updated' })
      setModalOpen(false)
      setEditUser(null)
      reset()
    },
    onError: (e: any) => toast({ title: 'Error', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  const deactivateMutation = useMutation({
    mutationFn: adminApi.deactivateUser,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin-users'] })
      toast({ title: 'User deactivated' })
      setDeactivateId(null)
    },
  })

  const resetPwMutation = useMutation({
    mutationFn: adminApi.resetUserPassword,
    onSuccess: (res: { tempPassword?: string }) => {
      toast({
        title: 'Password reset',
        description: res?.tempPassword
          ? `Temporary password: ${res.tempPassword} — share it with the user securely.`
          : undefined,
      })
      setResetPwId(null)
    },
    onError: (e: any) => toast({ title: 'Error', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  const openEdit = (user: User) => {
    setEditUser(user)
    setValue('email', user.email ?? '')
    setValue('role', user.role)
    setValue('employeeId', user.employeeId || '')
    setModalOpen(true)
  }

  const openCreate = () => { setEditUser(null); reset(); setModalOpen(true) }
  const onSubmit = (d: FormData) =>
    editUser ? updateMutation.mutate({ id: editUser.id, data: { role: d.role, employeeId: d.employeeId } }) : createMutation.mutate(d)

  const columns: ColumnDef<User>[] = [
    {
      id: 'login', header: 'Login',
      // Staff log in with their username (employee ID); email-only accounts show the email
      cell: ({ row }) => <span className="font-medium font-mono">{row.original.username ?? row.original.email ?? '-'}</span>,
    },
    {
      accessorKey: 'role', header: 'Role',
      cell: ({ getValue }) => {
        const role = getValue() as string
        const colorMap: Record<string, string> = {
          ADMIN: 'destructive', MANAGER: 'default', OPERATOR: 'secondary',
          QUALITY: 'info', FINANCE: 'success', HR: 'warning',
          SAFETY: 'warning', STORE_KEEPER: 'outline', CUSTOMER: 'outline',
        }
        return <Badge variant={colorMap[role] as any || 'secondary'}>{role}</Badge>
      },
    },
    {
      accessorKey: 'employeeId', header: 'Employee ID',
      cell: ({ getValue }) => {
        const v = getValue() as string
        return v ? <span className="font-mono text-xs text-muted-foreground">{v.slice(0, 8)}…</span> : <span className="text-muted-foreground">—</span>
      },
    },
    { accessorKey: 'isActive', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() ? 'ACTIVE' : 'INACTIVE'} /> },
    { accessorKey: 'createdAt', header: 'Created', cell: ({ getValue }) => formatDate(getValue() as string) },
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <div className="flex gap-1 flex-wrap">
          <Button variant="outline" size="sm" onClick={() => openEdit(row.original)}>
            <Edit className="h-3 w-3" />
          </Button>
          <Button variant="outline" size="sm" onClick={() => setResetPwId(row.original.id)}>
            <KeyRound className="h-3 w-3" />
          </Button>
          {row.original.isActive && (
            <Button variant="destructive" size="sm" onClick={() => setDeactivateId(row.original.id)}>
              <UserX className="h-3 w-3" />
            </Button>
          )}
        </div>
      ),
    },
  ]

  const isPending = createMutation.isPending || updateMutation.isPending

  return (
    <div className="space-y-6">
      <PageHeader
        title="User Management"
        description="Manage system users, roles and access permissions"
        breadcrumbs={[{ label: 'Admin' }, { label: 'Users' }]}
        actions={
          <Button onClick={openCreate}>
            <Plus className="mr-2 h-4 w-4" />New User
          </Button>
        }
      />

      <DataTable
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
        searchPlaceholder="Search users..."
      />

      <Modal
        open={modalOpen}
        onOpenChange={(o) => { setModalOpen(o); if (!o) { setEditUser(null); reset() } }}
        title={editUser ? 'Edit User' : 'Create New User'}
        footer={<>
          <Button variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
          <Button onClick={handleSubmit(onSubmit)} disabled={isPending}>
            {isPending ? 'Saving...' : 'Save'}
          </Button>
        </>}
      >
        <form className="grid grid-cols-2 gap-4">
          <FormField label="Email" required error={errors.email?.message} className="col-span-2">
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
            <FormField label="Initial Password" required error={errors.password?.message} className="col-span-2">
              <Input {...register('password')} type="password" placeholder="Min 8 characters" />
            </FormField>
          )}
        </form>
      </Modal>

      <ConfirmDialog
        open={!!deactivateId}
        onOpenChange={(o) => !o && setDeactivateId(null)}
        title="Deactivate User"
        description="This user will no longer be able to log in. You can reactivate them later."
        onConfirm={() => deactivateId && deactivateMutation.mutate(deactivateId)}
        isLoading={deactivateMutation.isPending}
        confirmLabel="Deactivate"
      />

      <ConfirmDialog
        open={!!resetPwId}
        onOpenChange={(o) => !o && setResetPwId(null)}
        title="Reset Password"
        description="A new temporary password will be generated and the user's existing sessions signed out."
        onConfirm={() => resetPwId && resetPwMutation.mutate(resetPwId)}
        isLoading={resetPwMutation.isPending}
        confirmLabel="Reset Password"
        variant="default"
      />
    </div>
  )
}
