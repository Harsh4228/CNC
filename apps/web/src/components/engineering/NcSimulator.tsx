/**
 * Simulates an NC program on the item's 3D model: the code beside the part, the tool path drawn on it, a tool that
 * moves along it (play, step, jump to a line), and checks of the code and of the path against the model. The code can
 * be edited here and is re-read as you type; saving puts it in the version. Loaded only when opened (three.js).
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { AlertTriangle, CheckCircle2, ChevronsLeft, ChevronsRight, Pause, Play, Save, ShieldCheck, XCircle } from 'lucide-react'
import { ToolShapeView, axisInModel } from './NcToolShape'
import NcStockPanel, { DEFAULT_TOOL, type StockView, type ToolSettings } from './NcStockPanel'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi } from '@/lib/api'
import type { CamShape } from '@/lib/api'
import { meshShape } from '@/lib/camMesh'
import { loadCamSettings } from '@/lib/camSettings'
import { errorMessage } from '@/lib/platformApi'
import { detectMode, parseNc, startAngle, type Mode, type V3 } from '@/lib/ncSim'
import { MeshIndex, checkAgainstModel, checkCode, toWorld, zeroedFrame, type Checked, type Frame, type Issue } from '@/lib/ncSimWorld'
import {
  StockGrid, StockRun, autoStock, buildFixtures, fixturesFromEdits, stockFromEdits, compareStock, defaultFixtureSettings, diameterFromLabel, exposedStock, fillModel, flaggedCells,
  fromLocal, partBounds, stockFromCode, toLocal, toolAxisLocal, voxelSize, type Comparison, type Fixture, type FixtureSettings, type SimIssue, type ToolDims,
} from '@/lib/ncSimStock'
import { latheToolDims } from '@/lib/latheHolders'

/** What the scene draws of the stock: cube centres in the part's local frame, and the cube size */
interface VoxelPayload { size: number; stock: Float32Array | null; left: Float32Array | null; over: Float32Array | null }

const MODES: [Mode, string][] = [['LATHE_A', 'Lathe, end A'], ['LATHE_B', 'Lathe, end B'], ['MILL_A', 'VMC, side A'], ['MILL_B', 'VMC, side B'], ['ROTARY', 'VMC, 4th axis']]
const TOOL_COLOURS = [0x2563eb, 0x16a34a, 0xd97706, 0x9333ea, 0xdb2777, 0x0891b2, 0x65a30d, 0xea580c]
const SPEEDS = [1, 5, 20, 100, 500]

