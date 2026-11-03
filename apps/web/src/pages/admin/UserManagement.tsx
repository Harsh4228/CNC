import { useState } from 'react'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Edit, UserX, KeyRound } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import { adminApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import type { User } from '@/types'

export default function UserManagement() {
  const tableQuery = useTableQuery('pages-admin-user-management')


  const navigate = useNavigate()
  const qc = useQueryClient()
  const [deactivateId, setDeactivateId] = useState<string | null>(null)
  const [resetPwId, setResetPwId] = useState<string | null>(null)

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['admin-users', ...tableQuery.queryKey],
    queryFn: () => adminApi.getUsers({ ...tableQuery.params }),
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

  const columns: ColumnDef<User>[] = [
    {
      id: 'login', header: 'Login',
      // Staff log in with their username (employee ID); email-only accounts show the email
      cell: ({ row }) => <span className="font-medium font-mono">{row.original.username ?? row.original.email ?? '-'}</span>, accessorFn: (record) => [record?.username, record?.email].filter(value => value !== null && value !== undefined).join(' ')},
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
    { accessorKey: 'isActive', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() ? 'ACTIVE' : 'INACTIVE'} /> , meta: { filterType: 'select' }},
    { accessorKey: 'createdAt', header: 'Created', cell: ({ getValue }) => formatDate(getValue() as string) , meta: { filterType: 'date' }},
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <div className="flex gap-1 flex-wrap">
          <Button variant="outline" size="sm" onClick={() => navigate(`/admin/users/${row.original.id}/edit`, { state: { user: row.original } })}>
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

  return (
    <div className="space-y-6">
      <PageHeader
        title="User Management"
        description="Manage system users, roles and access permissions"
        breadcrumbs={[{ label: 'Admin' }, { label: 'Users' }]}
        actions={
          <Button onClick={() => navigate('/admin/users/new')}>
            <Plus className="mr-2 h-4 w-4" />New User
          </Button>
        }
      />

      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<User>(params => adminApi.getUsers({ ...params }))}
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
        searchable

        searchPlaceholder="Search users..."
      />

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
