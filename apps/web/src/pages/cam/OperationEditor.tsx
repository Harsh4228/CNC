/**
 * Change an operation that is already in the by-hand list: its tool, cutting values and the holes and pockets it cuts.
 * The kind stays (remove it and add another to change the kind). Pattern, mirror and the advanced milling options are not
 * changed here: they are kept as they are.
 */
import { useState } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/shared/FormField'
import type { CamFeature, CamManualOperation } from '@/lib/api'
import { applyOperationEdit, editableNumbers, formOfOperation, NUMBERS, type OperationEditForm } from '@/lib/camOperationEdit'
import { threadsFor } from '@/lib/camSettings'
import { kindName } from '@/lib/camWorkspace'
import { SELECT } from './CamUi'

export function OperationEditor({ op, index, features, picked, onSave, onClose }: {
  op: CamManualOperation; index: number; features: CamFeature[]; picked: string[]
  onSave: (next: CamManualOperation) => void; onClose: () => void
}) {
  const [form, setForm] = useState<OperationEditForm>(() => formOfOperation(op))
  const [error, setError] = useState<string | null>(null)
  const set = (patch: Partial<OperationEditForm>) => { setForm(f => ({ ...f, ...patch })); setError(null) }
  const nameOf = (id: string) => features.find(f => f.id === id)?.label ?? id
  const dia = features.find(f => form.features.includes(f.id) && f.dia !== null)?.dia ?? null
  const threads = threadsFor(dia ?? 0)
  const numbers = editableNumbers(op)
  const canAdd = picked.filter(id => !form.features.includes(id))

  const save = () => {
    const r = applyOperationEdit(op, form, dia)
    if ('error' in r) { setError(r.error); return }
    onSave(r.op)
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Change operation {index + 1}: {kindName(op.kind)}</DialogTitle>
          <DialogDescription>The kind stays. To change the kind, remove this operation and add another.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {numbers.map(k => (
              <FormField key={k} label={NUMBERS[k]}><Input type="text" inputMode="decimal" value={form[k]} onChange={e => set({ [k]: e.target.value } as Partial<OperationEditForm>)} placeholder={k === 'rpm' || k === 'feed' ? 'auto' : undefined} /></FormField>
            ))}
            {op.kind === 'FACE' && (
              <FormField label="Side"><select aria-label="Side" className={SELECT} value={form.side} onChange={e => set({ side: e.target.value as 'A' | 'B' })}><option value="A">A</option><option value="B">B</option></select></FormField>
            )}
            {op.kind === 'TAP' && (
              <FormField label="Thread"><select aria-label="Thread" className={SELECT} value={form.thread} onChange={e => set({ thread: e.target.value })}>
                <option value="">{op.thread ? `Keep ${op.thread.name}` : 'Choose'}</option>
                {threads.map(t => <option key={t.name} value={t.name}>{t.name}</option>)}
              </select></FormField>
            )}
          </div>
          {op.kind === 'MILL' && <label className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" checked={form.walls} onChange={e => set({ walls: e.target.checked })} />Contour only (finish the walls)</label>}
          {op.kind === 'TAP' && <label className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" checked={form.leftHand} onChange={e => set({ leftHand: e.target.checked })} />Left-hand thread</label>}
          {op.kind !== 'FACE' && (
            <div>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Holes and pockets</p>
              {form.features.length === 0 ? <p className="text-sm text-muted-foreground">None. Pick some on the model, then add them here.</p> : (
                <div className="flex flex-wrap gap-1">
                  {form.features.map(id => (
                    <button key={id} type="button" aria-label={`Drop ${nameOf(id)}`} onClick={() => set({ features: form.features.filter(x => x !== id) })}
                      className="inline-flex max-w-full items-center gap-1 rounded-full bg-primary/10 px-2 py-1 text-xs text-primary"><span className="truncate">{nameOf(id)}</span><X className="h-3 w-3 shrink-0" /></button>
                  ))}
                </div>
              )}
              <Button type="button" size="sm" variant="outline" className="mt-2" disabled={!canAdd.length} onClick={() => set({ features: [...form.features, ...canAdd] })}>
                {canAdd.length ? `Add the ${canAdd.length} picked on the model` : 'Nothing new is picked on the model'}
              </Button>
              {!canAdd.length && <p className="mt-1 text-xs text-muted-foreground">To add more: close this window, click them on the model, then open it again.</p>}
            </div>
          )}
          {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save}>Save changes</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
