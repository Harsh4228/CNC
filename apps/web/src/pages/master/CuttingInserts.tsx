import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useMemo } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, CircleDot, ImageOff, Plus } from 'lucide-react'
import { CatalogLayout, type CatalogChip, type CatalogEntry } from '@/components/master/CatalogLayout'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Button } from '@/components/ui/button'
import { masterApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { InsertForm } from './InsertForm'
import type { CuttingInsert } from '@/types'
import { MasterImportButton } from '@/components/shared/MasterImportDialog'

const CHIPS: CatalogChip[] = [
  { key: 'low-stock', label: 'Low stock', group: 'stock', icon: AlertTriangle },
  { key: 'no-photo', label: 'No photo', group: 'photo', icon: ImageOff },
]

/** All three insert routes: the list alone, a new insert (/new) or one insert (/:id/edit). */
export default function CuttingInserts() {
  const { id } = useParams<{ id: string }>()
  const isNew = useLocation().pathname.endsWith('/new')
  const navigate = useNavigate()
  const editable = usePermissions().can('tools.edit')

  const { data, isLoading, error } = useQuery({
    queryKey: ['cutting-inserts', 'catalog'],
    queryFn: () => masterApi.getCuttingInserts({ page: 1, limit: 500 }),
  })
  const inserts = useMemo<CuttingInsert[]>(() => data?.items ?? [], [data])

  const del = usePermanentDelete<CuttingInsert>('cutting-inserts')
  const entries = useMemo<CatalogEntry[]>(() => inserts.map((i) => ({
    id: i.id,
    code: i.code,
    name: i.name,
    subtitle: [i.grade, `${i.cuttingEdges} edge${i.cuttingEdges === 1 ? '' : 's'}`].filter(Boolean).join(' · '),
    badge: i.make,
    photo: i.imageUrl,
    icon: CircleDot,
    inactive: !i.isActive,
    tags: [...(i.imageUrl ? [] : ['no-photo']), ...(i.currentStock <= i.minStockQty ? ['low-stock'] : [])],
  })), [inserts])

  const editing = id ? inserts.find((i) => i.id === id) : undefined

  return (
    <CatalogLayout
      title="Cutting Inserts"
      description="Your insert catalog and stock"
      breadcrumbs={[{ label: 'Master Data' }, { label: 'Cutting Inserts' }]}
      action={editable ? <div className="flex flex-wrap gap-2"><MasterImportButton master="cutting-inserts" /><Button onClick={() => navigate('/master/cutting-inserts/new')}><Plus className="mr-2 h-4 w-4" />New Insert</Button></div> : undefined}
      noun="insert"
      basePath="/master/cutting-inserts"
      entries={entries}
      selection={{ isSelected: del.selection.isSelected, toggle: (rowId: string) => { const r = inserts.find((x) => x.id === rowId); if (r) del.selection.toggle(r) }, button: del.button }}
      chips={CHIPS}
      isLoading={isLoading}
      error={error ? 'Could not load the inserts.' : undefined}
      selectedId={id}
      detailOpen={isNew || !!id}
      emptyDetail={editable ? <>Pick an insert from the list, or press <b>New Insert</b> at the top.</> : 'Pick an insert from the list.'}
    >
      {isNew && <InsertForm key="new" editing={null} />}
      {id && editing && <InsertForm key={editing.id} editing={editing} />}
      {id && !editing && (isLoading ? <MachineLoader label="Loading insert..." /> : <p className="p-6 text-sm text-muted-foreground">Insert not found.</p>)}
      {del.dialog}
    </CatalogLayout>
  )
}
