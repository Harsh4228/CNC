// A number box that can also hold an expression of the part's parameters, and the context that connects it to the feature
// being edited. Shared by the feature form and the sketch editor.
import { createContext, useContext, useState } from 'react'
import { Input } from '@/components/ui/input'
import type { Feature } from '@/lib/cad/cadDoc'
import { setAt } from '@/lib/cad/cadFields'
import { setExprAt } from '@/lib/cad/cadParams'

/** The feature being edited and how to hand a changed one back; the number boxes read and write through it */
export const FeatureCtx = createContext<{ feature: Feature; onChange: (f: Feature) => void } | null>(null)

/**
 * A number box. It keeps what is typed (including "-" or "1.") and only passes up whole numbers. Text starting with "="
 * is an expression of the part's parameters: it is kept on the feature and its value shows beside it.
 * `path` is the number's place in the feature ("depth", "profile.outer.w"); `custom` builds the changed feature itself
 * (for the optional groups of a hole).
 */
export function Num({ path, value, min, step, disabled, empty, custom }: {
  path: string; value: number | undefined; min?: number; step?: number; disabled?: boolean; empty?: boolean
  custom?: (n: number | undefined) => Feature
}) {
  const ctx = useContext(FeatureCtx)
  const [text, setText] = useState<string | null>(null)
  if (!ctx) return null
  const { feature, onChange } = ctx
  const expr = feature.expr?.[path]
  // A plain number replaces any expression the box had
  const plain = (n: number | undefined) => onChange(setExprAt(custom ? custom(n) : setAt(feature, path, n), path, undefined))
  return (
    <div>
      <Input
        type="text" inputMode={expr === undefined ? 'decimal' : 'text'} disabled={disabled} data-min={min} data-step={step}
        value={text ?? (expr !== undefined ? `=${expr}` : value === undefined || value === null ? '' : String(value))}
        placeholder={disabled ? undefined : 'number, or =expression'}
        className={expr !== undefined ? 'font-mono' : undefined}
        onChange={(e) => {
          const t = e.target.value
          setText(t)
          if (t.trim().startsWith('=')) {
            const src = t.trim().slice(1).trim()
            if (src) onChange(setExprAt(feature, path, src))
            return
          }
          if (t.trim() === '') { if (empty) plain(undefined); return }
          const n = Number(t.replace(',', '.'))
          if (Number.isFinite(n)) plain(n)
        }}
        onBlur={() => setText(null)}
      />
      {expr !== undefined && <p className="mt-0.5 text-xs text-muted-foreground">= {value === undefined || value === null ? '—' : Number(value.toFixed(4))}</p>}
    </div>
  )
}

