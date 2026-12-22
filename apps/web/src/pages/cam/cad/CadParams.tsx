// The part's named parameters: "width = 40", "half = width / 2". Any number in a feature can use them by typing
// "=half + 3" in its box. Each parameter may use the ones above it; the value is shown beside it.
import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import type { CadDoc, Param } from '@/lib/cad/cadDoc'
import { evalParams, nextParamName } from '@/lib/cad/cadParams'

export function CadParams({ doc, readOnly, onChange }: { doc: CadDoc; readOnly: boolean; onChange: (params: Param[]) => void }) {
  const params = doc.params ?? []
  const { values, errors } = evalParams(params)
  const [removing, setRemoving] = useState<number | null>(null)
  const edit = (i: number, patch: Partial<Param>) => onChange(params.map((p, j) => j === i ? { ...p, ...patch } : p))

  return (
    <details className="rounded-md border" open={params.length > 0}>
      <summary className="cursor-pointer px-3 py-2 text-sm font-medium">Parameters{params.length ? ` (${params.length})` : ''}</summary>
      <div className="space-y-2 border-t p-2">
        {params.length === 0 && (
          <p className="text-xs text-muted-foreground">
            Name a size once and use it in many places: add <span className="font-mono">width = 40</span>, then type <span className="font-mono">=width/2</span> in
            any number box. Change the parameter and everything that uses it follows.
          </p>
        )}
        {params.map((p, i) => (
          <div key={i} className="space-y-0.5">
            <div className="flex items-center gap-1">
              <Input aria-label="Parameter name" className="h-8 w-24 font-mono text-xs" value={p.name} maxLength={40} disabled={readOnly} onChange={e => edit(i, { name: e.target.value.trim() })} />
              <span className="text-muted-foreground">=</span>
              <Input aria-label="Parameter value or expression" className="h-8 min-w-0 flex-1 font-mono text-xs" value={p.expr} maxLength={200} disabled={readOnly} onChange={e => edit(i, { expr: e.target.value })} />
              {!readOnly && (
                <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label={`Remove parameter ${p.name}`} onClick={() => setRemoving(i)}><Trash2 className="h-3.5 w-3.5" /></Button>
              )}
            </div>
            {errors[p.name] && (!Object.prototype.hasOwnProperty.call(values, p.name) || params.findIndex(x => x.name === p.name) < i)
              ? <p className="pl-1 text-xs text-destructive">{errors[p.name]}</p>
              : Object.prototype.hasOwnProperty.call(values, p.name) && /[^\d.\-\s]/.test(p.expr) ? <p className="pl-1 text-xs text-muted-foreground">= {Number(values[p.name].toFixed(4))}</p> : null}
          </div>
        ))}
        {!readOnly && (
          <Button variant="outline" size="sm" onClick={() => onChange([...params, { name: nextParamName(params), expr: '10' }])}>
            <Plus className="mr-1 h-3.5 w-3.5" />Add a parameter
          </Button>
        )}
      </div>
      <ConfirmDialog
        open={removing !== null} onOpenChange={o => { if (!o) setRemoving(null) }}
        title={`Remove parameter ${removing !== null ? params[removing]?.name ?? '' : ''}?`}
        description="Numbers that use it keep their last value but show an error until you give them another value. You can undo this."
        confirmLabel="Remove" onConfirm={() => { if (removing !== null) onChange(params.filter((_, j) => j !== removing)); setRemoving(null) }}
      />
    </details>
  )
}
