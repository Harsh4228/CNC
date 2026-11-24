// File slot and the casting reading panel of the item form.
import { type ReactNode } from 'react'
import { FileUp, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { CastingReading } from '@/types'

/** One optional file picker: shows the chosen file with a remove button. */
export function FileSlot({ label, hint, accept, file, onChange, disabled, children }: {
  label: string; hint: string; accept: string; file: File | null; onChange: (f: File | null) => void
  disabled?: boolean; children?: ReactNode
}) {
  return (
    <div className={`rounded-md border border-dashed p-3 ${disabled ? 'opacity-60' : ''}`}>
      <p className="text-sm font-medium">{label}</p>
      <p className="mb-2 text-xs text-muted-foreground">{hint}</p>
      {file ? (
        <div className="flex items-center justify-between gap-2 rounded bg-muted/40 px-2 py-1.5 text-sm">
          <span className="truncate">{file.name}</span>
          <Button type="button" variant="ghost" size="sm" className="h-7" onClick={() => onChange(null)}><X className="mr-1 h-3.5 w-3.5" />Remove</Button>
        </div>
      ) : (
        <label className={`flex items-center justify-center gap-2 rounded-md bg-muted/40 py-2.5 text-sm text-muted-foreground ${disabled ? 'cursor-not-allowed' : 'cursor-pointer hover:bg-muted/70'}`}>
          <FileUp className="h-4 w-4" /> Choose file…
          <input type="file" className="hidden" accept={accept} disabled={disabled} onChange={e => onChange(e.target.files?.[0] ?? null)} />
        </label>
      )}
      {children}
    </div>
  )
}

/** What the AI read from the casting / forging drawing, each with a button to use it on the item. */
export function CastingReadingPanel({ r, onUseWeight, onUseMaterial, onUseRequirements }: {
  r: CastingReading; onUseWeight: () => void; onUseMaterial: () => void; onUseRequirements: () => void
}) {
  const size = [r.overallLengthMm, r.overallWidthMm, r.overallHeightMm].filter(v => v != null)
  const hasRequirements = !!r.heatTreatment || r.tests.length > 0 || r.notes.length > 0
  const row = (label: string, value: ReactNode, action?: ReactNode) => (
    <div className="flex items-start justify-between gap-2 py-1">
      <div className="min-w-0"><span className="text-muted-foreground">{label}: </span>{value}</div>
      {action}
    </div>
  )
  const use = (onClick: () => void, text = 'Use') => (
    <Button type="button" size="sm" variant="outline" className="h-6 shrink-0 px-2 text-2xs" onClick={onClick}>{text}</Button>
  )
  return (
    <div className="mt-2 divide-y rounded-md border bg-background px-2 text-xs">
      {row('Weight', r.castingWeightKg != null
        ? <><b>{r.castingWeightKg} kg</b> {r.weightPrinted ? <span className="text-muted-foreground">(printed)</span> : <span className="text-amber-700">(estimate — weigh one casting)</span>}</>
        : <span className="text-muted-foreground">not found</span>,
        r.castingWeightKg != null && use(onUseWeight, 'Use as input weight'))}
      {row('Material', r.material ? <b>{r.material}{r.materialStandard ? ` (${r.materialStandard})` : ''}</b> : <span className="text-muted-foreground">not found</span>,
        r.material && use(onUseMaterial, 'Find in material master'))}
      {(size.length > 0 || r.machiningAllowanceMm != null || r.patternNo) && row('Blank',
        <>{size.length ? `${size.join(' × ')} mm` : ''}{r.machiningAllowanceMm != null ? ` · allowance ${r.machiningAllowanceMm} mm` : ''}{r.patternNo ? ` · pattern ${r.patternNo}` : ''}</>)}
      {hasRequirements && row('Requirements',
        <span>{[r.heatTreatment && `HT: ${r.heatTreatment}`, ...r.tests.map(t => t.detail || t.test), ...r.notes].filter(Boolean).join(' · ')}</span>,
        use(onUseRequirements, 'Add to description'))}
    </div>
  )
}
