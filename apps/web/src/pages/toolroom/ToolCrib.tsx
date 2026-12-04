import { useTableQuery } from '@/hooks/useTableQuery'
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FormField } from '@/components/shared/FormField'
import { Modal } from '@/components/shared/Modal'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ColumnDef } from '@tanstack/react-table'
import { AlertTriangle, Undo2 } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toast } from '@/components/ui/use-toast'
import { toolroomApi } from '@/lib/api'
import { formatCurrency, formatDateTime } from '@/lib/utils'
import { apiMessage } from '@/lib/errors'

/** Row shape from GET /toolroom/tools — life % and low-life alert are computed by the API. */
type ToolRow = {
  id: string
  code: string
  name: string
  toolType?: string | null
  lifeUnit: 'HOURS' | 'PIECES'
  totalLife?: string | null
  currentLifeRemaining?: string | null
  lifeRemainingPct: number | null
  lifeLowAlert: boolean
  /** Only present for cost roles (ADMIN / MANAGER / FINANCE). */
  costPerUnit?: string | null
  isActive: boolean
}

type ToolIssueRow = {
  id: string
  toolCode?: string | null
  toolName?: string | null
  jcNo?: string | null
  issuedToName?: string | null
  issuedQty: number
  outstandingQty: number
  issuedAt: string
}

