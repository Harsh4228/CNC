/** CAM tool library: the tools CAM may use, with holder, size, stick-out and cutting data per material group. */
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { DataTable } from '@/components/shared/DataTable'
import { FormField } from '@/components/shared/FormField'
import { Modal } from '@/components/shared/Modal'
import { PageHeader } from '@/components/shared/PageHeader'
import { usePermissions } from '@/hooks/usePermissions'
import {
  CAM_MATERIAL_GROUPS, CAM_TOOL_KINDS, camToolApi, type CamCuttingRow, type CamHolder, type CamLibraryTool, type CamToolKind,
} from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { toolLifeState } from '@/lib/toolLife'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'

const SELECT = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm'
const kindLabel = (k: CamToolKind) => CAM_TOOL_KINDS.find(x => x[0] === k)?.[1] ?? k
const num = (s: string) => (s.trim() === '' ? null : Number(s))
const txt = (v: string | number | null | undefined) => (v === null || v === undefined ? '' : String(Number(v) === Number(v) && v !== '' ? Number(v) : v))

export default function CamToolLibrary() {
  const canEdit = usePermissions().can('cam.use')
  const [toolDialog, setToolDialog] = useState<CamLibraryTool | 'new' | null>(null)
  const [holderDialog, setHolderDialog] = useState<CamHolder | 'new' | null>(null)
  const tools = useQuery({ queryKey: ['cam-tool-library', 'all'], queryFn: () => camToolApi.list({ includeInactive: true }) })
  const holders = useQuery({ queryKey: ['cam-holders'], queryFn: camToolApi.holders })

  const toolCols: ColumnDef<CamLibraryTool>[] = [
    { id: 'code', header: 'Tool', accessorKey: 'code', cell: ({ row: { original: r } }) => <span><span className="font-mono font-semibold">{r.code}</span> {r.name}</span> },
    { id: 'kind', header: 'Type', accessorFn: r => kindLabel(r.kind) },
    { id: 'dia', header: 'Diameter (mm)', accessorFn: r => (r.diameterMm ? Number(r.diameterMm) : '') },
    { id: 'stick', header: 'Out of holder (mm)', accessorFn: r => (r.stickOutMm ? Number(r.stickOutMm) : '') },
    { id: 'holder', header: 'Holder', accessorFn: r => r.holderName ?? '' },
    { id: 'tno', header: 'Tool no', accessorFn: r => r.toolNumber ?? '' },
    { id: 'data', header: 'Cutting data', accessorFn: r => (r.cuttingData.length ? r.cuttingData.map(c => c.group).join(' ') : 'None') },
    { id: 'active', header: 'Status', accessorFn: r => (r.isActive ? 'In use' : 'Switched off') },
  ]
  const holderCols: ColumnDef<CamHolder>[] = [
    { id: 'name', header: 'Holder', accessorKey: 'name' },
    { id: 'type', header: 'Type', accessorFn: r => r.holderType ?? '' },
    { id: 'gauge', header: 'Gauge length (mm)', accessorFn: r => (r.gaugeLengthMm ? Number(r.gaugeLengthMm) : '') },
    { id: 'dia', header: 'Diameter (mm)', accessorFn: r => (r.diameterMm ? Number(r.diameterMm) : '') },
    { id: 'rpm', header: 'Max rpm', accessorFn: r => r.maxRpm ?? '' },
    { id: 'active', header: 'Status', accessorFn: r => (r.isActive ? 'In use' : 'Switched off') },
  ]

  return (
    <div>
      <Tabs defaultValue="tools">
      <PageHeader title="CAM tool library" description="The tools your CAM code may use: size, holder, how far each sticks out, and the speed and feed for each material. Cost and stock stay in Master, Tools."
        tabs={<TabsList><TabsTrigger value="tools">Tools</TabsTrigger><TabsTrigger value="holders">Holders</TabsTrigger></TabsList>}
      />

        <TabsContent value="tools">
          {canEdit && <div className="mb-2 flex justify-end"><Button onClick={() => setToolDialog('new')}><Plus className="mr-2 h-4 w-4" />Add tool</Button></div>}
          <DataTable columns={toolCols} data={tools.data ?? []} isLoading={tools.isLoading} error={tools.error ? apiMessage(tools.error) : undefined}
            onRetry={() => { void tools.refetch() }} searchable searchPlaceholder="Search by code or name..."
            onRowClick={canEdit ? r => setToolDialog(r) : undefined}
            emptyMessage="No tools in the library yet. Press Add tool and pick one from your tool master." />
        </TabsContent>
        <TabsContent value="holders">
          {canEdit && <div className="mb-2 flex justify-end"><Button onClick={() => setHolderDialog('new')}><Plus className="mr-2 h-4 w-4" />Add holder</Button></div>}
          <DataTable columns={holderCols} data={holders.data ?? []} isLoading={holders.isLoading} error={holders.error ? apiMessage(holders.error) : undefined}
            onRetry={() => { void holders.refetch() }} searchable onRowClick={canEdit ? r => setHolderDialog(r) : undefined}
            emptyMessage="No holders yet. Press Add holder to save a collet chuck, shrink-fit or turret block with its speed limit." />
        </TabsContent>
      </Tabs>
      {toolDialog && <ToolDialog tool={toolDialog === 'new' ? null : toolDialog} holders={(holders.data ?? []).filter(h => h.isActive)} onClose={() => setToolDialog(null)} />}
      {holderDialog && <HolderDialog holder={holderDialog === 'new' ? null : holderDialog} onClose={() => setHolderDialog(null)} />}
    </div>
  )
}

