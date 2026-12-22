// Weight, centre of gravity and moments of inertia of the part for a chosen material. The shape numbers come from the kernel
// with every build (lib/cad/cadProps); only the material changes the mass, so changing it here is instant.
import { useMemo } from 'react'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/shared/FormField'
import { MATERIALS, type ShapeProps, fmtQty, massProps } from '@/lib/cad/cadProps'

export interface MaterialChoice { name: string; density: number }
export const DEFAULT_MATERIAL: MaterialChoice = { name: MATERIALS[0].name, density: MATERIALS[0].density }
const OTHER = 'Other (type the density)'

/** The remembered choice for a part, from this browser only (a convenience; nothing depends on it) */
export function loadMaterial(partId: string): MaterialChoice {
  try {
    const raw = localStorage.getItem(`cad.material.${partId}`)
    const m = raw ? JSON.parse(raw) as Partial<MaterialChoice> : null
    if (m && typeof m.name === 'string' && typeof m.density === 'number' && m.density > 0 && m.density < 30) return { name: m.name.slice(0, 80), density: m.density }
  } catch { /* private window or blocked storage: the default is fine */ }
  return DEFAULT_MATERIAL
}
export function saveMaterial(partId: string, m: MaterialChoice) {
  try { localStorage.setItem(`cad.material.${partId}`, JSON.stringify(m)) } catch { /* not remembered */ }
}

function Tile({ label, value, unit, sub }: { label: string; value: string; unit: string; sub?: string }) {
  return (
    <div className="rounded-md border bg-primary/5 px-3 py-2">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-2xl font-semibold tabular-nums">{value} <span className="text-sm font-normal text-muted-foreground">{unit}</span></div>
      {sub && <div className="text-xs text-muted-foreground">{sub}</div>}
    </div>
  )
}

export function CadProperties({ props, material, onMaterial, readOnly }: { props: ShapeProps | null; material: MaterialChoice; onMaterial: (m: MaterialChoice) => void; readOnly: boolean }) {
  const listed = MATERIALS.some(m => m.name === material.name)
  const p = useMemo(() => (props ? massProps(props, material.density) : null), [props, material.density])
  return (
    <div className="space-y-2 rounded-md border p-2">
      <h3 className="text-sm font-semibold">Weight and balance</h3>
      <FormField label="Material">
        <select className="h-9 w-full rounded-md border bg-background px-2 text-sm" disabled={readOnly} value={listed ? material.name : OTHER}
          onChange={e => { const m = MATERIALS.find(x => x.name === e.target.value); onMaterial(m ? { name: m.name, density: m.density } : { name: OTHER, density: material.density }) }}>
          {MATERIALS.map(m => <option key={m.name} value={m.name}>{m.name} — {m.density} g/cm³</option>)}
          <option value={OTHER}>{OTHER}</option>
        </select>
      </FormField>
      {!listed && (
        <FormField label="Density (g/cm³)">
          <Input type="number" min={0.1} max={30} step={0.01} value={material.density} disabled={readOnly}
            onChange={e => { const d = Number(e.target.value); if (d > 0 && d < 30) onMaterial({ name: OTHER, density: d }) }} />
        </FormField>
      )}
      {!p ? <p className="text-xs text-muted-foreground">Build a solid to see its weight.</p> : (
        <>
          <Tile label="Weight" value={p.mass < 1 ? fmtQty(p.mass * 1000) : fmtQty(p.mass)} unit={p.mass < 1 ? 'g' : 'kg'} sub={p.mass < 1 ? `${fmtQty(p.mass)} kg` : undefined} />
          <dl className="grid grid-cols-[1fr_auto] gap-x-2 gap-y-0.5 text-xs">
            <dt className="text-muted-foreground">Volume</dt><dd className="tabular-nums">{fmtQty(p.volume / 1000)} cm³</dd>
            <dt className="text-muted-foreground">Surface area</dt><dd className="tabular-nums">{fmtQty(p.area / 100)} cm²</dd>
            <dt className="text-muted-foreground">Centre of gravity (x, y, z)</dt><dd className="tabular-nums">{p.centre.map(c => fmtQty(Math.abs(c) < 1e-6 ? 0 : c)).join(', ')} mm</dd>
          </dl>
          <details className="text-xs">
            <summary className="cursor-pointer text-muted-foreground">Moments of inertia about the centre of gravity (kg·mm²)</summary>
            <dl className="mt-1 grid grid-cols-[1fr_auto] gap-x-2 gap-y-0.5">
              <dt className="text-muted-foreground">About x</dt><dd className="tabular-nums">{fmtQty(p.inertia[0])}</dd>
              <dt className="text-muted-foreground">About y</dt><dd className="tabular-nums">{fmtQty(p.inertia[1])}</dd>
              <dt className="text-muted-foreground">About z</dt><dd className="tabular-nums">{fmtQty(p.inertia[2])}</dd>
              <dt className="text-muted-foreground">Principal (min, mid, max)</dt><dd className="tabular-nums">{p.principal.map(fmtQty).join(', ')}</dd>
              <dt className="text-muted-foreground">Radius of gyration (min, mid, max)</dt><dd className="tabular-nums">{p.gyration.map(fmtQty).join(', ')} mm</dd>
            </dl>
            <p className="mt-1 text-muted-foreground">Volume, area and centre are exact; inertia follows the surface mesh (within about 0.5 %).</p>
          </details>
        </>
      )}
    </div>
  )
}