/** embedded: a tab of Tool Room → Tooling (no page header of its own) */
export default function ToolCrib({ embedded = false }: { embedded?: boolean } = {}) {
  const tableQuery = useTableQuery('pages-toolroom-tool-crib-3')


  const qc = useQueryClient()

  const { data: toolsData, isLoading , error: tableReadError0, refetch: retryReadTable0 } = useQuery({
    queryKey: ['toolroom-tools'],
    queryFn: () => toolroomApi.getTools(),
  })

  const { data: openIssues, isLoading: issuesLoading , error: tableError2, refetch: retryTable2 } = useQuery({
    queryKey: ['tool-issues', 'open', ...tableQuery.queryKey],
    queryFn: () => toolroomApi.getToolIssues({ status: 'open', ...tableQuery.params }),
  })

  const [returning, setReturning] = useState<ToolIssueRow | null>(null)
  const [returnQty, setReturnQty] = useState('')
  const [condition, setCondition] = useState('GOOD')
  const returnMutation = useMutation({
    mutationFn: () => toolroomApi.returnTool(returning!.id, { returnedQty: Number(returnQty), conditionOnReturn: condition }),
    onSuccess: () => {
      for (const k of ['tool-issues', 'tooling-stock', 'toolroom-tools']) qc.invalidateQueries({ queryKey: [k] })
      toast({ title: 'Tool returned', description: condition === 'GOOD' ? 'Back in stock.' : 'Recorded. It does not go back in stock.' })
      setReturning(null)
    },
    onError: (e: unknown) => toast({ title: 'Error', description: apiMessage(e), variant: 'destructive' }),
  })

  const tools: ToolRow[] = Array.isArray(toolsData) ? toolsData : (toolsData?.items ?? [])
  const lowLifeTools = tools.filter((t) => t.lifeLowAlert)
  const showCost = tools.some((t) => t.costPerUnit !== undefined)

  const lifeCell = (t: ToolRow) => (
    <span className={t.lifeLowAlert ? 'text-red-600 font-medium flex items-center gap-1' : 'font-medium'}>
      {t.lifeLowAlert && <AlertTriangle className="h-3 w-3" />}
      {t.currentLifeRemaining != null ? Number(t.currentLifeRemaining) : '—'} {t.lifeUnit}
      {t.lifeRemainingPct != null && <span className="text-muted-foreground font-normal">({t.lifeRemainingPct}%)</span>}
    </span>
  )

  const toolColumns: ColumnDef<ToolRow>[] = [
    { accessorKey: 'code', header: 'Code', cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { accessorKey: 'name', header: 'Name' },
    { accessorKey: 'toolType', header: 'Type', cell: ({ getValue }) => (getValue() as string) || '—' , meta: { filterType: 'select' }},
    { accessorKey: 'stockQty', header: 'In stock', cell: ({ getValue }) => <span className="font-medium tabular-nums">{Number(getValue()) || 0}</span> , meta: { filterType: 'number' }},
    { id: 'life', header: 'Life Remaining', cell: ({ row }) => lifeCell(row.original) },
    ...(showCost
      ? [{
        id: 'cost', header: 'Cost / Unit',
        cell: ({ row }: { row: { original: ToolRow } }) =>
          row.original.costPerUnit != null ? formatCurrency(Number(row.original.costPerUnit)) : '—',
      } as ColumnDef<ToolRow>]
      : []),
    {
      accessorKey: 'isActive', header: 'Status',
      cell: ({ getValue }) => <StatusBadge status={getValue() ? 'ACTIVE' : 'INACTIVE'} />, meta: { filterType: 'select' }},
  ]

  const alertColumns: ColumnDef<ToolRow>[] = [
    { accessorKey: 'code', header: 'Code', cell: ({ getValue }) => <span className="font-mono">{getValue() as string}</span> },
    { accessorKey: 'name', header: 'Tool Name' },
    { accessorKey: 'toolType', header: 'Type', cell: ({ getValue }) => (getValue() as string) || '—' , meta: { filterType: 'select' }},
    { id: 'life', header: 'Life Left', cell: ({ row }) => lifeCell(row.original) },
    { id: 'alert', header: 'Alert', cell: () => <Badge variant="destructive">Low Life</Badge> },
  ]

  const issueColumns: ColumnDef<ToolIssueRow>[] = [
    { id: 'tool', header: 'Tool', cell: ({ row }) => <span className="font-mono">{row.original.toolCode ?? '—'}</span> , accessorFn: (record) => record?.toolCode},
    { accessorKey: 'toolName', header: 'Name', cell: ({ getValue }) => (getValue() as string) || '—' },
    { accessorKey: 'jcNo', header: 'Job Card', cell: ({ getValue }) => <span className="font-mono text-xs">{(getValue() as string) || '—'}</span> },
    { accessorKey: 'issuedToName', header: 'Issued To', cell: ({ getValue }) => (getValue() as string) || '—' },
    { accessorKey: 'outstandingQty', header: 'Qty Out' , meta: { filterType: 'number' }},
    { accessorKey: 'issuedAt', header: 'Issued At', cell: ({ getValue }) => <span className="text-xs">{formatDateTime(getValue() as string)}</span> , meta: { filterType: 'date' }},
    {
      id: 'actions', header: '',
      cell: ({ row }) => (
        <Button variant="outline" size="sm" onClick={() => { setReturnQty(String(row.original.outstandingQty)); setCondition('GOOD'); setReturning(row.original) }}>
          <Undo2 className="mr-1 h-3 w-3" />Return
        </Button>
      ),
    },
  ]

  return (
    <div>
      {!embedded && <PageHeader
        title="Tool Crib"
        description="Manage tool inventory and issuance"
        breadcrumbs={[{ label: 'Tool Room' }, { label: 'Tool Crib' }]}
      />}
      <Tabs defaultValue="tools">
        <TabsList>
          <TabsTrigger value="tools">All Tools ({tools.length})</TabsTrigger>
          <TabsTrigger value="alerts">
            Low Life Alerts
            {lowLifeTools.length > 0 && (
              <Badge variant="destructive" className="ml-2 h-5 w-5 rounded-full p-0 text-xs flex items-center justify-center">
                {lowLifeTools.length}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="issued">Issued ({openIssues?.total ?? 0})</TabsTrigger>
        </TabsList>
        <TabsContent value="tools" className="mt-4">
          <DataTable error={tableReadError0 ? String(tableReadError0) : undefined} onRetry={() => { void retryReadTable0() }} tableId="pages-toolroom-tool-crib-1" columns={toolColumns} data={tools} isLoading={isLoading} />
        </TabsContent>
        <TabsContent value="alerts" className="mt-4">
          <DataTable error={tableReadError0 ? String(tableReadError0) : undefined} onRetry={() => { void retryReadTable0() }} tableId="pages-toolroom-tool-crib-2" columns={alertColumns} data={lowLifeTools} emptyMessage="No tools with low life remaining" />
        </TabsContent>
        <TabsContent value="issued" className="mt-4">
          <DataTable error={tableError2 ? String(tableError2) : undefined} onRetry={() => { void retryTable2() }} capabilities={openIssues?.tableCapabilities} onExport={() => tableQuery.exportAll<ToolIssueRow>(params => toolroomApi.getToolIssues({ status: 'open', ...params }))}
            columns={issueColumns}
            data={openIssues?.items ?? []}
            isLoading={issuesLoading}
            pagination={openIssues ? { page: openIssues.page, limit: openIssues.pageSize, total: openIssues.total, totalPages: openIssues.totalPages } : undefined}
            {...tableQuery.tableProps}
            emptyMessage="No tools currently issued"
          />
        </TabsContent>
      </Tabs>
      <Modal
        open={!!returning}
        onOpenChange={(o) => { if (!o) setReturning(null) }}
        title={`Return: ${returning?.toolCode ?? ''}`}
        description={returning ? `${returning.outstandingQty} out with ${returning.issuedToName ?? 'the operator'}` : undefined}
        size="sm"
        footer={<>
          <Button type="button" variant="outline" onClick={() => setReturning(null)}>Cancel</Button>
          <Button type="button" disabled={returnMutation.isPending || !(Number(returnQty) >= 0) || returnQty === ''} onClick={() => returnMutation.mutate()}>Return</Button>
        </>}
      >
        <div className="space-y-3">
          <FormField label="Quantity" required><Input aria-label="Quantity returned" type="number" min="0" step="1" value={returnQty} onChange={(e) => setReturnQty(e.target.value)} /></FormField>
          <FormField label="Condition" required hint="Only a good tool goes back in stock.">
            <Select value={condition} onValueChange={setCondition}>
              <SelectTrigger aria-label="Condition"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="GOOD">Good</SelectItem>
                <SelectItem value="WORN">Worn</SelectItem>
                <SelectItem value="BROKEN">Broken</SelectItem>
              </SelectContent>
            </Select>
          </FormField>
        </div>
      </Modal>
    </div>
  )
}
