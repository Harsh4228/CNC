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
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi } from '@/lib/api'
import type { CamShape } from '@/lib/api'
import { meshShape } from '@/lib/camMesh'
import { loadCamSettings } from '@/lib/camSettings'
import { errorMessage } from '@/lib/platformApi'
import { detectMode, parseNc, type Mode, type V3 } from '@/lib/ncSim'
import { MeshIndex, checkAgainstModel, checkCode, toWorld, type Checked, type Frame, type Issue } from '@/lib/ncSimWorld'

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
  const world = useMemo(() => (shape ? parsed.segs.map(s => ({ a: toWorld(mode, s.a, s.angle, shape.frame, rot), b: toWorld(mode, s.b, s.angle, shape.frame, rot) })) : []), [parsed, shape, mode, rot])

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
        setModelChecks(checkAgainstModel(parsed, shape.frame, rot, indexRef.current))
      } finally { setChecking(false) }
    }, 30)
  }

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
  const scene = useRef<{ setOpacity: (o: number) => void; setAt: (k: number) => void; mark: (p: V3 | null) => void } | null>(null)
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

    const tool = new THREE.Mesh(new THREE.SphereGeometry(reach * 0.012, 16, 12), new THREE.MeshBasicMaterial({ color: 0xdc2626 }))
    const flag = new THREE.Mesh(new THREE.SphereGeometry(reach * 0.014, 16, 12), new THREE.MeshBasicMaterial({ color: 0xef4444, depthTest: false }))
    flag.visible = false; flag.renderOrder = 10
    group.add(tool, flag)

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
      if (!w) { tool.visible = false; return }
      tool.visible = true
      const prev = whole > 0 ? world[whole - 1].b : w.a
      const from = frac > 0 ? w.a : prev, to = frac > 0 ? w.b : prev
      tool.position.set(from[0] + (to[0] - from[0]) * frac, from[1] + (to[1] - from[1]) * frac, from[2] + (to[2] - from[2]) * frac)
    }
    scene.current = {
      setOpacity: (o) => { for (const m of modelMaterials) m.opacity = o },
      setAt: place,
      mark: (p) => { flag.visible = !!p; if (p) flag.position.set(...p) },
    }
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

  // ── Code view: a window of lines round the current one ───────────────────
  const lines = useMemo(() => draft.split('\n'), [draft])
  const codeBox = useRef<HTMLDivElement>(null)
  const first = Math.max(0, currentLine - 40), last = Math.min(lines.length, currentLine + 60)
  useEffect(() => {
    codeBox.current?.querySelector('[data-now="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [currentLine, editing])
  const issues: Issue[] = [...codeIssues, ...(modelChecks?.issues ?? [])]
  const errors = issues.filter(i => i.severity === 'error').length

  if (shapeQuery.isLoading) return <p className="py-10 text-center text-sm text-muted-foreground">Loading the 3D model…</p>
  if (shapeQuery.isError || !shape) {
    return (
      <div className="rounded-md border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
        <p className="font-medium">This program cannot be simulated yet.</p>
        <p className="mt-1">{errorMessage(shapeQuery.error) || 'The item has no 3D model.'} Upload the model (STEP or Parasolid .x_t) in CAM, linked to this item, and come back here.</p>
      </div>
    )
  }

  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm">Kind of program
          <select className="h-8 rounded-md border bg-background px-2 text-sm" value={mode} onChange={e => setMode(e.target.value as Mode)}>
            {MODES.map(([m, label]) => <option key={m} value={m}>{label}</option>)}
          </select>
        </label>
        <span className="text-xs text-muted-foreground">{total} moves · {parsed.tools.length} tool(s) · {shape.unitNote}</span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={runChecks} disabled={checking}>
            <ShieldCheck className="mr-1 h-4 w-4" />{checking ? 'Checking…' : modelChecks ? 'Check again' : 'Check against the model'}
          </Button>
          {canEdit && <Button size="sm" variant={editing ? 'default' : 'outline'} onClick={() => setEditing(v => !v)}>{editing ? 'Done editing' : 'Edit code'}</Button>}
          {canEdit && changed && <Button size="sm" onClick={() => save.mutate()} disabled={save.isPending}><Save className="mr-1 h-4 w-4" />{save.isPending ? 'Saving…' : 'Save code'}</Button>}
        </div>
      </div>

      <div className="grid min-w-0 gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        {/* Code */}
        <div ref={codeBox} className="max-h-[60vh] min-h-[22rem] min-w-0 overflow-auto rounded-md border bg-slate-950 font-mono text-xs text-slate-100">
          {editing ? (
            <Textarea value={draft} onChange={e => setDraft(e.target.value)} spellCheck={false} className="h-[60vh] w-full resize-none rounded-none border-0 bg-slate-950 font-mono text-xs text-slate-100" />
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
            : <div ref={box} className="h-[50vh] w-full touch-none overflow-hidden rounded-md border" />}
          <div className="flex flex-wrap items-center gap-2">
            <Button size="icon" variant="outline" className="h-8 w-8" onClick={() => stepTool(-1)} title="Previous tool"><ChevronsLeft className="h-4 w-4" /></Button>
            <Button size="icon" className="h-8 w-8" onClick={() => { if (at >= total) setAt(0); setPlaying(p => !p) }} title={playing ? 'Pause' : 'Play'}>
              {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            </Button>
            <Button size="icon" variant="outline" className="h-8 w-8" onClick={() => stepTool(1)} title="Next tool"><ChevronsRight className="h-4 w-4" /></Button>
            <select className="h-8 rounded-md border bg-background px-1 text-xs" value={speed} onChange={e => setSpeed(Number(e.target.value))}>
              {SPEEDS.map(s => <option key={s} value={s}>{s}×</option>)}
            </select>
            <input type="range" min={0} max={Math.max(total, 1)} step={0.01} value={Math.min(at, total)} className="min-w-[8rem] flex-1"
              onChange={e => { setPlaying(false); setAt(Number(e.target.value)) }} />
            <label className="flex items-center gap-1 text-xs">Part
              <input type="range" min={0} max={1} step={0.05} value={opacity} onChange={e => setOpacity(Number(e.target.value))} className="w-20" />
            </label>
          </div>
          <p className="text-xs text-muted-foreground">
            Line {currentLine}{toolNow ? ` · T${toolNow.n} ${toolNow.label}` : ''}{current ? (current.rapid ? ' · rapid' : ' · cutting') : ''}
            {' '}· blue / green … = cutting, by tool; amber = rapid; red dot = the tool
          </p>
        </div>
      </div>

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
          This is the tool tip against the finished model. It does not know the machine, fixture, clamps, holders or the stock before this setup, and it
          does not apply cutter or nose compensation. It helps find mistakes early; it does not replace proving the program out on the machine.
        </p>
      </div>
    </div>
  )
}
