import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye, Edit, MoreHorizontal } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { toast } from '@/components/ui/use-toast'
import { hrApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import type { Employee } from '@/types'
import {
  EmployeeFormModal, CredentialsModal, useRoleOptions, cleanEmployeePayload, type EmployeeFormData,
} from './EmployeeForm'

/** HR → Employees: every employee with their login (username = employee ID). */
export default function Employees() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { canEdit } = usePermissions()
  const editable = canEdit('hr/employees')
  const roles = useRoleOptions()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Employee | null>(null)
  const [credentials, setCredentials] = useState<{ name: string; username: string; password: string } | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['hr-employees', page, search],
    queryFn: () => hrApi.getEmployees({ page, limit: 20, search }),
  })

  const mutation = useMutation({
    mutationFn: (d: EmployeeFormData) => {
      if (!editing) return hrApi.createEmployee(cleanEmployeePayload(d, { withPassword: true }))
      const payload = cleanEmployeePayload(d, { withPassword: false })
      // Only send the role when it changes (changing an Admin / HR role is Admin-only)
      if (!editing.login || payload.role === editing.login.role) delete payload.role
      return hrApi.updateEmployee(editing.id, payload)
    },
    onSuccess: (emp: Employee, d) => {
      qc.invalidateQueries({ queryKey: ['hr-employees'] })
      qc.invalidateQueries({ queryKey: ['employees'] })
      setModalOpen(false)
      if (!editing) setCredentials({ name: emp.name, username: emp.login?.username ?? emp.code, password: d.password })
      else toast({ title: 'Employee updated' })
    },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  const roleLabel = (role?: string | null) => roles.find(r => r.role === role)?.label ?? role ?? '-'

  const columns: ColumnDef<Employee>[] = [
    { accessorKey: 'code', header: 'Employee ID', cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { accessorKey: 'name', header: 'Name' },
    { accessorKey: 'phone', header: 'Mobile', cell: ({ getValue }) => (getValue() as string) || '-' },
    { id: 'role', header: 'Role', cell: ({ row }) => roleLabel(row.original.login?.role) },
    { accessorKey: 'department', header: 'Department', cell: ({ getValue }) => (getValue() as string) || '-' },
    { id: 'shift', header: 'Shift', cell: ({ row }) => row.original.shift?.name || '-' },
    {
      id: 'login', header: 'Login',
      cell: ({ row }) => {
        const login = row.original.login
        if (!login) return <span className="text-xs text-muted-foreground">No login</span>
        if (!login.isActive) return <Badge variant="outline" className="text-xs">Blocked</Badge>
        return login.mustChangePassword
          ? <Badge variant="warning" className="text-xs">Initial password</Badge>
          : <Badge variant="success" className="text-xs">Active</Badge>
      },
    },
    { accessorKey: 'isActive', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() ? 'ACTIVE' : 'INACTIVE'} /> },
    {
      id: 'actions', header: '',
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => navigate(`/hr/employees/${row.original.id}`)}><Eye className="mr-2 h-4 w-4" />View</DropdownMenuItem>
            {editable && (
              <DropdownMenuItem onClick={() => { setEditing(row.original); setModalOpen(true) }}><Edit className="mr-2 h-4 w-4" />Edit</DropdownMenuItem>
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
          <Button onClick={() => { setEditing(null); setModalOpen(true) }}><Plus className="mr-2 h-4 w-4" />Add Employee</Button>
        )}
      />
      <DataTable
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
        searchPlaceholder="Search name, ID or mobile..."
        onRowClick={(row) => navigate(`/hr/employees/${row.id}`)}
      />
      <EmployeeFormModal
        open={modalOpen}
        onOpenChange={setModalOpen}
        editing={editing}
        onSubmit={(d) => mutation.mutate(d)}
        isPending={mutation.isPending}
      />
      <CredentialsModal credentials={credentials} onClose={() => setCredentials(null)} />
    </div>
  )
}
