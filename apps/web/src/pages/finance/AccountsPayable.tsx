// Finance → Accounts payable: the vendors' bills as we receive them, what we still owe each, and how old it is.
// A bill is entered from the vendor's paper bill or a goods receipt (New vendor bill); payments, debit notes and the
// vendor's credit are on the bill's own page. Vendors that owe us (a debit note after we paid) are listed above.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { AlertTriangle, FileText, HandCoins, IndianRupee, Plus } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { KPICard } from '@/components/shared/KPICard'
import { Button } from '@/components/ui/button'
import { useTableQuery } from '@/hooks/useTableQuery'
import { usePermissions } from '@/hooks/usePermissions'
import { financeApi, type VendorBillRow } from '@/lib/api/dispatch'
import { cn, formatCurrency, formatDate } from '@/lib/utils'
import { VendorCreditDialog } from '@/components/finance/VendorCreditDialog'

export default function AccountsPayable() {
  const navigate = useNavigate()
  const tableQuery = useTableQuery('pages-finance-accounts-payable')
  const { can } = usePermissions()
  const canEdit = can('finance.edit')
  const [creditOf, setCreditOf] = useState<string | null>(null)

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['payables', ...tableQuery.queryKey],
    queryFn: () => financeApi.getPayables({ ...tableQuery.params }),
  })
  const { data: credits } = useQuery({ queryKey: ['vendor-credits'], queryFn: financeApi.getVendorCredits })
  const summary = data?.summary

  const columns: ColumnDef<VendorBillRow>[] = [
    { accessorKey: 'vendorBillNo', header: "Vendor's bill no.", cell: ({ row }) => <span className="font-mono font-medium">{row.original.vendorBillNo}</span> },
    { accessorKey: 'billNo', header: 'Our no.', cell: ({ getValue }) => <span className="font-mono text-xs text-muted-foreground">{getValue() as string}</span> },
    { accessorKey: 'vendorName', header: 'Vendor' },
    { accessorKey: 'billDate', header: 'Bill date', cell: ({ getValue }) => formatDate(getValue() as string), meta: { filterType: 'date' } },
    {
      accessorKey: 'dueDate', header: 'Due', meta: { filterType: 'date' },
      cell: ({ row }) => (
        <span className={cn(row.original.isOverdue && 'font-medium text-red-600')}>
          {row.original.dueDate ? formatDate(row.original.dueDate) : '—'}
          {row.original.isOverdue && <span className="ml-1 text-xs">({row.original.daysOverdue} d late)</span>}
        </span>
      ),
    },
    { accessorKey: 'totalAmount', header: 'Bill amount', cell: ({ getValue }) => formatCurrency(Number(getValue())), meta: { filterType: 'number' } },
    { accessorKey: 'paidAmount', header: 'Paid', cell: ({ getValue }) => <span className="text-green-700">{formatCurrency(Number(getValue()))}</span>, meta: { filterType: 'number' } },
    {
      accessorKey: 'balanceDue', header: 'We owe', meta: { filterType: 'number' },
      // below zero: a debit note after we paid — the vendor owes us that much
      cell: ({ row }) => {
        const b = row.original.balanceDue
        if (row.original.status === 'CANCELLED') return <span className="text-muted-foreground">—</span>
        return b < 0
          ? <span className="font-bold text-emerald-700" title="A debit note was issued after we paid">They owe {formatCurrency(-b)}</span>
          : <span className={cn('font-bold', b > 0 ? 'text-red-600' : 'text-green-700')}>{formatCurrency(b)}</span>
      },
    },
    { accessorKey: 'status', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} />, meta: { filterType: 'select' } },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Accounts Payable"
        description="Vendors' bills, what we still owe them and when it is due"
        breadcrumbs={[{ label: 'Finance' }, { label: 'Accounts Payable' }]}
        actions={canEdit ? <Button onClick={() => navigate('/finance/ap/new')}><Plus className="mr-1 h-4 w-4" />New vendor bill</Button> : undefined}
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KPICard title="We owe vendors" value={formatCurrency(summary?.totalPayable ?? 0)} icon={IndianRupee} color="blue" />
        <KPICard title="Overdue" value={formatCurrency(summary?.overdueAmount ?? 0)} icon={AlertTriangle} color="red" />
        <KPICard title="Open bills" value={summary?.openCount ?? 0} icon={FileText} color="orange" />
        <KPICard title="Vendors owe us" value={formatCurrency(credits?.total ?? 0)} icon={HandCoins} color="green" />
      </div>

      {(credits?.items.length ?? 0) > 0 && (
        <div className="rounded-lg border bg-card p-3">
          <p className="text-sm font-semibold">Vendors that owe us</p>
          <p className="mb-2 text-xs text-muted-foreground">Debit notes issued on bills we had already paid. Take it off their next bill, or record them paying it back.</p>
          <ul className="divide-y text-sm">
            {(credits?.items ?? []).map(c => (
              <li key={c.vendorId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="font-medium">{c.vendorName}</span>
                <span className="flex items-center gap-3">
                  <span className="font-bold text-emerald-700">{formatCurrency(c.credit)}</span>
                  <Button size="sm" variant="outline" onClick={() => setCreditOf(c.vendorId)}>Use or receive</Button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <VendorCreditDialog vendorId={creditOf} onClose={() => setCreditOf(null)} canEdit={canEdit} />

      {(summary?.ageing.length ?? 0) > 0 && (
        <div className="grid grid-cols-2 gap-3 rounded-lg border bg-card p-3 text-sm md:grid-cols-5">
          {(summary?.ageing ?? []).map(b => (
            <div key={b.bucket}>
              <p className="text-xs text-muted-foreground">{b.label === 'Not due' ? 'Not due yet' : `${b.label} late`}</p>
              <p className={cn('font-semibold', b.bucket !== 'NOT_DUE' && b.amount > 0 && 'text-red-600')}>{formatCurrency(b.amount)}</p>
            </div>
          ))}
        </div>
      )}

      <DataTable
        error={error ? String(error) : undefined} onRetry={() => { void refetch() }} capabilities={data?.tableCapabilities}
        onExport={() => tableQuery.exportAll<VendorBillRow>(params => financeApi.getPayables({ ...params }))}
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
        searchable
        searchPlaceholder="Search by bill number or vendor…"
        onRowClick={(r) => navigate(`/finance/ap/${r.id}`)}
        emptyMessage={canEdit ? 'No vendor bills yet. Enter one with "New vendor bill" above.' : 'No vendor bills yet.'}
      />
    </div>
  )
}
