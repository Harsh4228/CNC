import { useState } from 'react'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Check, Copy, KeyRound, MoreHorizontal, Plus, ShieldOff, UserCheck, UserX } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { Modal } from '@/components/shared/Modal'
import { UserAvatar } from '@/components/shared/UserAvatar'
import { TabletPinDialog } from '@/components/shared/TabletPinButton'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { toast } from '@/components/ui/use-toast'
import { useAuth } from '@/hooks/useAuth'
import { adminApi, hrApi } from '@/lib/api'
import { formatDate, formatDateTime } from '@/lib/utils'
import type { User } from '@/types'

type ApiError = { response?: { data?: { message?: string } } }
const ROLE_COLOR: Record<string, string> = {
  ADMIN: 'destructive', MANAGER: 'default', OPERATOR: 'secondary',
  QUALITY: 'info', FINANCE: 'success', HR: 'warning',
  SAFETY: 'warning', STORE_KEEPER: 'outline', CUSTOMER: 'outline',
}
/** Who the row is: the employee's name, else the login itself */
const displayName = (u: User) => u.name || u.username || u.email || 'Unnamed'
/** Operators sign in on the tablet with a PIN; everyone else with a password */
const usesPin = (u: User) => u.role === 'OPERATOR'

export default function UserManagement() {
  // Permanent delete (login + person) — Admin only, asks the signed-in user's password
  const del = usePermanentDelete<User>('users', { name: (u) => `${u.username ?? u.email}${u.name ? ` – ${u.name}` : ''}` })
  const tableQuery = useTableQuery('pages-admin-user-management')
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { user: me } = useAuth()
  const [confirm, setConfirm] = useState<{ user: User; action: 'deactivate' | 'activate' | 'reset' | 'mfa' } | null>(null)
  const [temp, setTemp] = useState<{ user: User; password: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const [pinFor, setPinFor] = useState<User | null>(null)

  const { data, isLoading, error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['admin-users', ...tableQuery.queryKey],
    queryFn: () => adminApi.getUsers({ ...tableQuery.params }),
  })

  const onError = (e: ApiError) => toast({ title: 'Not done', description: e?.response?.data?.message, variant: 'destructive' })
  const done = (title: string) => {
    qc.invalidateQueries({ queryKey: ['admin-users'] })
    toast({ title })
    setConfirm(null)
  }
  const deactivate = useMutation({ mutationFn: (u: User) => adminApi.deactivateUser(u.id), onSuccess: () => done('User deactivated'), onError })
  const activate = useMutation({ mutationFn: (u: User) => adminApi.updateUser(u.id, { isActive: true }), onSuccess: () => done('User activated'), onError })
  const reset = useMutation({
    mutationFn: (u: User) => adminApi.resetUserPassword(u.id),
    onSuccess: (res: { tempPassword?: string }, u) => {
      setConfirm(null)
      qc.invalidateQueries({ queryKey: ['admin-users'] })
      // Shown in a window that stays until closed: a toast could vanish before it is written down
      if (res?.tempPassword) { setCopied(false); setTemp({ user: u, password: res.tempPassword }) }
    },
    onError,
  })

  const resetMfa = useMutation({ mutationFn: (u: User) => adminApi.resetUserMfa(u.id), onSuccess: () => done('Two-step sign-in reset'), onError })

  const columns: ColumnDef<User>[] = [
    {
      id: 'user', header: 'User', size: 300, accessorFn: (u) => displayName(u),
      cell: ({ row: { original: u } }) => (
        <div className="flex min-w-0 items-center gap-3">
          <UserAvatar name={displayName(u)} photo={u.photoUrl} />
          <div className="min-w-0">
            <p className="break-all font-medium leading-tight">{displayName(u)}{u.id === me?.id && <span className="ml-1.5 text-xs font-normal text-muted-foreground">(you)</span>}</p>
            {/* Staff log in with their username (employee ID); email-only accounts with the email */}
            {(u.username ?? u.email) !== displayName(u) && <p className="break-all font-mono text-xs text-muted-foreground">{u.username ?? u.email}</p>}
          </div>
        </div>
      ),
    },
    {
      accessorKey: 'role', header: 'Role', size: 130, meta: { filterType: 'select' },
      cell: ({ getValue }) => {
        const role = getValue() as string
        return <Badge variant={(ROLE_COLOR[role] || 'secondary') as 'secondary'}>{role}</Badge>
      },
    },
    {
      id: 'employee', header: 'Employee', size: 130, accessorFn: (u) => u.employeeCode ?? '',
      cell: ({ row: { original: u } }) => (u.employeeCode
        ? <span className="font-mono text-sm">{u.employeeCode}</span>
        : <Badge variant="warning" className="text-xs" title="Edit the login and pick the employee: every login belongs to an employee">No employee linked</Badge>),
    },
    {
      accessorKey: 'email', header: 'Email', size: 220,
      cell: ({ getValue }) => (getValue() as string) ? <span className="break-all">{getValue() as string}</span> : <span className="text-muted-foreground">—</span>,
    },
    {
      accessorKey: 'isActive', header: 'Status', meta: { filterType: 'select' },
      cell: ({ row: { original: u } }) => (
        <div className="flex flex-wrap items-center gap-1">
          <StatusBadge status={u.isActive ? 'ACTIVE' : 'INACTIVE'} />
          {u.isActive && (usesPin(u)
            ? (!u.hasTabletPin && <Badge variant="outline" className="border-amber-300 text-xs text-amber-800">No tablet PIN</Badge>)
            : (u.mustChangePassword && <Badge variant="outline" className="text-xs">Must set password</Badge>))}
        </div>
      ),
    },
    {
      id: 'lastLogin', header: 'Last login', accessorFn: (u) => u.lastLoginAt ?? '', enableSorting: false,
      cell: ({ row: { original: u } }) => (u.lastLoginAt
        ? <span className="text-sm">{formatDateTime(u.lastLoginAt)}</span>
        : <span className="text-xs text-muted-foreground">Never</span>),
    },
    { accessorKey: 'createdAt', header: 'Created', cell: ({ getValue }) => formatDate(getValue() as string), meta: { filterType: 'date' } },
    {
      id: 'actions', header: '', size: 70, enableResizing: false,
      cell: ({ row: { original: u } }) => {
        const self = u.id === me?.id
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={`Actions for ${displayName(u)}`}><MoreHorizontal className="h-4 w-4" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {usesPin(u)
                ? <DropdownMenuItem disabled={!u.isActive || !u.employeeId} onClick={() => setPinFor(u)}>
                    <KeyRound className="mr-2 h-4 w-4" />{u.employeeId ? (u.hasTabletPin ? 'Set new tablet PIN' : 'Set tablet PIN') : 'Tablet PIN: link an employee first'}
                  </DropdownMenuItem>
                : <DropdownMenuItem disabled={!u.isActive} onClick={() => setConfirm({ user: u, action: 'reset' })}>
                    <KeyRound className="mr-2 h-4 w-4" />Reset password
                  </DropdownMenuItem>}
              {u.mfaEnabledAt && !self && (
                <DropdownMenuItem onClick={() => setConfirm({ user: u, action: 'mfa' })}>
                  <ShieldOff className="mr-2 h-4 w-4" />Reset 2-step sign-in
                </DropdownMenuItem>
              )}
              {!self && <DropdownMenuSeparator />}
              {!self && (u.isActive
                ? <DropdownMenuItem className="text-destructive" onClick={() => setConfirm({ user: u, action: 'deactivate' })}><UserX className="mr-2 h-4 w-4" />Deactivate</DropdownMenuItem>
                : <DropdownMenuItem onClick={() => setConfirm({ user: u, action: 'activate' })}><UserCheck className="mr-2 h-4 w-4" />Activate</DropdownMenuItem>)}
            </DropdownMenuContent>
          </DropdownMenu>
        )
      },
    },
  ]

  const target = confirm?.user
  const dialog = {
    deactivate: { title: 'Deactivate user', text: 'They are signed out and can no longer log in. You can activate them again later.', label: 'Deactivate', run: deactivate },
    activate: { title: 'Activate user', text: 'They can log in again with their current password.', label: 'Activate', run: activate },
    reset: { title: 'Reset password', text: 'A new temporary password is made and shown once. They are signed out everywhere and must choose their own password at the next login.', label: 'Reset password', run: reset },
    mfa: { title: 'Reset 2-step sign-in', text: 'For someone who lost the phone with their authenticator app: 2-step sign-in is switched off and they are signed out everywhere. They sign in with their password and can set it up again in their Profile.', label: 'Reset 2-step sign-in', run: resetMfa },
  }[confirm?.action ?? 'reset']

  return (
    <div className="space-y-6">
      <PageHeader
        title="User Management"
        description="Who can log in, their role, photo and password"
        breadcrumbs={[{ label: 'Admin' }, { label: 'Users' }]}
        actions={
          <Button onClick={() => navigate('/admin/users/new')}>
            <Plus className="mr-2 h-4 w-4" />New User
          </Button>
        }
      />
      <p className="-mt-2 max-w-3xl text-xs text-muted-foreground">Office staff sign in with a password. Operators sign in on the tablet with a PIN, set from the row menu.</p>

      <DataTable
        onEdit={(u) => navigate(`/admin/users/${u.id}/edit`, { state: { user: u } })}
        error={tableError0 ? String(tableError0) : undefined}
        onRetry={() => { void retryTable0() }}
        capabilities={data?.tableCapabilities}
        onExport={() => tableQuery.exportAll<User>((params) => adminApi.getUsers({ ...params }))}
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
        {...del.tableProps}
        toolbar={del.button}
        searchable
        searchPlaceholder="Search name, username or email..."
      />
      {del.dialog}

      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`${dialog.title}: ${target ? displayName(target) : ''}`}
        description={dialog.text}
        onConfirm={() => target && dialog.run.mutate(target)}
        isLoading={dialog.run.isPending}
        confirmLabel={dialog.label}
        variant={confirm?.action === 'deactivate' ? 'destructive' : 'default'}
      />

      <TabletPinDialog
        open={!!pinFor}
        onOpenChange={(o) => { if (!o) setPinFor(null) }}
        what={pinFor ? displayName(pinFor) : ''}
        save={(pin) => hrApi.setEmployeeTabletPin(pinFor!.employeeId!, pin)}
        onSaved={() => qc.invalidateQueries({ queryKey: ['admin-users'] })}
      />

      <Modal
        open={!!temp}
        onOpenChange={(o) => { if (!o) setTemp(null) }}
        title={`New password: ${temp ? displayName(temp.user) : ''}`}
        description="Shown only now. Give it to the user; they choose their own at the next login."
        size="sm"
        footer={<Button type="button" onClick={() => setTemp(null)}>Done</Button>}
      >
        <div className="flex items-center gap-2">
          <code className="flex-1 select-all rounded-md border bg-muted px-3 py-2 font-mono text-base">{temp?.password}</code>
          <Button
            type="button" variant="outline" size="icon" aria-label="Copy password"
            onClick={() => { if (temp) void navigator.clipboard?.writeText(temp.password).then(() => setCopied(true)) }}
          >
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
          </Button>
        </div>
      </Modal>
    </div>
  )
}
