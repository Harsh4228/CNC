import { DataTable } from '@/components/shared/DataTable'
/**
 * BOM tab: raw material per piece. View mode shows the list; edit mode turns it into an editable list
 * (material, qty / piece, unit, notes) saved together with Save / Discard.
 */
import { useEffect, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Boxes, Plus, Save, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { MaterialCombobox } from '@/components/shared/MaterialCombobox'
import { EDITABLE, useEditMode, useEditSection } from '@/components/shared/EditMode'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import { formatCurrency } from '@/lib/utils'
import type { Item } from '@/types'

type Line = { key: number; materialId: string; materialName?: string; quantityPerPiece: string; unit: string; notes: string }
let seq = 0

const fromItem = (item: Item): Line[] => (item.bom ?? []).map((b: any) => ({
  key: ++seq, materialId: b.materialId, materialName: b.material?.name, quantityPerPiece: String(b.quantityPerPiece ?? ''),
  unit: b.unit ?? 'KG', notes: b.notes ?? '',
}))

export function ItemBomPanel({ item }: { item: Item }) {
  const qc = useQueryClient()
  const { editing, scoped } = useEditMode()
  const [lines, setLines] = useState<Line[]>(() => fromItem(item))
  const [dirty, setLocalDirty] = useState(false)

  // Fresh copy whenever the saved BOM changes or edit mode ends
  useEffect(() => { if (!dirty) setLines(fromItem(item)) }, [item.bom]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!editing) { setLines(fromItem(item)); setLocalDirty(false) } }, [editing]) // eslint-disable-line react-hooks/exhaustive-deps

  const change = (key: number, patch: Partial<Line>) => { setLines(ls => ls.map(l => (l.key === key ? { ...l, ...patch } : l))); setLocalDirty(true) }

  const save = useMutation({
    mutationFn: () => {
      const bad = lines.find(l => !l.materialId || !(Number(l.quantityPerPiece) > 0) || !l.unit.trim())
      if (bad) throw new Error('Every line needs a material, a quantity above 0 and a unit')
      const ids = lines.map(l => l.materialId)
      if (new Set(ids).size !== ids.length) throw new Error('Each material can be added only once')
      return masterApi.updateItem(item.id, {
        bom: lines.map(l => ({ materialId: l.materialId, quantityPerPiece: l.quantityPerPiece, unit: l.unit.trim(), notes: l.notes || null })),
      })
    },
    onSuccess: () => {
      setLocalDirty(false)
      qc.invalidateQueries({ queryKey: ['item', item.id] })
      if (!scoped) toast({ title: 'BOM saved' })   // on the item page the top Save reports it
    },
    onError: (e: any) => { if (!scoped) toast({ title: 'Could not save the BOM', description: e?.response?.data?.message ?? e?.message, variant: 'destructive' }) },
  })
  useEditSection('bom', dirty, { save: () => save.mutateAsync(), discard: () => { setLines(fromItem(item)); setLocalDirty(false) } })

  const saved: any[] = item.bom ?? []
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="flex items-center gap-2"><Boxes className="h-5 w-5" />Bill of Materials</CardTitle>
        {editing && (
          <Button size="sm" variant="outline" onClick={() => { setLines(ls => [...ls, { key: ++seq, materialId: '', quantityPerPiece: '', unit: 'KG', notes: '' }]); setLocalDirty(true) }}>
            <Plus className="mr-1 h-3.5 w-3.5" />Add material
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        {!editing ? (
          saved.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-10 text-muted-foreground">
              <Boxes className="mb-2 h-8 w-8 opacity-40" />
              <p className="text-sm">No material in the BOM yet.</p>
              <p className="text-xs">Click "Edit" at the top to add the raw material (it prices the quote).</p>
            </div>
          ) : (
            <DataTable<NonNullable<typeof saved>[number], unknown> tableId="pages-master-item-bom-panel-detail-1" data={saved ?? []} columns={[
                {
                    id: 'material', header: "Material", accessorFn: (b, index) => [b?.material?.name, b?.material?.code]?.filter(value => value !== null && value !== undefined)?.join(' '), cell: ({ row }) => {
                        const b = row.original;
                        return <div className="py-2"><span className="font-medium">{b.material?.name ?? '-'}</span><span className="font-mono text-xs text-muted-foreground">{b.material?.code}</span></div>;
                    }
                },
                {
                    id: 'quantityPerPiece', header: "Qty / piece", accessorFn: (b, index) => b?.quantityPerPiece, meta: { filterType: 'number' }, cell: ({ row }) => {
                        const b = row.original;
                        return <div className="py-2 text-right">{b.quantityPerPiece}</div>;
                    }
                },
                {
                    id: 'unit', header: "Unit", accessorFn: (b, index) => b?.unit, cell: ({ row }) => {
                        const b = row.original;
                        return <div className="py-2 text-muted-foreground">{b.unit}</div>;
                    }
                },
                {
                    id: 'lineCost', header: "Cost / piece", accessorFn: (b, index) => b?.lineCost, meta: { filterType: 'number' }, cell: ({ row }) => {
                        const b = row.original;
                        return <div className="py-2 text-right">{b.lineCost !== undefined ? formatCurrency(b.lineCost) : '—'}</div>;
                    }
                },
                {
                    id: 'notes', header: "Notes", accessorFn: (b, index) => b?.notes, cell: ({ row }) => {
                        const b = row.original;
                        return <div className="py-2 text-muted-foreground">{b.notes || '—'}</div>;
                    }
                }
            ]} />
          )
        ) : (
          <>
            {lines.length === 0 && <p className="py-4 text-center text-sm text-muted-foreground">Click "Add material" to add the raw material per piece.</p>}
            {lines.map(l => (
              <div key={l.key} className="grid grid-cols-12 items-center gap-2">
                <div className="col-span-5">
                  <MaterialCombobox addNew value={l.materialId} selectedName={l.materialName} onChange={(v: string) => change(l.key, { materialId: v })} className={EDITABLE} />
                </div>
                <Input className={`col-span-2 h-9 text-right ${EDITABLE}`} type="number" min="0" step="0.0001" placeholder="Qty / pc"
                  value={l.quantityPerPiece} onChange={e => change(l.key, { quantityPerPiece: e.target.value })} />
                <Input className={`col-span-1 h-9 ${EDITABLE}`} placeholder="Unit" value={l.unit} onChange={e => change(l.key, { unit: e.target.value })} />
                <Input className={`col-span-3 h-9 ${EDITABLE}`} placeholder="Notes" value={l.notes} onChange={e => change(l.key, { notes: e.target.value })} />
                <button type="button" className="col-span-1 justify-self-center text-muted-foreground hover:text-destructive" title="Remove"
                  onClick={() => { setLines(ls => ls.filter(x => x.key !== l.key)); setLocalDirty(true) }}>
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
            {dirty && !scoped && (
              <div className="flex justify-end gap-2 border-t pt-3">
                <Button size="sm" variant="outline" onClick={() => { setLines(fromItem(item)); setLocalDirty(false) }}>Discard</Button>
                <Button size="sm" disabled={save.isPending} onClick={() => save.mutate()}>
                  <Save className="mr-1 h-3.5 w-3.5" />{save.isPending ? 'Saving…' : 'Save BOM'}
                </Button>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}
