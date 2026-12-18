/** Settings and results of the simulator's material removal view and clearance check. All sizes are assumptions to be set to the real shop. */
import { Loader2, PackageOpen } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { Mode } from '@/lib/ncSim'
import NcToolLibraryFill from './NcToolLibraryFill'
import NcFixtureFill from './NcFixtureFill'
import { LATHE_HOLDERS, holderById } from '@/lib/latheHolders'
import { cm3, type Comparison, type FixtureSettings } from '@/lib/ncSimStock'

export type StockView = 'off' | 'stock' | 'compare'
export interface ToolSettings { cutDia: number; cutLen: number; shankDia: number; shankLen: number; holderDia: number; holderLen: number; noseDia: number; latheHolder?: string; /** Taper of the chosen library holder (BT40, HSK-A63...): drawn only */ holderTaper?: string }
export const DEFAULT_TOOL: ToolSettings = { cutDia: 10, cutLen: 25, shankDia: 0, shankLen: 40, holderDia: 50, holderLen: 50, noseDia: 1.6 }
export const RESOLUTIONS: [number, string][] = [[60_000, 'Coarse (fast)'], [150_000, 'Normal'], [400_000, 'Fine (slow)']]

function Num({ label, value, onChange, unit = 'mm', min = 0, hint }: { label: string; value: number; onChange: (v: number) => void; unit?: string; min?: number; hint?: string }) {
  return (
    <label className="flex items-center justify-between gap-2 text-xs" title={hint}>
      <span>{label}</span>
      <span className="flex items-center gap-1">
        <Input type="number" className="h-7 w-20 px-2 text-xs" value={Number.isFinite(value) ? value : ''} min={min} step="any"
          onChange={e => { const v = Number(e.target.value); if (Number.isFinite(v)) onChange(Math.max(min, v)) }} />
        <span className="w-6 text-muted-foreground">{unit}</span>
      </span>
    </label>
  )
}

interface Props {
  mode: Mode
  view: StockView; onView: (v: StockView) => void
  cells: number; onCells: (n: number) => void
  margin: number; onMargin: (n: number) => void
  stockNote: string
  tool: ToolSettings; onTool: (t: ToolSettings) => void
  fixtures: FixtureSettings | null; onFixtures: (f: FixtureSettings) => void
  busy: string | null
  progress: { done: number; total: number }
  removedPct: number
  comparison: Comparison | null
  collisions: number
  onCheck: () => void
}

