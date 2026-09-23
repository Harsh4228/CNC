import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { AlertTriangle, Undo2 } from 'lucide-react'
import { useState } from 'react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toast } from '@/components/ui/use-toast'
import { toolroomApi } from '@/lib/api'
import { formatCurrency, formatDateTime } from '@/lib/utils'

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

export default function ToolCrib() {
  const qc = useQueryClient()
  const [issuePage, setIssuePage] = useState(1)

  const { data: toolsData, isLoading } = useQuery({
    queryKey: ['toolroom-tools'],
    queryFn: () => toolroomApi.getTools(),
  })

  const { data: openIssues, isLoading: issuesLoading } = useQuery({
    queryKey: ['tool-issues', 'open', issuePage],
    queryFn: () => toolroomApi.getToolIssues({ status: 'open', page: issuePage, limit: 20 }),
  })

  const returnMutation = useMutation({
    mutationFn: (id: string) => toolroomApi.returnTool(id, {}),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['tool-issues'] }); toast({ title: 'Tool returned' }) },
    onError: (e: any) => toast({ title: 'Error', description: e?.response?.data?.message, variant: 'destructive' }),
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
    { accessorKey: 'toolType', header: 'Type', cell: ({ getValue }) => (getValue() as string) || '—' },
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
      cell: ({ getValue }) => <StatusBadge status={getValue() ? 'ACTIVE' : 'INACTIVE'} />,
    },
  ]

  const alertColumns: ColumnDef<ToolRow>[] = [
    { accessorKey: 'code', header: 'Code', cell: ({ getValue }) => <span className="font-mono">{getValue() as string}</span> },
    { accessorKey: 'name', header: 'Tool Name' },
    { accessorKey: 'toolType', header: 'Type', cell: ({ getValue }) => (getValue() as string) || '—' },
    { id: 'life', header: 'Life Left', cell: ({ row }) => lifeCell(row.original) },
    { id: 'alert', header: 'Alert', cell: () => <Badge variant="destructive">Low Life</Badge> },
  ]

  const issueColumns: ColumnDef<ToolIssueRow>[] = [
    { id: 'tool', header: 'Tool', cell: ({ row }) => <span className="font-mono">{row.original.toolCode ?? '—'}</span> },
    { accessorKey: 'toolName', header: 'Name', cell: ({ getValue }) => (getValue() as string) || '—' },
    { accessorKey: 'jcNo', header: 'Job Card', cell: ({ getValue }) => <span className="font-mono text-xs">{(getValue() as string) || '—'}</span> },
    { accessorKey: 'issuedToName', header: 'Issued To', cell: ({ getValue }) => (getValue() as string) || '—' },
    { accessorKey: 'outstandingQty', header: 'Qty Out' },
    { accessorKey: 'issuedAt', header: 'Issued At', cell: ({ getValue }) => <span className="text-xs">{formatDateTime(getValue() as string)}</span> },
    {
      id: 'actions', header: '',
      cell: ({ row }) => (
        <Button variant="outline" size="sm" onClick={() => returnMutation.mutate(row.original.id)} disabled={returnMutation.isPending}>
          <Undo2 className="mr-1 h-3 w-3" />Return
        </Button>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Tool Crib"
        description="Manage tool inventory and issuance"
        breadcrumbs={[{ label: 'Tool Room' }, { label: 'Tool Crib' }]}
      />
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
          <DataTable columns={toolColumns} data={tools} isLoading={isLoading} />
        </TabsContent>
        <TabsContent value="alerts" className="mt-4">
          <DataTable columns={alertColumns} data={lowLifeTools} emptyMessage="No tools with low life remaining" />
        </TabsContent>
        <TabsContent value="issued" className="mt-4">
          <DataTable
            columns={issueColumns}
            data={openIssues?.items ?? []}
            isLoading={issuesLoading}
            pagination={openIssues ? { page: openIssues.page, limit: openIssues.pageSize, total: openIssues.total, totalPages: openIssues.totalPages } : undefined}
            onPageChange={setIssuePage}
            emptyMessage="No tools currently issued"
          />
        </TabsContent>
      </Tabs>
    </div>
  )
}
