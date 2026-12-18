/**
 * Saved lists: By-hand operation lists kept on the server per model, copied to a similar model (holes matched by
 * diameter and place, pockets by size) and shared as templates per part family. What cannot be matched is listed;
 * nothing is dropped silently. The By-hand screen still keeps its working list in this browser as a fallback.
 */
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { FormField } from '@/components/shared/FormField'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { Modal } from '@/components/shared/Modal'
import { usePermissions } from '@/hooks/usePermissions'
import { camApi, camListApi, type CamCopyResult, type CamListKind, type CamListRow, type CamModelRow, type CamVmcPayload } from '@/lib/api'
import { apiMessage } from '@/lib/errors'

interface Props {
  revId: string
  kind: CamListKind
  /** What is on the screen now; null when there is nothing to save yet */
  current: unknown | null
  /** Put a loaded or copied list on the screen */
  onLoad: (payload: CamVmcPayload) => void
}

type Source = { id: string; name: string; toThis?: boolean }

export function OperationLists({ revId, kind, current, onLoad }: Props) {
  const canUse = usePermissions().can('cam.use')
  const qc = useQueryClient()
  const lists = useQuery({ queryKey: ['cam-lists', revId], queryFn: () => camListApi.forModel(revId) })
  const templates = useQuery({ queryKey: ['cam-list-templates'], queryFn: () => camListApi.templates({ kind }) })
  const [name, setName] = useState('')
  const [asTemplate, setAsTemplate] = useState(false)
  const [family, setFamily] = useState('')
  const [copyOf, setCopyOf] = useState<Source | null>(null)
  const [removing, setRemoving] = useState<CamListRow | null>(null)
  const [templateOf, setTemplateOf] = useState<CamListRow | null>(null)
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['cam-lists'] }); void qc.invalidateQueries({ queryKey: ['cam-list-templates'] }) }
  const fail = (title: string) => (e: unknown) => toast({ title, description: apiMessage(e), variant: 'destructive' })

  const save = useMutation({
    mutationFn: () => camListApi.create({ revId, kind, name: name.trim(), payload: current, isTemplate: asTemplate, family: asTemplate ? family.trim() : undefined }),
    onSuccess: (row) => { toast({ title: 'List saved', description: `"${row.name}" is saved on the server for this model.` }); setName(''); setAsTemplate(false); refresh() },
    onError: fail('Could not save the list'),
  })
  const load = useMutation({
    mutationFn: (id: string) => camListApi.get(id),
    onSuccess: (full) => { onLoad(full.payload as CamVmcPayload); toast({ title: 'List loaded', description: `"${full.name}" is on the screen. Make the code again.` }) },
    onError: fail('Could not load the list'),
  })
  const remove = useMutation({
    mutationFn: (id: string) => camListApi.remove(id),
    onSuccess: () => { toast({ title: 'List deleted' }); setRemoving(null); refresh() },
    onError: fail('Could not delete the list'),
  })

  const mine = lists.data ?? []
  return (
    <details className="rounded-md border p-3 text-sm">
      <summary className="cursor-pointer font-medium">Saved lists (kept on the server for this model, copy to another model, templates)</summary>
      <div className="mt-3 space-y-4">
        {canUse && (
          <div className="flex flex-wrap items-end gap-2">
            <FormField label="Save the operations now on the screen as"><Input aria-label="List name" className="w-60" maxLength={150} placeholder="e.g. Flange, both ends" value={name} onChange={e => setName(e.target.value)} /></FormField>
            <label className="flex items-center gap-2 pb-2"><input type="checkbox" checked={asTemplate} onChange={e => setAsTemplate(e.target.checked)} />Also a template</label>
            {asTemplate && <FormField label="Part family"><Input aria-label="Part family" className="w-44" maxLength={100} placeholder="e.g. Flanges" value={family} onChange={e => setFamily(e.target.value)} /></FormField>}
            <Button disabled={!current || !name.trim() || (asTemplate && !family.trim()) || save.isPending} onClick={() => save.mutate()}>Save list</Button>
            {!current && <p className="pb-2 text-muted-foreground">Add at least one operation first.</p>}
          </div>
        )}

        <div>
          <p className="mb-1 font-semibold">Lists of this model</p>
          {lists.isLoading ? <LoadingSpinner />
            : lists.error ? <Alert variant="destructive"><AlertDescription>{apiMessage(lists.error)} <Button size="sm" variant="outline" onClick={() => { void lists.refetch() }}>Try again</Button></AlertDescription></Alert>
              : mine.length === 0 ? <p className="text-muted-foreground">No saved list for this model yet. Fill in the operations, then name them above and press Save list.</p> : (
                <ul className="divide-y">
                  {mine.filter(l => l.kind === kind).map(l => (
                    <li key={l.id} className="flex flex-wrap items-center gap-2 py-2">
                      <span className="min-w-40 flex-1"><span className="font-medium">{l.name}</span>{l.isTemplate && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs">Template: {l.family}</span>}</span>
                      <Button size="sm" variant="outline" disabled={load.isPending} onClick={() => load.mutate(l.id)}>Load</Button>
                      {canUse && <Button size="sm" variant="outline" onClick={() => setCopyOf({ id: l.id, name: l.name })}>Copy to another model</Button>}
                      {canUse && <Button size="sm" variant="outline" onClick={() => setTemplateOf(l)}>{l.isTemplate ? 'Template settings' : 'Make template'}</Button>}
                      {canUse && <Button size="sm" variant="ghost" onClick={() => setRemoving(l)}>Delete</Button>}
                    </li>
                  ))}
                </ul>
              )}
        </div>

        <div>
          <p className="mb-1 font-semibold">Templates (any model)</p>
          {templates.isLoading ? <LoadingSpinner />
            : templates.error ? <Alert variant="destructive"><AlertDescription>{apiMessage(templates.error)}</AlertDescription></Alert>
              : (templates.data ?? []).length === 0 ? <p className="text-muted-foreground">No templates yet. Mark a saved list as a template and give its part family.</p> : (
                <ul className="divide-y">
                  {(templates.data ?? []).map(t => (
                    <li key={t.id} className="flex flex-wrap items-center gap-2 py-2">
                      <span className="min-w-40 flex-1"><span className="font-medium">{t.name}</span> <span className="text-muted-foreground">{t.family} · from {t.model} rev {t.revision}</span></span>
                      {canUse && t.revisionId !== revId && <Button size="sm" variant="outline" onClick={() => setCopyOf({ id: t.id, name: t.name, toThis: true })}>Apply to this model</Button>}
                    </li>
                  ))}
                </ul>
              )}
        </div>
      </div>

      {copyOf && <CopyDialog source={copyOf} revId={revId} kind={kind} onLoad={onLoad} onClose={() => setCopyOf(null)} onSaved={refresh} />}
      {templateOf && <TemplateDialog list={templateOf} onClose={() => setTemplateOf(null)} onSaved={refresh} />}
      <ConfirmDialog open={!!removing} onOpenChange={o => { if (!o) setRemoving(null) }} title="Delete this saved list?"
        description={removing ? `"${removing.name}" will be deleted for good. The operations on the screen are not changed.` : ''}
        confirmLabel="Delete list" isLoading={remove.isPending} onConfirm={() => { if (removing) remove.mutate(removing.id) }} />
    </details>
  )
}

