import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye, Edit, MoreHorizontal } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { hrApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import type { Employee } from '@/types'
import { useRoleOptions } from './EmployeeForm'

/** HR → Employees: every employee with their login (username = employee ID). */
export default function Employees() {
  const del = usePermanentDelete('employees')
  const tableQuery = useTableQuery('pages-hr-employees')


  const navigate = useNavigate()
  const { canEdit } = usePermissions()
  const editable = canEdit('hr/employees')
  const roles = useRoleOptions()
  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['hr-employees', ...tableQuery.queryKey],
    queryFn: () => hrApi.getEmployees({ ...tableQuery.params }),
  })

  const roleLabel = (role?: string | null) => roles.find(r => r.role === role)?.label ?? role ?? '-'

  const columns: ColumnDef<Employee>[] = [
    { accessorKey: 'code', header: 'Employee ID', cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { accessorKey: 'name', header: 'Name' },
    { accessorKey: 'phone', header: 'Mobile', cell: ({ getValue }) => (getValue() as string) || '-' },
    { id: 'role', header: 'Role', cell: ({ row }) => roleLabel(row.original.login?.role) , accessorFn: (record) => record?.login?.role},
    { accessorKey: 'department', header: 'Department', cell: ({ getValue }) => (getValue() as string) || '-' },
    { id: 'shift', header: 'Shift', cell: ({ row }) => row.original.shift?.name || '-' , accessorFn: (record) => record?.shift?.name},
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
    {
      id: 'actions', header: '',
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => navigate(`/hr/employees/${row.original.id}`)}><Eye className="mr-2 h-4 w-4" />View</DropdownMenuItem>
            {editable && (
              <DropdownMenuItem onClick={() => navigate(`/hr/employees/${row.original.id}/edit`)}><Edit className="mr-2 h-4 w-4" />Edit</DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ]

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
      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<Employee>(params => hrApi.getEmployees({ ...params }))}
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
        searchable

        searchPlaceholder="Search name, ID or mobile..."
        emptyMessage="No employees yet. Use Add Employee to create the first one."
        onRowClick={(row) => navigate(`/hr/employees/${row.id}`)}
       {...del.tableProps} toolbar={del.button}/>
      {del.dialog}
    </div>
  )
}
