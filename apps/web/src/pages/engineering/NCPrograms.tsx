import { useState } from 'react'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { ColumnDef } from '@tanstack/react-table'
import { Upload, Download, History, ExternalLink } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { NcVersionList } from '@/components/engineering/NcVersionList'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { engineeringApi } from '@/lib/api'
import { formatDate, getFileUrl } from '@/lib/utils'

type ProgramRow = {
  id: string
  programNo: string
  description: string | null
  isActive: boolean
  createdAt: string
  item: { name: string | null; code: string | null }
  machineType: string | null
  controller: string | null
  machine: { name: string | null; code: string | null } | null
  /** The RELEASED version (what operators get) */
  currentVersion: {
    id: string
    version: number
    filePath: string | null
    notes: string | null
    createdAt: string
  } | null
}

export default function NCPrograms() {
  const tableQuery = useTableQuery('pages-engineering-ncprograms')


  const navigate = useNavigate()
  const [historyProgram, setHistoryProgram] = useState<ProgramRow | null>(null)

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['nc-programs', ...tableQuery.queryKey],
    queryFn: () => engineeringApi.getNCPrograms({ ...tableQuery.params }),
    select: (d: any) => d,
  })

  const { data: historyData, isLoading: historyLoading } = useQuery({
    queryKey: ['nc-program-detail', historyProgram?.id],
    queryFn: () => engineeringApi.getNCProgram(historyProgram!.id),
    enabled: !!historyProgram,
  })

  const columns: ColumnDef<ProgramRow>[] = [
    {
      id: 'program',
      header: 'Program No.',
      cell: ({ row: { original: r } }) => (
        <div>
          <p className="font-mono font-medium text-sm">{r.programNo}</p>
          {r.description && <p className="text-xs text-muted-foreground truncate max-w-48">{r.description}</p>}
        </div>
      ), accessorFn: (record) => [record?.programNo, record?.description].filter(value => value !== null && value !== undefined).join(' ')},
    {
      id: 'item',
      header: 'Part / Item',
      cell: ({ row: { original: r } }) => (
        <div>
          <p className="font-medium text-sm">{r.item?.name || '-'}</p>
          <p className="text-xs text-muted-foreground font-mono">{r.item?.code}</p>
        </div>
      ), accessorFn: (record) => [record?.item?.name, record?.item?.code].filter(value => value !== null && value !== undefined).join(' ')},
    {
      id: 'machine',
      header: 'Machine type',
      cell: ({ row: { original: r } }) => (
        <div>
          <p className="text-sm">{r.machineType || '-'}{r.controller ? <span className="text-xs text-muted-foreground"> · {r.controller}</span> : null}</p>
          {r.machine?.code && <p className="text-xs text-muted-foreground font-mono">proven on {r.machine.code}</p>}
        </div>
      ), accessorFn: (record) => [record?.machineType, record?.controller, record?.machine?.code].filter(value => value !== null && value !== undefined).join(' ')},
    {
      id: 'version',
      header: 'Released',
      cell: ({ row: { original: r } }) => (
        r.currentVersion
          ? (
            <div className="flex items-center gap-1.5">
              <Badge variant="success" className="font-mono">v{r.currentVersion.version}</Badge>
              <Button
                variant="ghost"
                size="sm"
                className="h-6 px-1.5 text-xs"
                title="Open version detail"
                onClick={() => navigate(`/engineering/nc-programs/${r.id}/versions/${r.currentVersion!.id}`)}
              >
                <ExternalLink className="h-3 w-3" />
              </Button>
            </div>
          )
          : <span className="text-xs text-amber-700">None released</span>
      ), accessorFn: (record) => [record?.currentVersion, record?.currentVersion?.version].filter(value => value !== null && value !== undefined).join(' ')},
    {
      id: 'file',
      header: 'Download',
      cell: ({ row: { original: r } }) => {
        const url = getFileUrl(r.currentVersion?.filePath)
        return url ? (
          <a href={url} target="_blank" rel="noreferrer">
            <Button variant="ghost" size="sm"><Download className="h-3.5 w-3.5 mr-1" />NC File</Button>
          </a>
        ) : (
          <span className="text-xs text-muted-foreground">No file</span>
        )
      }, accessorFn: (record) => record?.currentVersion?.filePath},
    {
      id: 'date',
      header: 'Created',
      cell: ({ row: { original: r } }) => (
        <span className="text-xs text-muted-foreground">{formatDate(r.createdAt)}</span>
      ), accessorFn: (record) => record?.createdAt},
    {
      id: 'actions',
      header: '',
      cell: ({ row: { original: r } }) => (
        <Button variant="ghost" size="sm" onClick={() => setHistoryProgram(r)}>
          <History className="h-3.5 w-3.5 mr-1" />Versions
        </Button>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="NC Programs"
        description="Programs per routing step — new versions are drafts until proven out and released"
        breadcrumbs={[{ label: 'Engineering' }, { label: 'NC Programs' }]}
        actions={
          <Button onClick={() => navigate('/engineering/nc-programs/new')}>
            <Upload className="mr-2 h-4 w-4" />Upload Program
          </Button>
        }
      />

      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<ProgramRow>(params => engineeringApi.getNCPrograms({ ...params }))}
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: Math.ceil(data.total / data.pageSize) } : undefined}
        {...tableQuery.tableProps}
        searchable

        searchPlaceholder="Search by program no. or part..."
      />

      {/* Version History Modal */}
      <Modal
        open={!!historyProgram}
        onOpenChange={(o) => { if (!o) setHistoryProgram(null) }}
        title={`Version History — ${historyProgram?.programNo ?? ''}`}
        description={`${historyProgram?.item?.name ?? ''} · ${historyProgram?.machineType ?? ''} — Draft → Mark Proven (first piece OK) → Release`}
      >
        {!historyProgram ? null : historyLoading ? (
          <MachineLoader label="Loading programs..." />
        ) : (
          <div>
            <NcVersionList programId={historyProgram.id} versions={(historyData as any)?.versions ?? []} />
          </div>
        )}
      </Modal>
    </div>
  )
}