export default function NcSimulator({ programId, versionId, code, canEdit }: { programId: string; versionId: string; code: string; canEdit: boolean }) {
  const qc = useQueryClient()
  const shapeQuery = useQuery({
    queryKey: ['nc-model-shape', programId],
    queryFn: () => engineeringApi.getNcModelShape(programId) as Promise<CamShape>,
    staleTime: 5 * 60_000, retry: false,
  })
  const shape = shapeQuery.data

  const [draft, setDraft] = useState(code)
  const [editing, setEditing] = useState(false)
  const [mode, setMode] = useState<Mode>(() => detectMode(code))
  const rot = useMemo(() => loadCamSettings().mill.rotary, [])
  useEffect(() => { setDraft(code); setMode(detectMode(code)) }, [code])
  const changed = draft !== code

  const parsed = useMemo(() => parseNc(draft, mode), [draft, mode])
  const codeIssues = useMemo(() => checkCode(draft, parsed), [draft, parsed])
  // A lathe program whose Z0 is the stock face (or a plane in the part) is mapped with the finished face where the header puts it
  const mapFrame = useMemo(() => (shape ? zeroedFrame(shape.frame, parsed) : null), [shape, parsed])
  const world = useMemo(() => (shape && mapFrame ? parsed.segs.map(s => ({ a: toWorld(mode, s.a, startAngle(s), mapFrame, rot), b: toWorld(mode, s.b, s.angle, mapFrame, rot) })) : []), [parsed, shape, mapFrame, mode, rot])

  // The model's triangles, once; the checks run on demand (they take a few seconds on a big part)
  const meshes = useMemo(() => (shape ? meshShape(shape.faces) : []), [shape])
  const indexRef = useRef<MeshIndex | null>(null)
  const [modelChecks, setModelChecks] = useState<Checked | null>(null)
  const [checking, setChecking] = useState(false)
  useEffect(() => { indexRef.current = null; setModelChecks(null) }, [shape])
  useEffect(() => { setModelChecks(null) }, [draft, mode])
  const runChecks = () => {
    if (!shape) return
    setChecking(true)
    setTimeout(() => {
      try {
        indexRef.current ??= new MeshIndex(meshes.map(m => m.positions))
        setModelChecks(checkAgainstModel(parsed, mapFrame ?? shape.frame, rot, indexRef.current))
      } finally { setChecking(false) }
    }, 30)
  }

  // ── Material removal and clearance ───────────────────────────────────────
  const [stockOpen, setStockOpen] = useState(false)
  const [stockView, setStockView] = useState<StockView>('stock')
  const [cells, setCells] = useState(150_000)
  const [margin, setMargin] = useState(3)
  const [toolSet, setToolSet] = useState<ToolSettings>(DEFAULT_TOOL)
  const [fixtureSet, setFixtureSet] = useState<FixtureSettings | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [simInfo, setSimInfo] = useState<{ done: number; removedPct: number; issues: SimIssue[] }>({ done: 0, removedPct: 0, issues: [] })
  const [comparison, setComparison] = useState<Comparison | null>(null)
  const [modelVersion, setModelVersion] = useState(0)
  const modelRef = useRef<{ grid: StockGrid; occ: Uint8Array; ready: boolean } | null>(null)
  const voxelRef = useRef<VoxelPayload | null>(null)
  const fixtureRef = useRef<Fixture[]>([])
  const simRef = useRef<StockRun | null>(null)
  const checkingRef = useRef(false)

  const round = mode === 'LATHE_A' || mode === 'LATHE_B' || !!shape?.frame.turned
  const bounds = useMemo(() => (shape ? partBounds(meshes.map(m => m.positions), shape.frame) : null), [shape, meshes])
  const programStock = useMemo(() => (round ? stockFromCode(draft) : null), [round, draft])
  // The stock and fixtures drawn in the CAM model editor win over the automatic ones
  const editedStock = useMemo(() => stockFromEdits(shape?.edits), [shape])
  const editedFixtures = useMemo(() => fixturesFromEdits(shape?.edits), [shape])
  const stockSpec = useMemo(() => (editedStock ? editedStock.spec : bounds ? autoStock(bounds, round, margin, programStock) : null), [editedStock, bounds, round, margin, programStock])
  const stockNote = (editedFixtures.length ? `Fixtures: ${editedFixtures.length} placed in the CAM model editor are used; the vice and chuck sizes below do not apply. ` : '') + (editedStock ? editedStock.note : programStock && round
    ? `Stock from the program's own header: Ø${programStock.dia} × ${programStock.length} mm.`
    : 'The program does not state its stock, so the stock is the part\'s box (or bar) plus the margin below.')
  useEffect(() => {
    if (stockSpec && bounds) setFixtureSet(defaultFixtureSettings(stockSpec, bounds.hi[2] - bounds.lo[2]))
    // The fixtures follow the stock size only when the part or kind of setup changes, so typed values are kept
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bounds, mode, round])
  const grid = useMemo(() => (stockOpen && stockSpec ? new StockGrid(stockSpec.lo, stockSpec.hi, voxelSize(stockSpec.lo, stockSpec.hi, cells), stockSpec.round, stockSpec.R) : null), [stockOpen, stockSpec, cells])
  const fixtures: Fixture[] = useMemo(() => (editedFixtures.length ? editedFixtures : stockSpec && bounds && fixtureSet ? buildFixtures(mode, stockSpec, bounds, fixtureSet) : []), [editedFixtures, stockSpec, bounds, fixtureSet, mode])
  const lathe = mode === 'LATHE_A' || mode === 'LATHE_B'
  const toolFor = useMemo(() => (n: number): ToolDims => {
    if (lathe) return latheToolDims(toolSet.noseDia, toolSet.latheHolder, mode === 'LATHE_B' ? 'B' : 'A')
    const label = parsed.tools.find(t => t.n === n)?.label ?? ''
    const d = diameterFromLabel(label) ?? toolSet.cutDia
    return { cutDia: d, cutLen: toolSet.cutLen, shankDia: toolSet.shankDia || d, shankLen: toolSet.shankLen, holderDia: toolSet.holderDia, holderLen: toolSet.holderLen, holderTaper: toolSet.holderTaper }
  }, [lathe, parsed, toolSet, mode])
  // 'Show tool and holder': the tool drawn at the current line, red where the clearance check found a problem on that line
  const [showTool, setShowTool] = useState(false)
  const toolView = useRef({ on: false, dimsFor: toolFor, mode, rot, bad: new Set<number>() })
  toolView.current = { on: showTool, dimsFor: toolFor, mode, rot, bad: new Set(simInfo.issues.map(i => i.line)) }
  const sim = useMemo(() => (grid && shape
    ? new StockRun({ segs: parsed.segs, mode, rot, grid, fixtures, toolFor, toLocalPoint: (q, a) => toLocal(toWorld(mode, q, a, mapFrame ?? shape.frame, rot), shape.frame) })
    : null), [grid, shape, mapFrame, parsed, mode, rot, fixtures, toolFor])
  useEffect(() => { simRef.current = sim; setSimInfo({ done: 0, removedPct: 0, issues: [] }); setComparison(null) }, [sim])

  const buildIndex = () => { indexRef.current ??= new MeshIndex(meshes.map(m => m.positions)); return indexRef.current }
  /** The finished model as cells of the stock grid (needed to compare); built in slices so the page stays alive */
  const ensureModel = (): Promise<void> => new Promise(resolve => {
    if (!grid || !shape) return resolve()
    if (modelRef.current?.grid === grid && modelRef.current.ready) return resolve()
    const rec = { grid, occ: new Uint8Array(grid.data.length), ready: false }
    modelRef.current = rec
    let from = 0
    const chunk = () => {
      if (modelRef.current !== rec) return resolve()
      const index = buildIndex()
      const t0 = performance.now()
      while (from < rec.occ.length && performance.now() - t0 < 25) from = fillModel(grid, rec.occ, l => index.inside(fromLocal(l, shape.frame)), from, from + 1500)
      setBusy(`Preparing the model ${Math.round(100 * from / rec.occ.length)}%`)
      if (from >= rec.occ.length) { rec.ready = true; setBusy(null); setModelVersion(v => v + 1); resolve() } else setTimeout(chunk, 0)
    }
    setTimeout(chunk, 10)
  })
  useEffect(() => { if (stockOpen && stockView === 'compare' && grid) void ensureModel() }, [stockOpen, stockView, grid]) // eslint-disable-line react-hooks/exhaustive-deps

  const checkNow = async () => {
    const run = simRef.current
    if (!run || !shape) return
    setPlaying(false)
    if (stockView === 'off') setStockView('compare')
    setBusy('Preparing…')
    await ensureModel()
    if (simRef.current !== run) { setBusy(null); return }
    const index = buildIndex()
    run.setPartCheck(l => index.deepInside(fromLocal(l, shape.frame), 0.05))
    run.reset()
    checkingRef.current = true
    atRef.current = total; setAt(total)
    await new Promise<void>(done => {
      const wait = () => {
        if (run.finished || simRef.current !== run) return done()
        setBusy(`Running the program ${Math.round(100 * run.cursor / Math.max(run.total, 1))}%`)
        setTimeout(wait, 120)
      }
      wait()
    })
    checkingRef.current = false
    setBusy(null)
    setModelVersion(v => v + 1)
  }

  // While the panel is open the run follows the playback position, a slice per frame; the picture is refreshed a few times a second
  useEffect(() => {
    voxelRef.current = null
    scene.current?.setVoxels(null)
    if (!sim || !grid || !shape) return
    let raf = 0, lastPush = 0, lastIssues = -1
    const push = () => {
      sim.dirty = false
      lastIssues = sim.issues.length
      let payload: VoxelPayload | null = null
      let cmp: Comparison | null = null
      const model = modelRef.current
      if (stockView === 'stock') payload = { size: grid.vox, stock: exposedStock(grid, 120_000), left: null, over: null }
      else if (stockView === 'compare' && model?.grid === grid && model.ready) {
        cmp = compareStock(grid, model.occ)
        payload = { size: grid.vox, stock: null, left: flaggedCells(grid, cmp.state, 1, 120_000), over: flaggedCells(grid, cmp.state, 2, 120_000) }
      }
      voxelRef.current = payload
      scene.current?.setVoxels(payload)
      setComparison(cmp)
      setSimInfo({ done: sim.cursor, removedPct: 100 * (1 - grid.count() / Math.max(grid.count(grid.initial), 1)), issues: sim.issues.slice() })
    }
    push()
    const tick = () => {
      raf = requestAnimationFrame(tick)
      const target = Math.floor(atRef.current)
      if (sim.cursor > target) sim.reset()
      if (sim.cursor < target) sim.advance(target, checkingRef.current ? 30 : 10)
      const now = performance.now()
      if (now - lastPush > 250 && (sim.dirty || sim.issues.length !== lastIssues || sim.cursor !== (simInfoCursor.current))) { lastPush = now; simInfoCursor.current = sim.cursor; push() }
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [sim, grid, shape, stockView, modelVersion])
  const simInfoCursor = useRef(-1)
  useEffect(() => { if (!stockOpen) { voxelRef.current = null; scene.current?.setVoxels(null) } }, [stockOpen])
  const simIssues: Issue[] = useMemo(() => (shape ? simInfo.issues.map(i => ({ ...i, at: fromLocal(i.at, shape.frame) })) : []), [simInfo.issues, shape])

  // Playback: a position along the path, in segments (fractional)
  const [at, setAt] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [marked, setMarked] = useState<V3 | null>(null)
  const atRef = useRef(0)
  const total = parsed.segs.length
  useEffect(() => { atRef.current = Math.min(at, total); }, [at, total])
  useEffect(() => { if (at > total) setAt(total) }, [total, at])
  useEffect(() => {
    if (!playing) return
    let last = performance.now(), raf = 0, tick = 0
    const step = (now: number) => {
      const dt = (now - last) / 1000
      last = now
      atRef.current = Math.min(total, atRef.current + dt * 12 * speed)
      if (++tick % 4 === 0 || atRef.current >= total) setAt(atRef.current)
      if (atRef.current >= total) { setPlaying(false); return }
      raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [playing, speed, total])

  const current = parsed.segs[Math.min(Math.max(Math.ceil(at) - 1, 0), total - 1)]
  const currentLine = current?.line ?? 1
  const toolNow = parsed.tools.find(t => t.n === current?.tool)
  const jumpToLine = (line: number) => {
    const k = parsed.segs.findIndex(s => s.line >= line)
    setPlaying(false)
    setAt(k < 0 ? total : k + 1)
  }
  const toolStarts = useMemo(() => parsed.segs.flatMap((s, i) => (i === 0 || parsed.segs[i - 1].tool !== s.tool ? [i] : [])), [parsed])
  const stepTool = (dir: 1 | -1) => {
    const here = Math.max(Math.ceil(at) - 1, 0)
    const target = dir > 0 ? toolStarts.find(i => i > here) ?? total - 1 : [...toolStarts].reverse().find(i => i < here) ?? 0
    setPlaying(false)
    setAt(target + 1)
  }

  const save = useMutation({
    mutationFn: () => engineeringApi.saveVersionCode(programId, versionId, { code: draft, source: 'MANUAL' }),
    onSuccess: () => {
      toast({ title: 'Code saved', description: 'Any earlier simulation sign-off no longer covers it.' })
      void qc.invalidateQueries({ queryKey: ['nc-program', programId] })
      void qc.invalidateQueries({ queryKey: ['gcode-file'] })
      setEditing(false)
    },
    onError: (e) => toast({ title: 'Could not save', description: errorMessage(e), variant: 'destructive' }),
  })

  // ── The 3D scene ─────────────────────────────────────────────────────────
  const box = useRef<HTMLDivElement>(null)
  const scene = useRef<{ setOpacity: (o: number) => void; setAt: (k: number) => void; mark: (p: V3 | null) => void; setVoxels: (p: VoxelPayload | null) => void; setFixtures: (f: Fixture[]) => void } | null>(null)
  const [opacity, setOpacity] = useState(0.35)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const el = box.current
    if (!el || !shape) return
    let renderer: THREE.WebGLRenderer
    try { renderer = new THREE.WebGLRenderer({ antialias: true }) } catch { setFailed(true); return }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.setClearColor(0xf1f5f9)
    el.appendChild(renderer.domElement)
    const sc = new THREE.Scene()
    sc.add(new THREE.HemisphereLight(0xffffff, 0x8a93a3, 1.4))
    const sun = new THREE.DirectionalLight(0xffffff, 1.2)
    sc.add(sun)
    const group = new THREE.Group()

    const modelMaterials: THREE.MeshStandardMaterial[] = []
    const faceMeshes = meshes.map((m) => {
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute(m.positions, 3))
      g.setAttribute('normal', new THREE.Float32BufferAttribute(m.normals, 3))
      const mat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.2, roughness: 0.6, side: THREE.DoubleSide, transparent: true, opacity: 0.35, depthWrite: false })
      modelMaterials.push(mat)
      const mesh = new THREE.Mesh(g, mat)
      group.add(mesh)
      return mesh
    })

    // The whole path, dim; and the part of it already made, bright and coloured by tool
    const pos: number[] = [], bright: number[] = [], dim: number[] = []
    const colour = new THREE.Color()
    world.forEach((w, i) => {
      pos.push(...w.a, ...w.b)
      const s = parsed.segs[i]
      colour.set(s.rapid ? 0xf59e0b : TOOL_COLOURS[Math.abs(s.tool) % TOOL_COLOURS.length])
      for (let k = 0; k < 2; k++) { bright.push(colour.r, colour.g, colour.b); dim.push(colour.r * 0.45 + 0.5, colour.g * 0.45 + 0.5, colour.b * 0.45 + 0.5) }
    })
    const lineGeometry = (colours: number[]) => new THREE.BufferGeometry()
      .setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
      .setAttribute('color', new THREE.Float32BufferAttribute(colours, 3))
    const futureGeometry = lineGeometry(dim), doneGeometry = lineGeometry(bright)
    const future = new THREE.LineSegments(futureGeometry, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.6 }))
    const done = new THREE.LineSegments(doneGeometry, new THREE.LineBasicMaterial({ vertexColors: true }))
    doneGeometry.setDrawRange(0, 0)
    group.add(future, done)

    const bounds = new THREE.Box3()
    for (const m of faceMeshes) bounds.expandByObject(m)
    if (bounds.isEmpty()) bounds.setFromBufferAttribute(futureGeometry.getAttribute('position') as THREE.BufferAttribute)
    const centre = bounds.getCenter(new THREE.Vector3())
    const reach = Math.max(bounds.getSize(new THREE.Vector3()).length(), 1)
    group.position.copy(centre).negate()
    sc.add(group)

    // The stock cubes and the fixtures live in the part's own frame (u, v, d at o)
    const local = new THREE.Group()
    local.matrixAutoUpdate = false
    local.matrix.makeBasis(new THREE.Vector3(...shape.frame.u), new THREE.Vector3(...shape.frame.v), new THREE.Vector3(...shape.frame.d)).setPosition(...shape.frame.o)
    group.add(local)
    const voxelObjects: THREE.Object3D[] = [], fixtureObjects: THREE.Object3D[] = []
    const drop = (list: THREE.Object3D[]) => {
      for (const o of list.splice(0)) {
        local.remove(o)
        o.traverse(n => { const m = n as THREE.Mesh; m.geometry?.dispose(); const mat = m.material as THREE.Material | undefined; mat?.dispose() })
      }
    }
    const cubes = (pts: Float32Array, size: number, colour: number, opacity: number) => {
      const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(size, size, size), new THREE.MeshStandardMaterial({ color: colour, roughness: 0.7, transparent: opacity < 1, opacity }), pts.length / 3)
      const m4 = new THREE.Matrix4()
      for (let i = 0; i < pts.length / 3; i++) mesh.setMatrixAt(i, m4.makeTranslation(pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2]))
      mesh.instanceMatrix.needsUpdate = true
      return mesh
    }
    const setVoxels = (p: VoxelPayload | null) => {
      drop(voxelObjects)
      if (!p) return
      const add = (pts: Float32Array | null, colour: number, opacity: number) => { if (pts?.length) { const c = cubes(pts, p.size, colour, opacity); local.add(c); voxelObjects.push(c) } }
      add(p.stock, 0x64748b, 0.9); add(p.left, 0xf59e0b, 1); add(p.over, 0xdc2626, 1)
    }
    const setFixtures = (list: Fixture[]) => {
      drop(fixtureObjects)
      for (const f of list) {
        let geo: THREE.BufferGeometry
        const holder = new THREE.Group()
        if (f.kind === 'box') {
          geo = new THREE.BoxGeometry(f.hi[0] - f.lo[0], f.hi[1] - f.lo[1], f.hi[2] - f.lo[2])
          holder.position.set((f.lo[0] + f.hi[0]) / 2, (f.lo[1] + f.hi[1]) / 2, (f.lo[2] + f.hi[2]) / 2)
        } else {
          geo = new THREE.CylinderGeometry(f.r, f.r, Math.abs(f.z1 - f.z0), 40).rotateX(Math.PI / 2)
          holder.position.set(0, 0, (f.z0 + f.z1) / 2)
        }
        holder.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x8b5cf6, transparent: true, opacity: 0.18, depthWrite: false })))
        holder.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0x7c3aed })))
        local.add(holder); fixtureObjects.push(holder)
      }
    }

    const tool = new THREE.Mesh(new THREE.SphereGeometry(reach * 0.012, 16, 12), new THREE.MeshBasicMaterial({ color: 0xdc2626 }))
    const flag = new THREE.Mesh(new THREE.SphereGeometry(reach * 0.014, 16, 12), new THREE.MeshBasicMaterial({ color: 0xef4444, depthTest: false }))
    flag.visible = false; flag.renderOrder = 10
    group.add(tool, flag)

    const toolShape = new ToolShapeView(group)
    const camera = new THREE.PerspectiveCamera(40, 1, reach * 0.01, reach * 20)
    camera.position.set(reach * 0.9, reach * 0.6, reach * 0.9)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.target.set(0, 0, 0)
    controls.update()

    const size = () => {
      const w = el.clientWidth, h = Math.max(el.clientHeight, 1)
      renderer.setSize(w, h, false)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
    }
    size()
    const ro = new ResizeObserver(size)
    ro.observe(el)

    const place = (k: number) => {
      const whole = Math.floor(k), frac = k - whole
      doneGeometry.setDrawRange(0, whole * 2)
      const w = world[Math.min(whole, world.length - 1)]
      if (!w) { tool.visible = false; toolShape.setEnabled(false); return }
      tool.visible = true
      const prev = whole > 0 ? world[whole - 1].b : w.a
      const from = frac > 0 ? w.a : prev, to = frac > 0 ? w.b : prev
      tool.position.set(from[0] + (to[0] - from[0]) * frac, from[1] + (to[1] - from[1]) * frac, from[2] + (to[2] - from[2]) * frac)
      const tv = toolView.current, sg = parsed.segs[Math.min(whole, parsed.segs.length - 1)]
      toolShape.setEnabled(tv.on)
      if (tv.on && sg) {
        toolShape.setSizes(tv.dimsFor(sg.tool))
        toolShape.place(tool.position.toArray() as V3, axisInModel(toolAxisLocal(tv.mode, sg.angle, tv.rot), shape.frame), tv.bad.has(sg.line))
      }
    }
    scene.current = {
      setOpacity: (o) => { for (const m of modelMaterials) m.opacity = o },
      setAt: place,
      mark: (p) => { flag.visible = !!p; if (p) flag.position.set(...p) },
      setVoxels, setFixtures,
    }
    setFixtures(fixtureRef.current)
    setVoxels(voxelRef.current)
    place(atRef.current)

    let frame = 0
    const loop = () => {
      frame = requestAnimationFrame(loop)
      controls.update()
      sun.position.copy(camera.position)
      place(atRef.current)
      renderer.render(sc, camera)
    }
    loop()

    return () => {
      scene.current = null
      drop(voxelObjects); drop(fixtureObjects)
      toolShape.dispose()
      cancelAnimationFrame(frame)
      ro.disconnect()
      controls.dispose()
      for (const m of faceMeshes) { m.geometry.dispose(); (m.material as THREE.Material).dispose() }
      futureGeometry.dispose(); doneGeometry.dispose()
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [shape, meshes, world, parsed])

  useEffect(() => { scene.current?.setOpacity(opacity) }, [opacity, shape, meshes, world])
  useEffect(() => { scene.current?.mark(marked) }, [marked, shape, meshes, world])
  useEffect(() => {
    fixtureRef.current = stockOpen ? fixtures : []
    scene.current?.setFixtures(fixtureRef.current)
  }, [fixtures, stockOpen, shape, meshes, world, parsed])

  // ── Code view: a window of lines round the current one ───────────────────
  const lines = useMemo(() => draft.split('\n'), [draft])
  const codeBox = useRef<HTMLDivElement>(null)
  const first = Math.max(0, currentLine - 40), last = Math.min(lines.length, currentLine + 60)
  useEffect(() => {
    codeBox.current?.querySelector('[data-now="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [currentLine, editing])
  const issues: Issue[] = [...codeIssues, ...(modelChecks?.issues ?? []), ...(stockOpen ? simIssues : [])]
  const errors = issues.filter(i => i.severity === 'error').length

  if (shapeQuery.isLoading) return <p className="py-10 text-center text-sm text-muted-foreground">Loading the 3D model…</p>
  if (shapeQuery.isError || !shape) {
    return (
      <div className="rounded-md border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
        <p className="font-medium">This program cannot be simulated yet.</p>
        <p className="mt-1">{errorMessage(shapeQuery.error) || 'The item has no 3D model.'} Upload the model (STEP, Parasolid, or the NX / SolidWorks / Solid Edge part file) in CAM, linked to this item, and come back here.</p>
      </div>
    )
  }

  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border bg-muted/30 px-3 py-2">
        <label className="flex items-center gap-2 text-sm">Kind of program
          <select className="h-8 rounded-md border bg-background px-2 text-sm" value={mode} onChange={e => setMode(e.target.value as Mode)}>
            {MODES.map(([m, label]) => <option key={m} value={m}>{label}</option>)}
          </select>
        </label>
        <span className="text-xs text-muted-foreground">{total} moves · {parsed.tools.length} tool(s) · {shape.unitNote}</span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-sm" title="Draw the cutter, its shank and the holder at the current line"><input type="checkbox" checked={showTool} onChange={e => setShowTool(e.target.checked)} />Show tool</label>
          <Button size="sm" variant="outline" aria-pressed={stockOpen} onClick={() => setStockOpen(v => !v)} title="Set the material, the vice or chuck and the holder, to see what is left and where the tool would hit">{stockOpen ? 'Hide material and clearance' : 'Material and clearance'}</Button>
          {canEdit && <Button size="sm" variant="outline" aria-pressed={editing} onClick={() => setEditing(v => !v)}>{editing ? 'Done editing' : 'Edit code'}</Button>}
          <Button size="sm" variant={canEdit && changed ? 'outline' : 'default'} onClick={runChecks} disabled={checking}>
            <ShieldCheck className="mr-1 h-4 w-4" />{checking ? 'Checking…' : modelChecks ? 'Check again' : 'Check against the model'}
          </Button>
          {canEdit && changed && <Button size="sm" onClick={() => save.mutate()} disabled={save.isPending}><Save className="mr-1 h-4 w-4" />{save.isPending ? 'Saving…' : 'Save code'}</Button>}
        </div>
      </div>

      <div className="grid min-w-0 gap-3 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        {/* Code */}
        <div ref={codeBox} className="order-last max-h-[50vh] min-h-[16rem] min-w-0 overflow-auto rounded-md border bg-slate-950 xl:order-none xl:max-h-[min(70vh,40rem)] xl:min-h-[22rem] font-mono text-xs text-slate-100">
          {editing ? (
            <Textarea value={draft} onChange={e => setDraft(e.target.value)} spellCheck={false} className="h-[50vh] w-full resize-none rounded-none border-0 bg-slate-950 font-mono text-xs text-slate-100" />
          ) : (
            <div className="py-1">
              {first > 0 && <div className="px-3 text-slate-500">… {first} lines above</div>}
              {lines.slice(first, last).map((text, k) => {
                const n = first + k + 1
                const bad = issues.some(i => i.line === n && i.severity === 'error')
                const warn = issues.some(i => i.line === n)
                return (
                  <button key={n} type="button" data-now={n === currentLine} onClick={() => jumpToLine(n)}
                    className={`flex w-full gap-3 whitespace-pre px-3 text-left hover:bg-slate-800 ${n === currentLine ? 'bg-blue-900/70' : ''} ${bad ? 'text-red-300' : warn ? 'text-amber-300' : ''}`}>
                    <span className={`w-3 shrink-0 select-none ${bad ? 'text-red-400' : 'text-amber-400'}`}>{warn ? '●' : ''}</span>
                    <span className="w-10 shrink-0 select-none text-right text-slate-500">{n}</span>
                    <span>{text || ' '}</span>
                  </button>
                )
              })}
              {last < lines.length && <div className="px-3 text-slate-500">… {lines.length - last} lines below</div>}
            </div>
          )}
        </div>

        {/* 3D */}
        <div className="min-w-0 space-y-2">
          {failed ? <p className="py-10 text-center text-sm text-muted-foreground">This browser cannot show 3D.</p>
            : <div ref={box} className="h-[clamp(18rem,46vh,34rem)] w-full touch-none overflow-hidden rounded-md border bg-muted/20" />}
          <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/30 px-2 py-1.5">
            <Button size="icon" variant="outline" className="h-8 w-8" aria-label="Previous tool" onClick={() => stepTool(-1)} title="Previous tool"><ChevronsLeft className="h-4 w-4" /></Button>
            <Button size="icon" className="h-8 w-8" aria-label={playing ? 'Pause' : 'Play'} onClick={() => { if (at >= total) setAt(0); setPlaying(p => !p) }} title={playing ? 'Pause' : 'Play'}>
              {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            </Button>
            <Button size="icon" variant="outline" className="h-8 w-8" aria-label="Next tool" onClick={() => stepTool(1)} title="Next tool"><ChevronsRight className="h-4 w-4" /></Button>
            <select aria-label="Playback speed" className="h-8 rounded-md border bg-background px-1 text-xs" value={speed} onChange={e => setSpeed(Number(e.target.value))}>
              {SPEEDS.map(s => <option key={s} value={s}>{s}×</option>)}
            </select>
            <input type="range" min={0} max={Math.max(total, 1)} step={0.01} value={Math.min(at, total)} aria-label="Position in the program" className="min-w-[8rem] flex-1"
              onChange={e => { setPlaying(false); setAt(Number(e.target.value)) }} />
            <label className="flex items-center gap-1 text-xs text-muted-foreground" title="How see-through the part is">Part
              <input type="range" min={0} max={1} step={0.05} value={opacity} onChange={e => setOpacity(Number(e.target.value))} className="w-20" />
            </label>
          </div>
          <p className="text-xs text-muted-foreground">
            Line {currentLine}{toolNow ? ` · T${toolNow.n} ${toolNow.label}` : ''}{current ? (current.rapid ? ' · rapid' : ' · cutting') : ''}
            {' '}· blue / green … = cutting, by tool; amber = rapid; red dot = the tool
          </p>
          {showTool && (
            <p className="text-xs text-muted-foreground">
              Tool at line {currentLine}: green cutter, grey shank, violet holder (sizes from “Material and clearance”{lathe ? '; a lathe insert shows only its nose, the lathe tool holder is not drawn' : ''}).
              {simInfo.issues.some(i => i.line === currentLine)
                ? <b className="text-red-700"> Red: {simInfo.issues.find(i => i.line === currentLine)?.text}.</b>
                : stockOpen ? ' It turns red where the clearance check finds a problem.' : ' Open “Material and clearance” to see clearance problems in red.'}
            </p>
          )}
        </div>
      </div>

      {stockOpen && (
        <NcStockPanel mode={mode} view={stockView} onView={setStockView} cells={cells} onCells={setCells} margin={margin} onMargin={setMargin}
          stockNote={stockNote} tool={toolSet} onTool={setToolSet} fixtures={fixtureSet} onFixtures={setFixtureSet} busy={busy}
          progress={{ done: simInfo.done, total }} removedPct={simInfo.removedPct} comparison={comparison}
          collisions={simInfo.issues.length} onCheck={() => void checkNow()} />
      )}

      {/* Checks */}
      <div className="rounded-md border p-3 text-sm">
        <p className="mb-2 flex items-center gap-2 font-medium">
          {errors ? <XCircle className="h-4 w-4 text-red-600" /> : modelChecks ? <CheckCircle2 className="h-4 w-4 text-green-600" /> : <AlertTriangle className="h-4 w-4 text-amber-600" />}
          Checks
          {modelChecks
            ? <span className="text-xs font-normal text-muted-foreground">against the model: {modelChecks.checkedPoints} points{modelChecks.deviation !== null ? `, finishing pass within ${modelChecks.deviation} mm` : ''}</span>
            : <span className="text-xs font-normal text-muted-foreground">of the code only — press “Check against the model” for gouges and crashes</span>}
        </p>
        {issues.length === 0 ? (
          <p className="text-green-700">{modelChecks ? 'No over-cut into the finished part and no rapid through it was found.' : 'Nothing found in the code itself.'}</p>
        ) : (
          <ul className="space-y-1">
            {issues.map((i, k) => (
              <li key={k}>
                <button type="button" className="flex w-full items-start gap-2 rounded px-1 text-left hover:bg-muted" onClick={() => { jumpToLine(i.line); setMarked(i.at ?? null) }}>
                  {i.severity === 'error' ? <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />}
                  <span><b>Line {i.line}:</b> {i.text}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-xs text-muted-foreground">
          The first check is the tool tip against the finished model. It does not know your machine and does not apply cutter or nose compensation;
          the chuck, vice, holder and stock of “Material and clearance” are assumed sizes, not yours. It helps find mistakes early; it does not replace proving the program out on the machine.
        </p>
      </div>
    </div>
  )
}
