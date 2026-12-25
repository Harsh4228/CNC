import { useState } from 'react'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { CheckCircle } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { KPICard } from '@/components/shared/KPICard'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { hrApi } from '@/lib/api'
import { formatCurrency, formatDate } from '@/lib/utils'
import { IndianRupee, Users } from 'lucide-react'
import type { Incentive } from '@/types'
import { apiMessage } from '@/lib/errors'

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]
const YEARS = [2024, 2025, 2026]

export default function IncentiveCalculation() {
  const tableQuery = useTableQuery('pages-hr-incentive-calculation')
  const qc = useQueryClient()
  const now = new Date()
  const [month, setMonth] = useState(String(now.getMonth() + 1))
  const [year, setYear] = useState(String(now.getFullYear()))
  const [approveId, setApproveId] = useState<string | null>(null)

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['incentives', month, year, ...tableQuery.queryKey],
    queryFn: () => hrApi.getIncentives({ month: Number(month), year: Number(year), ...tableQuery.params }),
  })

  const [calculated, setCalculated] = useState(false)
  const calculateMutation = useMutation({
    mutationFn: () => hrApi.calculateIncentives({ month: Number(month), year: Number(year) }),
    onSuccess: (res: { count?: number; items?: unknown[] } | unknown[] | undefined) => {
      qc.invalidateQueries({ queryKey: ['incentives'] })
      const n = Array.isArray(res) ? res.length : res?.count ?? res?.items?.length
      setCalculated(true)
      toast(n === 0 ? { title: 'Nothing to pay this month', description: 'No operator logged production time in this month, so there are no incentives.' } : { title: 'Incentives calculated' })
    },
    onError: (error: unknown) => toast({ title: 'Error', description: apiMessage(error), variant: 'destructive' }),
  })

  const approveMutation = useMutation({
    mutationFn: (id: string) => hrApi.approveIncentive(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['incentives'] }); toast({ title: 'Incentive approved' }); setApproveId(null) },
  })

  const records: Incentive[] = data?.items || []
  // Totals come from the API (whole period, not just this page). Amounts are omitted for roles
  // that may not see pay data, so every amount cell tolerates a missing value.
  const summary = data?.summary
  const money = (v: unknown) => (v === undefined || v === null ? '-' : formatCurrency(Number(v)))

  const columns: ColumnDef<Incentive>[] = [
    {
      id: 'employee', header: 'Employee',
      cell: ({ row }) => row.original.employeeName
        ? <div><p className="font-medium text-sm">{row.original.employeeName}</p><p className="text-xs text-muted-foreground font-mono">{row.original.employeeCode}</p></div>
        : <span className="font-mono text-xs">{row.original.employeeId?.slice(0, 8)}…</span>, accessorFn: (record) => [record?.employeeName, record?.employeeCode, record?.employeeId].filter(value => value !== null && value !== undefined).join(' ')},
    {
      accessorKey: 'periodFrom', header: 'Period',
      cell: ({ row }) => <span className="whitespace-nowrap">{formatDate(row.original.periodFrom)} – {formatDate(row.original.periodTo)}</span>, meta: { filterType: 'date' }},
    { accessorKey: 'baseAmount', header: 'Base Amount', cell: ({ getValue }) => money(getValue()) , meta: { filterType: 'number' }},
    { accessorKey: 'efficiencyBonus', header: 'Efficiency Bonus', cell: ({ getValue }) => money(getValue()) , meta: { filterType: 'number' }},
    { accessorKey: 'qualityBonus', header: 'Quality Bonus', cell: ({ getValue }) => money(getValue()) , meta: { filterType: 'number' }},
    {
      accessorKey: 'totalAmount', header: 'Total',
      cell: ({ getValue }) => <span className="font-bold text-green-600">{money(getValue())}</span>, meta: { filterType: 'number' }},
    { accessorKey: 'status', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> , meta: { filterType: 'select' }},
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => row.original.status === 'DRAFT' ? (
        <Button size="sm" variant="outline" onClick={() => setApproveId(row.original.id)}>
          <CheckCircle className="mr-1 h-3 w-3" />Approve
        </Button>
      ) : null,
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Incentive Calculation"
        description="Calculate and approve operator production incentives"
        breadcrumbs={[{ label: 'HR' }, { label: 'Incentives' }]}
        actions={
          <div className="flex gap-2">
            <Select value={month} onValueChange={(value) => { setMonth(value); tableQuery.resetPage() }}>
              <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
              <SelectContent>
                {MONTHS.map((m, i) => <SelectItem key={i + 1} value={String(i + 1)}>{m}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={year} onValueChange={(value) => { setYear(value); tableQuery.resetPage() }}>
              <SelectTrigger className="w-24"><SelectValue /></SelectTrigger>
              <SelectContent>
                {YEARS.map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button onClick={() => calculateMutation.mutate()} disabled={calculateMutation.isPending}>
              {calculateMutation.isPending ? 'Calculating...' : 'Calculate'}
            </Button>
          </div>
        }
      />

      <div className="grid gap-4 sm:grid-cols-3">
        {summary?.totalAmount !== undefined && (
          <KPICard title="Total Incentive" value={formatCurrency(summary.totalAmount)} icon={IndianRupee} color="green" />
        )}
        <KPICard title="Records" value={summary?.count ?? records.length} icon={Users} color="blue" />
        <KPICard title="Approved" value={summary?.approvedCount ?? 0} icon={CheckCircle} color="green" />
      </div>

      <DataTable {...tableQuery.tableProps}
        capabilities={data?.tableCapabilities}
        error={error instanceof Error ? error.message : undefined}
        onRetry={() => { void refetch() }}
        onExport={() => tableQuery.exportAll<Incentive>(params => hrApi.getIncentives({ month: Number(month), year: Number(year), ...params }))}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        columns={columns}
        data={records}
        isLoading={isLoading}
        emptyMessage={calculated ? 'No incentives for this month: no operator logged production time in it.' : 'No incentives for this month yet. Press Calculate to work them out from production time.'}
      />

      <ConfirmDialog
        open={!!approveId}
        onOpenChange={(o) => !o && setApproveId(null)}
        title="Approve Incentive"
        description="Approve this incentive payment? This will mark it for payroll processing."
        onConfirm={() => approveId && approveMutation.mutate(approveId)}
        isLoading={approveMutation.isPending}
        confirmLabel="Approve"
        variant="default"
      />
    </div>
  )
}
