import { useTableQuery } from '@/hooks/useTableQuery'
import { useNavigate } from 'react-router-dom'
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { ArchiveRestore, Plus, Trash2 } from 'lucide-react'
import { PasswordConfirmDialog } from '@/components/shared/PasswordConfirmDialog'
import { toast } from '@/components/ui/use-toast'
import { errorText } from '@/lib/errors'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { hrApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import type { Employee } from '@/types'
import { useRoleOptions } from './EmployeeForm'

/**
 * HR → Employees: every employee with their login (username = employee ID). Delete is a soft delete: the person is
 * hidden from lists and pickers, cannot sign in, and their history stays; "Show deleted" lists them to restore.
 */
export default function Employees() {
  const tableQuery = useTableQuery('pages-hr-employees')
  const qc = useQueryClient()
  const [showDeleted, setShowDeleted] = useState(false)
  const [selected, setSelected] = useState<Employee[]>([])
  const [confirmDelete, setConfirmDelete] = useState(false)


  const navigate = useNavigate()
  const { canEdit } = usePermissions()
  const editable = canEdit('hr/employees')
  const roles = useRoleOptions()
  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['hr-employees', showDeleted, ...tableQuery.queryKey],
    queryFn: () => hrApi.getEmployees({ ...tableQuery.params, deleted: showDeleted ? 'true' : undefined }),
  })
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['hr-employees'] }) }
  const remove = useMutation({
    mutationFn: async ({ rows, password }: { rows: Employee[]; password: string }) => { for (const r of rows) await hrApi.deleteEmployee(r.id, password); return rows.length },
    onSuccess: (n) => { setConfirmDelete(false); setSelected([]); refresh(); toast({ title: n === 1 ? 'Employee deleted' : `${n} employees deleted`, description: 'Their history stays. Restore from Show deleted.' }) },
    onError: () => { refresh() }, // the password box shows the reason
  })
  const restore = useMutation({
    mutationFn: (r: Employee) => hrApi.restoreEmployee(r.id),
    onSuccess: (_x, r) => { refresh(); toast({ title: `${r.name} restored`, description: 'Their login stays blocked until a new password is set.' }) },
    onError: (e) => toast({ title: 'Not restored', description: errorText(e), variant: 'destructive' }),
  })

  const roleLabel = (role?: string | null) => roles.find(r => r.role === role)?.label ?? role ?? '—'

  const columns: ColumnDef<Employee>[] = [
    { accessorKey: 'code', header: 'Employee ID', cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { accessorKey: 'name', header: 'Name' },
    { accessorKey: 'phone', header: 'Mobile', cell: ({ getValue }) => (getValue() as string) ? <span className="whitespace-nowrap font-mono text-xs">{getValue() as string}</span> : '—' },
    { id: 'role', header: 'Role', cell: ({ row }) => roleLabel(row.original.login?.role) , accessorFn: (record) => record?.login?.role},
    { accessorKey: 'department', header: 'Department', cell: ({ getValue }) => (getValue() as string) || '—' },
    { id: 'shift', header: 'Shift', cell: ({ row }) => row.original.shift?.name || '—' , accessorFn: (record) => record?.shift?.name},
    {
      id: 'login', header: 'Login',
      cell: ({ row }) => {
        const login = row.original.login
        if (!login) return <span className="text-xs text-muted-foreground">No login</span>
        if (!login.isActive) return <Badge variant="outline" className="text-xs">Blocked</Badge>
        return login.mustChangePassword
          ? <Badge variant="warning" className="text-xs">Initial password</Badge>
          : <Badge variant="success" className="text-xs">Active</Badge>
      }, accessorFn: (record) => record?.login},
    { accessorKey: 'isActive', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() ? 'ACTIVE' : 'INACTIVE'} /> , meta: { filterType: 'select' }},
    ...(showDeleted && editable ? [{
      id: 'actions', header: '',
      cell: ({ row }: { row: { original: Employee } }) => (
        <Button variant="ghost" size="sm" disabled={restore.isPending} onClick={() => restore.mutate(row.original)}><ArchiveRestore className="mr-1.5 h-4 w-4" />Restore</Button>
      ),
    } satisfies ColumnDef<Employee>] : []),
  ]
  const toolbar = (
    <>
      {editable && !showDeleted && selected.length > 0 && (
        <Button type="button" variant="outline" size="sm" className="text-destructive" onClick={() => setConfirmDelete(true)}>
          <Trash2 className="mr-1.5 h-4 w-4" />Delete {selected.length}
        </Button>
      )}
      <Button type="button" variant={showDeleted ? 'default' : 'outline'} size="sm" onClick={() => { setShowDeleted((v) => !v); setSelected([]) }}>
        {showDeleted ? 'Back to employees' : 'Show deleted'}
      </Button>
    </>
  )

  return (
    <div>
      <PageHeader
        title="Employees"
        description="Employees and their logins — the employee ID is the username"
        breadcrumbs={[{ label: 'HR' }, { label: 'Employees' }]}
        actions={editable && (
          <Button onClick={() => navigate('/hr/employees/new')}><Plus className="mr-2 h-4 w-4" />Add Employee</Button>
        )}
      />
      <DataTable onEdit={editable && !showDeleted ? (r) => navigate(`/hr/employees/${r.id}/edit`) : undefined} error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<Employee>(params => hrApi.getEmployees({ ...params }))}
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
        searchable

        searchPlaceholder="Search name, ID or mobile..."
        emptyMessage={showDeleted ? 'No deleted employees.' : 'No employees yet. Use Add Employee to create the first one.'}
        onRowClick={(row) => navigate(`/hr/employees/${row.id}`)}
        enableRowSelection={editable && !showDeleted} onSelectionChange={setSelected} toolbar={toolbar} />
      <PasswordConfirmDialog open={confirmDelete} onOpenChange={setConfirmDelete}
        title={selected.length === 1 ? `Delete ${selected[0].name}?` : `Delete ${selected.length} employees?`}
        description="They are hidden from lists and pickers and cannot sign in. Their attendance, salary and job history stay. Restore any time from Show deleted."
        confirmLabel="Delete" onConfirm={(password) => remove.mutateAsync({ rows: selected, password })} />
    </div>
  )
}
