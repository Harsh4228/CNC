import { useState } from 'react'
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

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]
const YEARS = [2024, 2025, 2026]

export default function IncentiveCalculation() {
  const qc = useQueryClient()
  const now = new Date()
  const [month, setMonth] = useState(String(now.getMonth() + 1))
  const [year, setYear] = useState(String(now.getFullYear()))
  const [approveId, setApproveId] = useState<string | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['incentives', month, year],
    queryFn: () => hrApi.getIncentives({ month: Number(month), year: Number(year) }),
  })

  const calculateMutation = useMutation({
    mutationFn: () => hrApi.calculateIncentives({ month: Number(month), year: Number(year) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['incentives'] }); toast({ title: 'Incentives calculated' }) },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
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
        : <span className="font-mono text-xs">{row.original.employeeId?.slice(0, 8)}…</span>,
    },
    {
      accessorKey: 'periodFrom', header: 'Period From',
      cell: ({ getValue }) => formatDate(getValue() as string),
    },
    {
      accessorKey: 'periodTo', header: 'Period To',
      cell: ({ getValue }) => formatDate(getValue() as string),
    },
    { accessorKey: 'baseAmount', header: 'Base Amount', cell: ({ getValue }) => money(getValue()) },
    { accessorKey: 'efficiencyBonus', header: 'Efficiency Bonus', cell: ({ getValue }) => money(getValue()) },
    { accessorKey: 'qualityBonus', header: 'Quality Bonus', cell: ({ getValue }) => money(getValue()) },
    {
      accessorKey: 'totalAmount', header: 'Total',
      cell: ({ getValue }) => <span className="font-bold text-green-600">{money(getValue())}</span>,
    },
    { accessorKey: 'status', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> },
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
            <Select value={month} onValueChange={setMonth}>
              <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
              <SelectContent>
                {MONTHS.map((m, i) => <SelectItem key={i + 1} value={String(i + 1)}>{m}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={year} onValueChange={setYear}>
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

      <div className="grid grid-cols-3 gap-4">
        {summary?.totalAmount !== undefined && (
          <KPICard title="Total Incentive" value={formatCurrency(summary.totalAmount)} icon={IndianRupee} color="green" />
        )}
        <KPICard title="Records" value={summary?.count ?? records.length} icon={Users} color="blue" />
        <KPICard title="Approved" value={summary?.approvedCount ?? 0} icon={CheckCircle} color="green" />
      </div>

      <DataTable
        columns={columns}
        data={records}
        isLoading={isLoading}
        emptyMessage="No incentive data. Click Calculate to generate."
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