export default function NcStockPanel(p: Props) {
  const lathe = p.mode === 'LATHE_A' || p.mode === 'LATHE_B'
  const lathelike = lathe || p.mode === 'ROTARY'
  const f = p.fixtures
  const setF = (patch: Partial<FixtureSettings>) => f && p.onFixtures({ ...f, ...patch })
  const setT = (patch: Partial<ToolSettings>) => p.onTool({ ...p.tool, ...patch })
  return (
    <div className="space-y-3 rounded-md border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <p className="flex items-center gap-2 font-medium"><PackageOpen className="h-4 w-4" />Material removal and clearance</p>
        <select className="h-8 rounded-md border bg-background px-2 text-xs" value={p.view} onChange={e => p.onView(e.target.value as StockView)}>
          <option value="off">Hide the stock</option>
          <option value="stock">Show the stock being cut</option>
          <option value="compare">Compare with the finished model</option>
        </select>
        <select className="h-8 rounded-md border bg-background px-2 text-xs" value={p.cells} onChange={e => p.onCells(Number(e.target.value))} title="How fine the stock is divided">
          {RESOLUTIONS.map(([n, label]) => <option key={n} value={n}>{label}</option>)}
        </select>
        <Button size="sm" variant="outline" className="ml-auto" onClick={p.onCheck} disabled={!!p.busy}>
          {p.busy ? <><Loader2 className="mr-1 h-4 w-4 animate-spin" />{p.busy}</> : 'Check now (whole program)'}
        </Button>
      </div>

      <p className="text-xs text-muted-foreground">
        {p.stockNote} Playing the program cuts the stock as it goes; “Check now” runs all of it and also looks at the tool body against the finished part.
        {' '}Chuck, jaws, vice and tool sizes below are <b>assumptions</b>, not your machine: set them to the real ones.
      </p>

      <div className="grid gap-x-6 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
        <div className="space-y-1">
          <p className="text-xs font-medium">Stock</p>
          <Num label="Extra all round (no stock in program)" value={p.margin} onChange={p.onMargin} hint="Used when the program does not state its stock" />
        </div>
        <div className="space-y-1">
          <p className="text-xs font-medium">{lathe ? 'Insert' : 'Tool (when its name has no diameter)'}</p>
          {lathe ? (
            <>
              <Num label="Nose diameter" value={p.tool.noseDia} onChange={v => setT({ noseDia: v })} min={0.1} />
              <label className="block text-xs">
                <span>Tool holder (typical sizes)</span>
                <select aria-label="Lathe tool holder" className="mt-1 h-8 w-full rounded-md border bg-background px-2 text-xs" value={p.tool.latheHolder ?? ''} onChange={e => setT({ latheHolder: e.target.value })}>
                  <option value="">None: the nose only</option>
                  {LATHE_HOLDERS.map(h => <option key={h.id} value={h.id}>{h.label}</option>)}
                </select>
              </label>
              {holderById(p.tool.latheHolder) && <p className="text-xs text-muted-foreground">Typical catalogue-style sizes, not your holder: confirm them. Only the holder&apos;s outline in the half section is checked, not the turret or the other tools.</p>}
            </>
          ) : (
            <>
              <NcToolLibraryFill tool={p.tool} onTool={p.onTool} />
              <Num label="Cutter diameter" value={p.tool.cutDia} onChange={v => setT({ cutDia: v })} min={0.3} />
              <Num label="Flute length" value={p.tool.cutLen} onChange={v => setT({ cutLen: v })} min={1} />
              <Num label="Shank diameter (0 = same)" value={p.tool.shankDia} onChange={v => setT({ shankDia: v })} />
              <Num label="Shank length" value={p.tool.shankLen} onChange={v => setT({ shankLen: v })} />
              <Num label="Holder diameter" value={p.tool.holderDia} onChange={v => setT({ holderDia: v })} />
              <Num label="Holder length" value={p.tool.holderLen} onChange={v => setT({ holderLen: v })} />
            </>
          )}
        </div>
        {f && (
          <div className="space-y-1">
            <label className="flex items-center gap-2 text-xs font-medium">
              <input type="checkbox" checked={f.on} onChange={e => setF({ on: e.target.checked })} />{lathelike ? 'Chuck and jaws' : 'Vice'}
            </label>
            {f.on && <NcFixtureFill lathelike={lathelike} fixtures={f} onFixtures={p.onFixtures} tool={p.tool} onTool={p.onTool} />}
            {f.on && (lathelike ? (
              <>
                <Num label="Jaw outside diameter" value={f.jawOD} onChange={v => setF({ jawOD: v })} />
                <Num label="Jaw length" value={f.jawLen} onChange={v => setF({ jawLen: v })} />
                <Num label="Grip on the part" value={f.grip} onChange={v => setF({ grip: v })} hint="How far the jaws reach along the finished part from its back end" />
                <Num label="Chuck diameter" value={f.chuckDia} onChange={v => setF({ chuckDia: v })} />
                <Num label="Chuck length" value={f.chuckLen} onChange={v => setF({ chuckLen: v })} />
              </>
            ) : (
              <>
                <Num label="Jaw height above the base" value={f.viceGrip} onChange={v => setF({ viceGrip: v })} />
                <Num label="Jaw thickness" value={f.viceJaw} onChange={v => setF({ viceJaw: v })} />
                <Num label="Base height" value={f.viceBase} onChange={v => setF({ viceBase: v })} />
                <Num label="Vice length (along Y)" value={f.viceLen} onChange={v => setF({ viceLen: v })} />
              </>
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-xs">
        <span>Program run on the stock: <b>{p.progress.total ? Math.round(100 * p.progress.done / p.progress.total) : 0}%</b>{p.removedPct > 0 ? ` · ${Math.round(p.removedPct * 10) / 10}% of the stock removed` : ''}</span>
        <span className={p.collisions ? 'font-medium text-red-700' : 'text-muted-foreground'}>{p.collisions ? `${p.collisions} clearance problem(s) so far — listed under Checks` : 'No clearance problem so far'}</span>
      </div>

      {p.view === 'compare' && (
        <div className="flex flex-wrap items-center gap-3 text-xs">
          {p.comparison ? (
            <>
              <span className="rounded bg-amber-100 px-2 py-1 text-amber-900">Material left above the model: <b>{cm3(p.comparison.leftVolume)}</b></span>
              <span className="rounded bg-red-100 px-2 py-1 text-red-900">Over-cut below the model: <b>{cm3(p.comparison.overVolume)}</b></span>
              <span className="text-muted-foreground">Only more than {Math.round(p.comparison.tolerance * 100) / 100} mm from the model’s surface is counted (the size of one cell), so a thin finishing allowance does not show.</span>
            </>
          ) : <span className="text-muted-foreground">Preparing the model for comparison…</span>}
        </div>
      )}
      {p.view !== 'off' && (
        <p className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          {p.view === 'stock' && <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-slate-500" />stock still to cut</span>}
          {p.view === 'compare' && <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-amber-500" />material left (above the model)</span>}
          {p.view === 'compare' && <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-red-600" />over-cut (below the model)</span>}
          <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm border border-violet-500 bg-violet-200" />chuck / jaws / vice</span>
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        The stock is cut by the programmed tip path with a cutter of the size above (no cutter compensation, no real insert shape, no deflection).
        It finds likely mistakes early; it does not replace proving the program out on the machine.
      </p>
    </div>
  )
}