function ToolDialog({ tool, holders, onClose }: { tool: CamLibraryTool | null; holders: CamHolder[]; onClose: () => void }) {
  const qc = useQueryClient()
  const [search, setSearch] = useState('')
  const master = useQuery({ queryKey: ['cam-master-tools', search], queryFn: () => camToolApi.masterTools(search || undefined), enabled: !tool })
  const [toolId, setToolId] = useState('')
  const [f, setF] = useState({
    kind: (tool?.kind ?? 'END_MILL') as CamToolKind, dia: txt(tool?.diameterMm), flutes: txt(tool?.flutes), cr: txt(tool?.cornerRadiusMm),
    tip: txt(tool?.tipDiameterMm), stick: txt(tool?.stickOutMm), neck: txt(tool?.neckDiameterMm), head: txt(tool?.headThicknessMm), neckLen: txt(tool?.neckLengthMm), flank: txt(tool?.flankAngleDeg), holderId: tool?.holderId ?? '', tno: txt(tool?.toolNumber),
    ono: txt(tool?.offsetNumber), life: txt(tool?.lifeMinutes), notes: tool?.notes ?? '', isActive: tool?.isActive ?? true,
  })
  const [data, setData] = useState(() => CAM_MATERIAL_GROUPS.map(([g]) => {
    const r = tool?.cuttingData.find(c => c.group === g)
    return { group: g, vc: txt(r?.vcMPerMin), ft: txt(r?.feedPerToothMm), fr: txt(r?.feedPerRevMm) }
  }))
  const set = (p: Partial<typeof f>) => setF(s => ({ ...s, ...p }))
  const [askReset, setAskReset] = useState(false)
  const reset = useMutation({
    mutationFn: () => camToolApi.resetLife(tool!.id),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['cam-tool-library'] }); toast({ title: 'Life count started again' }); onClose() },
    onError: e => toast({ title: 'Could not reset the count', description: apiMessage(e), variant: 'destructive' }),
  })
  const lifeNow = tool ? toolLifeState(tool.lifeMinutes, tool.usedMinutes) : null

  const save = useMutation({
    mutationFn: () => {
      const cuttingData: CamCuttingRow[] = data.filter(d => d.vc.trim() !== '').map(d => ({
        group: d.group, vcMPerMin: Number(d.vc),
        ...(d.ft.trim() ? { feedPerToothMm: Number(d.ft) } : {}), ...(d.fr.trim() ? { feedPerRevMm: Number(d.fr) } : {}),
      }))
      const body = {
        kind: f.kind, diameterMm: num(f.dia), flutes: num(f.flutes), cornerRadiusMm: num(f.cr), tipDiameterMm: num(f.tip),
        stickOutMm: num(f.stick), neckDiameterMm: num(f.neck), headThicknessMm: num(f.head), neckLengthMm: num(f.neckLen), flankAngleDeg: num(f.flank), holderId: f.holderId || null, toolNumber: num(f.tno), offsetNumber: num(f.ono), lifeMinutes: num(f.life),
        cuttingData, notes: f.notes, isActive: f.isActive,
      }
      return tool ? camToolApi.update(tool.id, body) : camToolApi.create({ ...body, toolId })
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['cam-tool-library'] }); void qc.invalidateQueries({ queryKey: ['cam-master-tools'] })
      toast({ title: tool ? 'Tool saved' : 'Tool added to the library' }); onClose()
    },
    onError: e => toast({ title: 'Could not save the tool', description: apiMessage(e), variant: 'destructive' }),
  })
  const canSave = (tool || toolId) && !save.isPending

  return (
    <Modal open onOpenChange={o => { if (!o && !save.isPending) onClose() }} size="lg"
      title={tool ? `${tool.code} ${tool.name}` : 'Add a tool to the library'}
      description="Sizes are in mm. Leave a box empty when you do not know it."
      footer={<><Button variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button><Button onClick={() => save.mutate()} disabled={!canSave}>{save.isPending ? 'Saving...' : 'Save'}</Button></>}>
      <div className="space-y-3">
        {!tool && (
          <FormField label="Tool from your tool master" required hint="Only tools that are not in the library yet. To add a new tool, use Master, Tools first.">
            <div className="space-y-1">
              <Input placeholder="Search by code or name" value={search} onChange={e => setSearch(e.target.value)} aria-label="Search tool master" />
              <select className={SELECT} value={toolId} onChange={e => setToolId(e.target.value)} aria-label="Tool">
                <option value="">{master.isLoading ? 'Loading...' : 'Pick a tool'}</option>
                {master.data?.map(t => <option key={t.id} value={t.id}>{t.code} {t.name}{t.size ? ` (${t.size})` : ''}</option>)}
              </select>
              {master.error && <p role="alert" className="text-xs text-red-700">{apiMessage(master.error)}</p>}
            </div>
          </FormField>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
          <FormField label="Type"><select className={SELECT} value={f.kind} onChange={e => set({ kind: e.target.value as CamToolKind })}>{CAM_TOOL_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></FormField>
          <FormField label="Diameter (mm)"><Input inputMode="decimal" value={f.dia} onChange={e => set({ dia: e.target.value })} /></FormField>
          <FormField label="Flutes (teeth)"><Input inputMode="numeric" value={f.flutes} onChange={e => set({ flutes: e.target.value })} /></FormField>
          <FormField label="Corner radius (mm)"><Input inputMode="decimal" value={f.cr} onChange={e => set({ cr: e.target.value })} /></FormField>
          <FormField label="Tip diameter (mm)" hint="Chamfer mills and spot drills"><Input inputMode="decimal" value={f.tip} onChange={e => set({ tip: e.target.value })} /></FormField>
          <FormField label="Length out of holder (mm)"><Input inputMode="decimal" value={f.stick} onChange={e => set({ stick: e.target.value })} /></FormField>
          {(f.kind === 'T_SLOT_CUTTER' || f.kind === 'DOVETAIL_CUTTER') && (
            <>
              <FormField label="Neck diameter (mm)" hint="The stem above the head: it must pass the slot opening"><Input inputMode="decimal" value={f.neck} onChange={e => set({ neck: e.target.value })} /></FormField>
              <FormField label={f.kind === 'T_SLOT_CUTTER' ? 'Head thickness (mm)' : 'Cutting height (mm)'} hint={f.kind === 'T_SLOT_CUTTER' ? 'Height of the cutting head' : 'Height of the cutting flank'}><Input inputMode="decimal" value={f.head} onChange={e => set({ head: e.target.value })} /></FormField>
              <FormField label="Neck length (mm)" hint="Neck above the head, before the thick shank"><Input inputMode="decimal" value={f.neckLen} onChange={e => set({ neckLen: e.target.value })} /></FormField>
              {f.kind === 'DOVETAIL_CUTTER' && <FormField label="Flank angle (degrees)" hint="From the cutter axis, for example 45 or 60"><Input inputMode="decimal" value={f.flank} onChange={e => set({ flank: e.target.value })} /></FormField>}
            </>
          )}
          <FormField label="Holder"><select className={SELECT} value={f.holderId} onChange={e => set({ holderId: e.target.value })}><option value="">No holder saved</option>{holders.map(h => <option key={h.id} value={h.id}>{h.name}</option>)}</select></FormField>
          <FormField label="Tool number (T)"><Input inputMode="numeric" value={f.tno} onChange={e => set({ tno: e.target.value })} /></FormField>
          <FormField label="Offset number"><Input inputMode="numeric" value={f.ono} onChange={e => set({ ono: e.target.value })} /></FormField>
          <FormField label="Tool life (cutting minutes)" hint="CAM warns when a program cuts longer than this"><Input inputMode="numeric" value={f.life} onChange={e => set({ life: e.target.value })} /></FormField>
        </div>
        {tool && tool.lifeMinutes ? (
          <div className="flex flex-wrap items-center gap-2 rounded-md border p-3">
            <p className={`min-w-0 flex-1 break-words text-sm ${lifeNow?.level === 'over' ? 'text-red-700' : lifeNow?.level === 'near' ? 'text-amber-700' : 'text-muted-foreground'}`}>
              Already cut: {Number(tool.usedMinutes ?? 0)} min. {lifeNow?.text}
            </p>
            <Button variant="outline" size="sm" className="whitespace-nowrap" onClick={() => setAskReset(true)} disabled={reset.isPending}>Start count again</Button>
            <ConfirmDialog open={askReset} onOpenChange={setAskReset} title="Start the life count again?"
              description="Do this when a new tool or a new edge is fitted. The minutes already cut are set to zero (kept in the audit log)." onConfirm={() => reset.mutate()} />
          </div>
        ) : null}
        <div>
          <p className="mb-1 text-sm font-medium">Speed and feed for each material</p>
          <p className="mb-2 text-xs text-muted-foreground">Surface speed in m/min. Give feed per tooth for cutters, or per revolution for drills, taps and turning tools.</p>
          <div className="space-y-2">
            {data.map((d, i) => (
              <div key={d.group} className="grid grid-cols-1 items-end gap-2 sm:grid-cols-4">
                <span className="text-sm">{CAM_MATERIAL_GROUPS[i][1]}</span>
                {([['vc', 'Speed (m/min)'], ['ft', 'Feed per tooth (mm)'], ['fr', 'Feed per rev (mm)']] as const).map(([k, l]) => (
                  <Input key={k} inputMode="decimal" aria-label={`${CAM_MATERIAL_GROUPS[i][1]}: ${l}`} placeholder={l} value={d[k]}
                    onChange={e => setData(rows => rows.map((r, j) => (j === i ? { ...r, [k]: e.target.value } : r)))} />
                ))}
              </div>
            ))}
          </div>
        </div>
        <FormField label="Notes"><Input value={f.notes} onChange={e => set({ notes: e.target.value })} maxLength={2000} /></FormField>
        {tool && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={f.isActive} onChange={e => set({ isActive: e.target.checked })} />
            In use. Untick to hide it from the By-hand tool list (nothing is deleted).
          </label>
        )}
      </div>
    </Modal>
  )
}

function HolderDialog({ holder, onClose }: { holder: CamHolder | null; onClose: () => void }) {
  const qc = useQueryClient()
  const [f, setF] = useState({
    name: holder?.name ?? '', type: holder?.holderType ?? '', gauge: txt(holder?.gaugeLengthMm), dia: txt(holder?.diameterMm),
    rpm: txt(holder?.maxRpm), notes: holder?.notes ?? '', isActive: holder?.isActive ?? true,
  })
  const set = (p: Partial<typeof f>) => setF(s => ({ ...s, ...p }))
  const save = useMutation({
    mutationFn: () => {
      const body = { name: f.name.trim(), holderType: f.type, gaugeLengthMm: num(f.gauge), diameterMm: num(f.dia), maxRpm: num(f.rpm), notes: f.notes, isActive: f.isActive }
      return holder ? camToolApi.updateHolder(holder.id, body) : camToolApi.createHolder(body)
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['cam-holders'] }); toast({ title: holder ? 'Holder saved' : 'Holder added' }); onClose() },
    onError: e => toast({ title: 'Could not save the holder', description: apiMessage(e), variant: 'destructive' }),
  })
  return (
    <Modal open onOpenChange={o => { if (!o && !save.isPending) onClose() }} title={holder ? holder.name : 'Add a holder'}
      description="The speed limit and size of the holder are used to check the tools that sit in it."
      footer={<><Button variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button><Button onClick={() => save.mutate()} disabled={!f.name.trim() || save.isPending}>{save.isPending ? 'Saving...' : 'Save'}</Button></>}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <FormField label="Name" required><Input value={f.name} maxLength={150} onChange={e => set({ name: e.target.value })} /></FormField>
        <FormField label="Type" hint="Collet chuck, shrink-fit, turret block..."><Input value={f.type} maxLength={60} onChange={e => set({ type: e.target.value })} /></FormField>
        <FormField label="Gauge length (mm)"><Input inputMode="decimal" value={f.gauge} onChange={e => set({ gauge: e.target.value })} /></FormField>
        <FormField label="Diameter (mm)"><Input inputMode="decimal" value={f.dia} onChange={e => set({ dia: e.target.value })} /></FormField>
        <FormField label="Highest speed (rpm)"><Input inputMode="numeric" value={f.rpm} onChange={e => set({ rpm: e.target.value })} /></FormField>
        <FormField label="Notes"><Input value={f.notes} maxLength={2000} onChange={e => set({ notes: e.target.value })} /></FormField>
        {holder && <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={f.isActive} onChange={e => set({ isActive: e.target.checked })} />In use. Untick to hide it from the list (nothing is deleted).</label>}
      </div>
    </Modal>
  )
}
