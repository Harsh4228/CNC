import { useTableQuery } from '@/hooks/useTableQuery'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Input } from '@/components/ui/input'
import { adminApi } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import { Eye } from 'lucide-react'
import type { AuditLog } from '@/types'

const ACTION_COLORS: Record<string, string> = {
  CREATE: 'text-green-600',
  UPDATE: 'text-blue-600',
  DELETE: 'text-red-600',
  LOGIN: 'text-purple-600',
  LOGOUT: 'text-gray-500',
  APPROVE: 'text-emerald-600',
  REJECT: 'text-red-600',
}

export default function AuditLogs() {
  const tableQuery = useTableQuery('pages-admin-audit-logs')


  const search = tableQuery.tableProps.serverQuery.search
  const setSearch = (search: string) => tableQuery.tableProps.onQueryChange({ ...tableQuery.tableProps.serverQuery, search, page: 1 })
  const [entityType, setEntityType] = useState('')
  const [action, setAction] = useState('')
  const [selected, setSelected] = useState<AuditLog | null>(null)

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['audit-logs', entityType, action, ...tableQuery.queryKey],
    queryFn: () => adminApi.getAuditLogs({ ...(entityType && { entityType }), ...(action && { action }), ...tableQuery.params }),
  })

  const columns: ColumnDef<AuditLog>[] = [
    {
      accessorKey: 'createdAt',
      header: 'Timestamp',
      cell: ({ getValue }) => (
        <span className="font-mono text-xs">{formatDateTime(getValue() as string)}</span>
      ), meta: { filterType: 'date' }},
    {
      id: 'user',
      header: 'User',
      cell: ({ row }) => (
        <span className="font-mono text-xs text-muted-foreground">
          {(row.original as AuditLog & { userEmail?: string | null }).userEmail || (row.original.userId || '').slice(0, 8)}
        </span>
      ), accessorFn: (record) => record?.userId},
    {
      accessorKey: 'action',
      header: 'Action',
      cell: ({ getValue }) => {
        const a = getValue() as string
        const color = ACTION_COLORS[a] || ''
        return <span className={['font-semibold text-sm', color].filter(Boolean).join(' ')}>{a}</span>
      },
    },
    {
      accessorKey: 'entityType',
      header: 'Entity Type', meta: { filterType: 'select' }},
    {
      accessorKey: 'entityId',
      header: 'Entity ID',
      cell: ({ getValue }) => (
        <span className="font-mono text-xs">{(getValue() as string || '').slice(0, 8)}</span>
      ),
    },
    {
      accessorKey: 'ipAddress',
      header: 'IP',
      cell: ({ getValue }) => (
        <span className="font-mono text-xs">{(getValue() as string) || '-'}</span>
      ),
    },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        <Button variant="ghost" size="sm" onClick={() => setSelected(row.original)}>
          <Eye className="h-3 w-3" />
        </Button>
      ),
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Audit Logs"
        description="Complete trail of all user actions in the system"
        breadcrumbs={[{ label: 'Admin' }, { label: 'Audit Logs' }]}
      />

      <div className="flex gap-3 flex-wrap">
        <Input
          placeholder="Search by user, entity..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="max-w-xs"
        />
        <Select value={entityType} onValueChange={setEntityType}>
          <SelectTrigger className="w-40"><SelectValue placeholder="Entity Type" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="">All Entities</SelectItem>
            <SelectItem value="Customer">Customer</SelectItem>
            <SelectItem value="SalesOrder">Sales Order</SelectItem>
            <SelectItem value="WorkOrder">Work Order</SelectItem>
            <SelectItem value="Invoice">Invoice</SelectItem>
            <SelectItem value="User">User</SelectItem>
            <SelectItem value="PurchaseOrder">Purchase Order</SelectItem>
          </SelectContent>
        </Select>
        <Select value={action} onValueChange={setAction}>
          <SelectTrigger className="w-36"><SelectValue placeholder="Action" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="">All Actions</SelectItem>
            <SelectItem value="CREATE">Create</SelectItem>
            <SelectItem value="UPDATE">Update</SelectItem>
            <SelectItem value="DELETE">Delete</SelectItem>
            <SelectItem value="LOGIN">Login</SelectItem>
            <SelectItem value="APPROVE">Approve</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<AuditLog>(params => adminApi.getAuditLogs({ ...(entityType && { entityType }), ...(action && { action }), ...params }))}
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
      />

      <Modal open={!!selected} onOpenChange={(o) => !o && setSelected(null)} title="Audit Log Detail" size="lg">
        {selected && (
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <span className="text-muted-foreground">Timestamp</span>
                <p className="font-mono">{formatDateTime(selected.createdAt)}</p>
              </div>
              <div>
                <span className="text-muted-foreground">User ID</span>
                <p className="font-mono text-xs">{selected.userId || '-'}</p>
              </div>
              <div>
                <span className="text-muted-foreground">Action</span>
                <p className={['font-bold', ACTION_COLORS[selected.action] || ''].filter(Boolean).join(' ')}>
                  {selected.action}
                </p>
              </div>
              <div>
                <span className="text-muted-foreground">Entity</span>
                <p>{selected.entityType} #{selected.entityId}</p>
              </div>
              <div>
                <span className="text-muted-foreground">IP Address</span>
                <p className="font-mono">{selected.ipAddress || '-'}</p>
              </div>
            </div>
            {selected.oldValuesJson && (
              <div>
                <p className="text-muted-foreground mb-1 font-medium">Previous Values</p>
                <pre className="bg-muted rounded p-3 text-xs overflow-auto max-h-40">
                  {JSON.stringify(selected.oldValuesJson, null, 2)}
                </pre>
              </div>
            )}
            {selected.newValuesJson && (
              <div>
                <p className="text-muted-foreground mb-1 font-medium">New Values</p>
                <pre className="bg-muted rounded p-3 text-xs overflow-auto max-h-40">
                  {JSON.stringify(selected.newValuesJson, null, 2)}
                </pre>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}
