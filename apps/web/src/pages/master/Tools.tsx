import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useMemo } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ImageOff, Plus } from 'lucide-react'
import { CatalogLayout, type CatalogChip, type CatalogEntry } from '@/components/master/CatalogLayout'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Button } from '@/components/ui/button'
import { masterApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { CUSTOM_TYPE_ICON, findToolType, ToolForm, toolTypeLabel } from './ToolForm'
import type { Tool } from '@/types'
import { MasterImportButton } from '@/components/shared/MasterImportDialog'

/** All three tool routes: the list alone (/master/tools), a new tool (/new) or one tool (/:id/edit). */
export default function Tools() {
  const { id } = useParams<{ id: string }>()
  const isNew = useLocation().pathname.endsWith('/new')
  const navigate = useNavigate()
  const { canEdit } = usePermissions()
  const editable = canEdit('master/tools')

  const { data, isLoading, error } = useQuery({
    queryKey: ['tools', 'catalog'],
    queryFn: () => masterApi.getTools({ page: 1, limit: 500 }),
  })
  const tools = useMemo<Tool[]>(() => data?.items ?? [], [data])

  const del = usePermanentDelete<Tool>('tools')
  const entries = useMemo<CatalogEntry[]>(() => tools.map((t) => ({
    id: t.id,
    code: t.code,
    name: t.name,
    subtitle: toolTypeLabel(t.toolType),
    badge: t.make,
    photo: t.imageUrl,
    icon: findToolType(t.toolType)?.icon ?? CUSTOM_TYPE_ICON,
    inactive: !t.isActive,
    tags: [...(t.imageUrl ? [] : ['no-photo']), ...(t.toolType ? [`type:${toolTypeLabel(t.toolType)}`] : [])],
  })), [tools])

  /** Every type in use: the built-in cards plus what was added, one entry however it was spelled */
  const typesInUse = useMemo(() => [...new Set(tools.map((t) => toolTypeLabel(t.toolType)).filter(Boolean))].sort(), [tools])

  const chips: CatalogChip[] = [
    { key: 'no-photo', label: 'No photo', group: 'photo', icon: ImageOff },
    ...typesInUse.map((label) => ({ key: `type:${label}`, label, group: 'type' })),
  ]

  const editing = id ? tools.find((t) => t.id === id) : undefined

  return (
    <CatalogLayout
      title="Tools"
      description="Cutting tools, holders and what each one costs"
      breadcrumbs={[{ label: 'Master Data' }, { label: 'Tools' }]}
      action={editable ? <div className="flex flex-wrap gap-2"><MasterImportButton master="tools" /><Button onClick={() => navigate('/master/tools/new')}><Plus className="mr-2 h-4 w-4" />New Tool</Button></div> : undefined}
      noun="tool"
      basePath="/master/tools"
      entries={entries}
      selection={{ isSelected: del.selection.isSelected, toggle: (rowId: string) => { const r = tools.find((x) => x.id === rowId); if (r) del.selection.toggle(r) }, button: del.button }}
      chips={chips}
      isLoading={isLoading}
      error={error ? 'Could not load the tools.' : undefined}
      selectedId={id}
      detailOpen={isNew || !!id}
      emptyDetail={editable ? <>Pick a tool from the list, or press <b>New Tool</b> at the top.</> : 'Pick a tool from the list.'}
    >
      {isNew && <ToolForm key="new" editing={null} typesInUse={typesInUse} />}
      {id && editing && <ToolForm key={editing.id} editing={editing} typesInUse={typesInUse} />}
      {id && !editing && (isLoading ? <MachineLoader label="Loading tool..." /> : <p className="p-6 text-sm text-muted-foreground">Tool not found.</p>)}
      {del.dialog}
    </CatalogLayout>
  )
}
