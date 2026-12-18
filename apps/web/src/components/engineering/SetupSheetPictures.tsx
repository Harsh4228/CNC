/**
 * "Setup sheet" with pictures: the paper the setter works from, for one NC program version. A button opens a full-page
 * sheet (A4, one page per setup) that is printed, or saved as PDF, through the browser's print dialog. The pictures
 * (model from a chosen view with the work zero and stock outline; tool path overview) are drawn in the browser from the
 * model's 3D scene. Data is reused from the setup sheet, the CAM tool library and the program's own code.
 */
import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useQuery } from '@tanstack/react-query'
import { Image as ImageIcon, Printer, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { engineeringApi, camToolApi, camMachineApi } from '@/lib/api'
import { parseZero, rupees } from '@/lib/camMachine'
import type { CamShape } from '@/lib/api'
import { meshShape } from '@/lib/camMesh'
import { loadCamSettings } from '@/lib/camSettings'
import { detectMode, parseNc, startAngle } from '@/lib/ncSim'
import { checkCode, toWorld } from '@/lib/ncSimWorld'
import { autoStock, partBounds, stockFromCode } from '@/lib/ncSimStock'
import { estimateCycleTime } from '@/lib/gcodeTime'
import { ZERO_METHODS } from '@/lib/ncVerification'
import { SHEET_VIEWS, buildToolRows, clock, collectWarnings, sheetTotals, type SheetPlanTool, type SheetView } from '@/lib/setupSheet'
import { renderPictures, toolColour } from '@/lib/setupSheetPictures'

interface PlanSetup {
  opNo: string; machineType: string; clampingMethod: string; jawSizeMm: number | null; workOffset: string; workZeroDescription: string
  stockDimensions: string | null; notes: string | null; locatingSurfaces?: string; clampPoints?: string; zeroMeasuringMethod?: string
  fixtureCode?: string | null; fixtureName?: string | null; tools?: SheetPlanTool[]
}
interface SheetData {
  version: { version: number; status: string; setupPlan: { operations?: PlanSetup[] } | null }
  program: { programNo: string; machineType: string | null; controller: string | null }
  item: { name: string; code: string; materialSpec: string | null; drawingNo: string | null } | null
  operation: { sequence: number; name: string | null; machineType: string | null; fixtureCode: string | null; workInstructions: string | null } | null
  tools: { toolName: string | null; toolPosition: string | null; specification: string | null }[]
  machine: { name: string; code: string } | null
}

const PRINT_CSS = `
.ssheet-root { position: fixed; inset: 0; z-index: 100; overflow: auto; background: #e9ecef; color: #000; font-family: Arial, Helvetica, sans-serif; }
.ssheet-page { background: #fff; width: 210mm; min-height: 297mm; margin: 12px auto; padding: 10mm; box-sizing: border-box; font-size: 10pt; }
.ssheet-page h1 { font-size: 15pt; margin: 0 0 4px; } .ssheet-page h2 { font-size: 11pt; margin: 10px 0 4px; border-bottom: 1px solid #000; }
.ssheet-page table { border-collapse: collapse; width: 100%; } .ssheet-page th, .ssheet-page td { border: 1px solid #555; padding: 2px 5px; text-align: left; font-size: 9pt; }
.ssheet-page th { background: #eee; } .ssheet-page td.n, .ssheet-page th.n { text-align: right; font-variant-numeric: tabular-nums; }
.ssheet-head { display: grid; grid-template-columns: repeat(4, 1fr); gap: 2px 10px; } .ssheet-head b { display: block; font-size: 7pt; text-transform: uppercase; color: #444; }
.ssheet-pics { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; } .ssheet-pics img { width: 100%; border: 1px solid #aaa; } .ssheet-pics p { margin: 2px 0 0; font-size: 8pt; }
.ssheet-sign { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin-top: 14px; } .ssheet-sign div { border: 1px solid #000; height: 22mm; padding: 2px 4px; font-size: 8pt; }
.ssheet-warn li { font-size: 9pt; }
@media print {
  body > *:not(.ssheet-portal) { display: none !important; }
  .ssheet-root { position: static; overflow: visible; background: #fff; }
  .ssheet-page { margin: 0; width: auto; min-height: 0; padding: 0; page-break-after: always; break-after: page; }
  .ssheet-page:last-child { page-break-after: auto; break-after: auto; }
  .ssheet-noprint { display: none !important; }
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  @page { size: A4; margin: 10mm; }
}
`

const zeroLabel = (v?: string) => ZERO_METHODS.find(z => z.value === v)?.label ?? v

function Cell({ label, value }: { label: string; value: string | null | undefined }) {
  return <div><b>{label}</b>{value || '—'}</div>
}

function SheetBody({ programId, versionId, code, onClose }: { programId: string; versionId: string; code: string; onClose: () => void }) {
  const sheet = useQuery<SheetData>({ queryKey: ['setup-sheet', programId, versionId], queryFn: () => engineeringApi.getSetupSheet(programId, versionId) })
  const shapeQ = useQuery({ queryKey: ['nc-model-shape', programId], queryFn: () => engineeringApi.getNcModelShape(programId) as Promise<CamShape>, staleTime: 5 * 60_000, retry: false })
  const libQ = useQuery({ queryKey: ['cam-tool-library-sheet'], queryFn: () => camToolApi.list(), retry: false, staleTime: 60_000 })
  const [view, setView] = useState<SheetView>('ISO')
  const [pics, setPics] = useState<{ model: string; path: string } | null>(null)
  const [picError, setPicError] = useState<string | null>(null)

  const calc = useMemo(() => {
    const mode = detectMode(code)
    const parsed = parseNc(code, mode)
    const rot = loadCamSettings().mill.rotary
    const times = estimateCycleTime(code)
    const issues = checkCode(code, parsed)
    const shape = shapeQ.data
    if (!shape) return { mode, parsed, times, issues, world: null }
    const meshes = meshShape(shape.faces)
    const round = mode === 'LATHE_A' || mode === 'LATHE_B' || shape.frame.turned
    const bounds = partBounds(meshes.map(m => m.positions), shape.frame)
    const stock = autoStock(bounds, round, 3, round ? stockFromCode(code) : null)
    const fromProgram = round && !!stockFromCode(code)
    return {
      mode, parsed, times, issues,
      world: {
        meshes, stock, fromProgram, zero: toWorld(mode, [0, 0, 0], 0, shape.frame, rot),
        path: parsed.segs.map(s => ({ a: toWorld(mode, s.a, startAngle(s), shape.frame, rot), b: toWorld(mode, s.b, s.angle, shape.frame, rot), rapid: s.rapid, tool: s.tool })),
      },
    }
  }, [code, shapeQ.data])

  // The pictures are made once the data is there, and again when the view changes
  useEffect(() => {
    const shape = shapeQ.data
    const w = calc.world
    if (!shape || !w) { setPics(null); return }
    setPicError(null)
    const t = setTimeout(() => {
      try {
        const base = { frame: shape.frame, meshes: w.meshes, path: w.path, zero: w.zero, stock: w.stock, view }
        const [model, path] = renderPictures([{ ...base, showModel: true, showPath: false }, { ...base, showModel: false, showPath: true }])
        setPics({ model, path })
      } catch (e) {
        setPics(null)
        setPicError(e instanceof Error ? e.message : 'The pictures could not be drawn (WebGL missing?)')
      }
    }, 30)
    return () => clearTimeout(t)
  }, [shapeQ.data, calc, view])

  // Machine, travel check and (only when ticked) the cost of the program, from the CAM machine library
  const [machineId, setMachineId] = useState('')
  const [zero, setZero] = useState({ x: '', y: '', z: '' })
  const [showCost, setShowCost] = useState(false)
  const machinesQ = useQuery({ queryKey: ['cam-machines'], queryFn: () => camMachineApi.list(), retry: false, staleTime: 60_000 })
  const z = parseZero(zero.x, zero.y, zero.z)
  const reviewQ = useQuery({
    queryKey: ['setup-sheet-machine', machineId, programId, versionId, z.zero?.x, z.zero?.y, z.zero?.z, code.length],
    queryFn: () => camMachineApi.review(machineId, { programs: [{ label: 'Program', code }], ...(z.zero ? { zero: z.zero } : {}) }),
    enabled: !!machineId && !!code.trim() && !('error' in z && z.error), retry: false,
  })
  const review = reviewQ.data?.programs[0]
  const machineBlock = review && reviewQ.data && (
    <>
      <h2>Machine check: {reviewQ.data.machine.name}</h2>
      <p style={{ margin: '2px 0' }}>
        {review.check.ok ? 'Inside the machine limits' : 'NOT inside the machine limits'}{review.check.travelChecked ? '' : ' (travel not checked: machine position of the work offset not given)'}.
        {' '}Reach from work zero: X {review.check.reach.x?.join(' to ') ?? '-'} · Y {review.check.reach.y?.join(' to ') ?? '-'} · Z {review.check.reach.z?.join(' to ') ?? '-'} mm.
        {' '}Time on this machine {review.time.totalMin.toFixed(1)} min (cutting {review.time.cutMin.toFixed(1)}, rapid {review.time.rapidMin.toFixed(1)}, tool changes {review.time.changeMin.toFixed(1)}).
        {showCost && (review.cost.cost !== null ? <> Machining cost {rupees(review.cost.cost)}.</> : <> No cost: {review.cost.rateText}</>)}
      </p>
      {review.check.findings.filter(w => w.level !== 'note').length > 0 && <ul className="ssheet-warn" style={{ margin: '2px 0', paddingLeft: 18 }}>{review.check.findings.filter(w => w.level !== 'note').map((w, i) => <li key={i}>{w.level === 'refuse' ? 'REFUSED: ' : 'WARNING: '}{w.text}</li>)}</ul>}
    </>
  )

  const data = sheet.data
  const setups: PlanSetup[] = data?.version.setupPlan?.operations ?? []
  const pages: (PlanSetup | null)[] = setups.length ? setups : [null]

  const body = (() => {
    if (sheet.isLoading) return <div className="ssheet-page">Loading the setup sheet…</div>
    if (sheet.error || !data) return <div className="ssheet-page">Could not load the setup sheet. <button className="underline" onClick={() => sheet.refetch()}>Try again</button></div>
    if (!code.trim()) return <div className="ssheet-page">This version has no program code yet, so there is nothing to put on a sheet.</div>
    const warnings = collectWarnings([
      ...calc.parsed.notes.map(n => ({ severity: 'info' as const, text: n.text, line: n.line })),
      ...calc.issues.map(i => ({ severity: i.severity, text: i.text, line: i.line })),
      ...calc.times.warnings.map(w => ({ severity: 'warning' as const, text: w })),
    ])
    const tm = calc.times
    return pages.map((st, idx) => {
      const lib = libQ.data ?? []
      const planTools: SheetPlanTool[] = st?.tools?.length ? st.tools
        : data.tools.map(t => ({ toolNo: t.toolPosition ?? '', description: [t.toolName, t.specification].filter(Boolean).join(' · '), holder: null, stickOutMm: null, notes: null })).filter(t => t.toolNo)
      const rows = buildToolRows(planTools, lib, tm.perTool)
      const tot = sheetTotals(rows, tm.totalSec)
      return (
        <section className="ssheet-page" key={idx}>
          <h1>Setup sheet{st ? ` — setup ${st.opNo}` : ''} <span style={{ fontWeight: 'normal', fontSize: '10pt' }}>({idx + 1} / {pages.length})</span></h1>
          <div className="ssheet-head">
            <Cell label="Item" value={data.item ? `${data.item.code} — ${data.item.name}` : null} />
            <Cell label="Drawing" value={data.item?.drawingNo ?? shapeQ.data?.drawing} />
            <Cell label="Revision" value={null} />
            <Cell label="Program / version" value={`${data.program.programNo} v${data.version.version}`} />
            <Cell label="Machine" value={data.machine ? `${data.machine.code} — ${data.machine.name}` : data.program.machineType} />
            <Cell label="Controller" value={data.program.controller} />
            <Cell label="Material" value={data.item?.materialSpec} />
            <Cell label="Stock size" value={st?.stockDimensions ?? (calc.world ? `${calc.world.fromProgram ? 'program: ' : 'box + 3 mm: '}${(calc.world.stock.hi[0] - calc.world.stock.lo[0]).toFixed(1)} × ${(calc.world.stock.hi[1] - calc.world.stock.lo[1]).toFixed(1)} × ${(calc.world.stock.hi[2] - calc.world.stock.lo[2]).toFixed(1)} mm` : null)} />
            <Cell label="Work offset" value={st?.workOffset} />
            <Cell label="Work zero position" value={st?.workZeroDescription} />
            <Cell label="Zero measured with" value={zeroLabel(st?.zeroMeasuringMethod)} />
            <Cell label="Clamping" value={st ? `${st.clampingMethod}${st.jawSizeMm != null ? ` (jaws ${st.jawSizeMm} mm)` : ''}${st.fixtureCode ? ` · fixture ${st.fixtureCode}` : ''}` : data.operation?.fixtureCode} />
            <Cell label="Located on" value={st?.locatingSurfaces} />
            <Cell label="Clamp points" value={st?.clampPoints} />
          </div>
          {!st && <p style={{ fontSize: '9pt' }}>No setup plan on this version: clamping and zero come from the routing step and the programmer.</p>}

          <h2>Pictures</h2>
          {shapeQ.isLoading ? <p>Drawing the pictures…</p>
            : !shapeQ.data ? <p>There is no 3D model for this program, so no pictures can be drawn.</p>
            : picError ? <p>{picError}</p>
            : pics ? (
              <div className="ssheet-pics">
                <figure style={{ margin: 0 }}><img src={pics.model} alt="Model with work zero and stock outline" /><p>Model, {SHEET_VIEWS.find(v => v.value === view)?.label.toLowerCase()} view. Red dot ZERO: X red, Y green, Z blue (towards the tool). Orange: stock outline{calc.world?.stock.round ? ' (box round the bar)' : ''}.</p></figure>
                <figure style={{ margin: 0 }}><img src={pics.path} alt="Tool path overview" /><p>Tool path overview. Grey: rapids. Colours by tool: {rows.filter(r => r.toolNo != null).map(r => `T${r.toolNo}`).join(', ') || '—'}.</p></figure>
              </div>
            ) : <p>Drawing the pictures…</p>}
          {pics && <p style={{ fontSize: '8pt', margin: '2px 0 0' }}>{setups.length > 1 ? 'The pictures are of the whole program; they are the same on every setup page. ' : ''}{rows.map(r => r.toolNo == null ? null : <span key={r.label} style={{ marginRight: 8 }}><span style={{ color: toolColour(r.toolNo) }}>&#9632;</span> T{r.toolNo}</span>)}</p>}

          <h2>Tools</h2>
          {rows.length === 0 ? <p>No tools found in the setup plan or in the program.</p> : (
            <table>
              <thead><tr><th>T#</th><th>Tool</th><th className="n">Dia (mm)</th><th className="n">Stick-out (mm)</th><th>Holder</th><th className="n">Cut time</th><th className="n">Time with rapids</th><th>Note</th></tr></thead>
              <tbody>
                {rows.map(r => (
                  <tr key={r.label}>
                    <td>{r.label}</td><td>{r.description || '—'}</td><td className="n">{r.diameterMm ?? '—'}</td><td className="n">{r.stickOutMm ?? '—'}</td>
                    <td>{r.holder ?? '—'}</td><td className="n">{r.cutSec ? clock(r.cutSec) : '—'}</td><td className="n">{r.totalSec ? clock(r.totalSec) : '—'}</td>
                    <td>{[r.notes, r.flag === 'NOT_IN_PLAN' ? 'used by the program, not in the plan' : r.flag === 'NOT_USED' ? 'in the plan, not used by the program' : null].filter(Boolean).join('; ')}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr><th colSpan={5}>{tot.tools} tool{tot.tools === 1 ? '' : 's'} · cycle time of the program (with tool changes)</th><th className="n">{clock(tot.cutSec)}</th><th className="n">{clock(tot.totalSec)}</th><th /></tr></tfoot>
            </table>
          )}

          {machineBlock}
          <h2>Notes and warnings</h2>
          {st?.notes && <p style={{ margin: '2px 0' }}>{st.notes}</p>}
          {data.operation?.workInstructions && <p style={{ margin: '2px 0' }}>{data.operation.workInstructions}</p>}
          {warnings.length ? <ul className="ssheet-warn" style={{ margin: '2px 0', paddingLeft: 18 }}>{warnings.slice(0, 20).map((w, i) => <li key={i}>{w.severity === 'info' ? '' : `${w.severity.toUpperCase()}: `}{w.text}{w.line ? ` (line ${w.line})` : ''}</li>)}</ul> : <p style={{ margin: '2px 0' }}>No notes or warnings from the program.</p>}

          <div className="ssheet-sign">
            {['Programmed by', 'Setup done by', 'First piece approved (quality)', 'Released by'].map(l => <div key={l}>{l}<br /><br />Name / sign / date</div>)}
          </div>
        </section>
      )
    })
  })()

  return (
    <div className="ssheet-root">
      <style>{PRINT_CSS}</style>
      <div className="ssheet-noprint" style={{ position: 'sticky', top: 0, zIndex: 1, background: '#212529', color: '#fff', padding: '8px 12px', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <b>Setup sheet</b>
        <label style={{ fontSize: 13 }}>Picture view{' '}
          <select value={view} onChange={e => setView(e.target.value as SheetView)} style={{ color: '#000' }}>
            {SHEET_VIEWS.map(v => <option key={v.value} value={v.value}>{v.label}</option>)}
          </select>
        </label>
        <label style={{ fontSize: 13 }}>Machine{' '}
          <select aria-label="Machine for the check" value={machineId} onChange={e => setMachineId(e.target.value)} style={{ color: '#000' }}>
            <option value="">None</option>
            {(machinesQ.data ?? []).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </label>
        {machineId && (['x', 'y', 'z'] as const).map(k => (
          <input key={k} aria-label={`Work offset machine ${k.toUpperCase()}`} placeholder={`Zero ${k.toUpperCase()}`} type="number" value={zero[k]} onChange={e => setZero({ ...zero, [k]: e.target.value })} style={{ color: '#000', width: 80 }} />
        ))}
        {machineId && <label style={{ fontSize: 13 }}><input type="checkbox" checked={showCost} onChange={e => setShowCost(e.target.checked)} /> Print the cost</label>}
        <Button size="sm" variant="secondary" onClick={() => window.print()}><Printer className="mr-1 h-3.5 w-3.5" />Print / Save as PDF</Button>
        <span style={{ flex: 1 }} />
        <Button size="sm" variant="secondary" onClick={onClose}><X className="mr-1 h-3.5 w-3.5" />Close</Button>
      </div>
      {body}
    </div>
  )
}

/** The button for the sheets tab; the sheet itself opens over the page */
export function SetupSheetPictures({ programId, versionId, code }: { programId: string; versionId: string; code: string | undefined }) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)} disabled={!code}>
        <ImageIcon className="mr-1 h-3.5 w-3.5" />Setup sheet
      </Button>
      {open && createPortal(<div className="ssheet-portal"><SheetBody programId={programId} versionId={versionId} code={code ?? ''} onClose={() => setOpen(false)} /></div>, document.body)}
    </>
  )
}
