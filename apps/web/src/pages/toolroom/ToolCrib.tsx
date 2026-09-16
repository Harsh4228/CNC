import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Wrench, ArrowUpDown, AlertTriangle } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toast } from '@/components/ui/use-toast'
import { toolroomApi } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import type { Tool } from '@/types'

export default function ToolCrib() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)

  const { data: toolsData, isLoading } = useQuery({
    queryKey: ['tools-crib', page],
    queryFn: () => toolroomApi.getToolIssues({ page, limit: 20 }),
  })

  const { data: activeIssues } = useQuery({
    queryKey: ['tool-issues', 'active'],
    queryFn: () => toolroomApi.getToolIssues({ page: 1, limit: 50 }),
  })

  const returnMutation = useMutation({
    mutationFn: (id: string) => toolroomApi.returnTool(id, {}),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['tool-issues'] }); toast({ title: 'Tool returned' }) },
  })

  const tools: Tool[] = Array.isArray(toolsData) ? toolsData : (toolsData?.items || [])
  const activeTools = Array.isArray(activeIssues) ? activeIssues : (activeIssues?.items || [])
  const lowLifeTools = tools.filter((t) => t.lifeLowAlert)

  const toolColumns: ColumnDef<Tool>[] = [
    { accessorKey: 'code', header: 'Code', cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { accessorKey: 'name', header: 'Name' },
    { accessorKey: 'toolType', header: 'Type', cell: ({ getValue }) => (getValue() as string) || '—' },
    {
      accessorKey: 'currentLifeRemaining', header: 'Life Remaining',
      cell: ({ getValue, row }) => {
        const remaining = Number(getValue() ?? 0)
        const low = row.original.lifeLowAlert
        return (
          <span className={low ? 'text-red-600 font-medium flex items-center gap-1' : 'font-medium'}>
            {low && <AlertTriangle className="h-3 w-3" />}
            {remaining} {row.original.lifeUnit}
          </span>
        )
      },
    },
    {
      accessorKey: 'isActive', header: 'Status',
      cell: ({ getValue }) => <StatusBadge status={getValue() ? 'ACTIVE' : 'INACTIVE'} />,
    },
  ]

  const issueColumns: ColumnDef<any>[] = [
    { accessorKey: 'code', header: 'Code', cell: ({ getValue }) => <span className="font-mono">{getValue() as string}</span> },
    { accessorKey: 'name', header: 'Tool Name' },
    { accessorKey: 'toolType', header: 'Type', cell: ({ getValue }) => (getValue() as string) || '—' },
    {
      accessorKey: 'currentLifeRemaining', header: 'Life Left',
      cell: ({ getValue }) => <span className="font-medium">{Number(getValue() ?? 0)}</span>,
    },
    {
      id: 'alert', header: 'Alert',
      cell: ({ row }) => row.original.lifeLowAlert
        ? <Badge variant="destructive">Low Life</Badge>
        : <Badge variant="outline">OK</Badge>,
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
        </TabsList>
        <TabsContent value="tools" className="mt-4">
          <DataTable
            columns={toolColumns}
            data={tools}
            isLoading={isLoading}
            pagination={toolsData && !Array.isArray(toolsData)
              ? { page: toolsData.page, limit: toolsData.pageSize, total: toolsData.total, totalPages: toolsData.totalPages }
              : undefined}
            onPageChange={setPage}
          />
        </TabsContent>
        <TabsContent value="alerts" className="mt-4">
          <DataTable
            columns={issueColumns}
            data={lowLifeTools}
            emptyMessage="No tools with low life remaining"
          />
        </TabsContent>
      </Tabs>
    </div>
  )
}