/** Copy to another model, or apply a template to this one: first the mapping is shown, then it is saved or loaded */
function CopyDialog({ source, revId, kind, onLoad, onClose, onSaved }: { source: Source; revId: string; kind: CamListKind; onLoad: (p: CamVmcPayload) => void; onClose: () => void; onSaved: () => void }) {
  const [search, setSearch] = useState('')
  const [target, setTarget] = useState<Pick<CamModelRow, 'revId' | 'drawingNo'> | null>(source.toThis ? { revId, drawingNo: 'this model' } : null)
  const [result, setResult] = useState<CamCopyResult | null>(null)
  const [copyName, setCopyName] = useState(source.name)
  const models = useQuery({ queryKey: ['cam-models', 'pick', search], queryFn: () => camApi.list({ search, pageSize: 10 }) })
  const preview = useMutation({
    mutationFn: (t: Pick<CamModelRow, 'revId'>) => camListApi.copy(source.id, { targetRevId: t.revId }),
    onSuccess: setResult,
    onError: e => toast({ title: 'Could not map the list', description: apiMessage(e), variant: 'destructive' }),
  })
  const save = useMutation({
    mutationFn: () => camListApi.copy(source.id, { targetRevId: target?.revId ?? '', name: copyName.trim() }),
    onSuccess: (r) => { toast({ title: 'Copy saved', description: `"${r.saved?.name ?? copyName}" is saved on ${target?.drawingNo ?? 'the model'}.` }); onSaved(); onClose() },
    onError: e => toast({ title: 'Could not save the copy', description: apiMessage(e), variant: 'destructive' }),
  })
  const { mutate: showMapping } = preview
  useEffect(() => { if (source.toThis) showMapping({ revId }) }, [source.toThis, revId, showMapping])
  const rows: CamModelRow[] = models.data?.items ?? []
  const r = result?.report
  const useHere = target?.revId === revId

  return (
    <Modal open onOpenChange={o => { if (!o) onClose() }} size="lg" title={`Copy "${source.name}"`}
      description="Choose the similar model. Holes are matched by diameter and place, pockets by size and depth; you see what could not be matched."
      footer={<>
        <Button variant="outline" onClick={onClose}>Close</Button>
        {result?.payload && useHere && <Button onClick={() => { if (result.payload) onLoad(result.payload); onClose() }}>Put on the screen</Button>}
        {result?.payload && <Button disabled={!copyName.trim() || save.isPending} onClick={() => save.mutate()}>Save on {target?.drawingNo}</Button>}
      </>}>
      <div className="space-y-3 text-sm">
        {!source.toThis && <FormField label="Find the model"><Input aria-label="Find the model" placeholder="Model no or title" value={search} onChange={e => setSearch(e.target.value)} /></FormField>}
        {source.toThis ? null : models.isLoading ? <LoadingSpinner /> : rows.length === 0 ? <p className="text-muted-foreground">No model found.</p> : (
          <ul className="max-h-40 divide-y overflow-auto rounded-md border">
            {rows.map(m => (
              <li key={m.revId}>
                <button type="button" className={`flex w-full items-center justify-between gap-2 px-2 py-2 text-left hover:bg-muted ${target?.revId === m.revId ? 'bg-muted' : ''}`}
                  onClick={() => { setTarget(m); setResult(null); preview.mutate(m) }}>
                  <span><span className="font-mono font-semibold">{m.drawingNo}</span> rev {m.revision} {m.title ?? ''}</span>
                  {m.revId === revId && <span className="text-xs text-muted-foreground">this model</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
        {preview.isPending && <LoadingSpinner />}
        {result && (
          <div className="space-y-2">
            {result.message && <Alert variant="destructive"><AlertDescription>{result.message}</AlertDescription></Alert>}
            {r && (
              <p className={r.unmapped.length ? 'font-medium text-destructive' : 'font-medium'}>
                {Object.keys(r.mapped).length} feature(s) matched{kind === 'VMC' ? `, ${r.unmapped.length} could not be matched` : ''}.
              </p>
            )}
            {r?.notes.map(n => <Alert key={n}><AlertDescription>{n}</AlertDescription></Alert>)}
            {r && r.unmapped.length > 0 && (
              <div>
                <p className="font-semibold">Not in the copy</p>
                <ul className="list-disc pl-5">{r.unmapped.map(u => <li key={`${u.operation}-${u.feature}`}>Operation {u.operation} ({u.kind}): {u.description}: {u.reason}.</li>)}</ul>
              </div>
            )}
            {r && r.uncovered.length > 0 && (
              <div>
                <p className="font-semibold">On the new model, but in no operation</p>
                <ul className="list-disc pl-5">{r.uncovered.map(u => <li key={u}>{u}</li>)}</ul>
              </div>
            )}
            {result.payload && <FormField label="Name of the copy"><Input aria-label="Name of the copy" maxLength={150} value={copyName} onChange={e => setCopyName(e.target.value)} /></FormField>}
          </div>
        )}
      </div>
    </Modal>
  )
}

function TemplateDialog({ list, onClose, onSaved }: { list: CamListRow; onClose: () => void; onSaved: () => void }) {
  const [on, setOn] = useState(list.isTemplate)
  const [family, setFamily] = useState(list.family ?? '')
  const [category, setCategory] = useState(list.itemCategory ?? '')
  const save = useMutation({
    mutationFn: () => camListApi.update(list.id, { isTemplate: on, family: on ? family.trim() : '', itemCategory: on ? category.trim() : '' }),
    onSuccess: () => { toast({ title: on ? 'Template saved' : 'No longer a template' }); onSaved(); onClose() },
    onError: e => toast({ title: 'Could not save', description: apiMessage(e), variant: 'destructive' }),
  })
  return (
    <Modal open onOpenChange={o => { if (!o) onClose() }} size="sm" title={`Template: ${list.name}`}
      description="A template is listed for every model, so it can be applied to a part of the same family."
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={save.isPending || (on && !family.trim())} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="space-y-3 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" checked={on} onChange={e => setOn(e.target.checked)} />This list is a template</label>
        {on && <FormField label="Part family"><Input aria-label="Part family" maxLength={100} value={family} onChange={e => setFamily(e.target.value)} /></FormField>}
        {on && <FormField label="Item category (optional)"><Input aria-label="Item category" maxLength={100} placeholder="As in Master → Items" value={category} onChange={e => setCategory(e.target.value)} /></FormField>}
      </div>
    </Modal>
  )
}
