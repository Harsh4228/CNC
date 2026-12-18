/**
 * The exact model in 3D: click a face for its size, a second one to measure between them, cut it open, and check it
 * against the drawing's balloons. Loaded only when opened (three.js is a separate download).
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { camApi, type CamShape, type Point3 } from '@/lib/api'
import { balloonMatches, checkDrawing, describeFace, measure, meshShape } from '@/lib/camMesh'
import { apiMessage } from '@/lib/errors'
import { buildEditsGroup } from './modelEditScene'
import { SNAP_LABEL, between as pointGap, buildEdges, describeEdge, inFrame, snapAt, type Edge, type Snap } from '@/lib/camSnap'

interface Pick { face: number; at: Point3 }
const COLOURS = ['#2563eb', '#ea580c']
const PLAIN = '#aab4c2'
/** Bodies of an assembly marked as fixtures */
const FIXTURE_BODY = '#d97706'
const VIEWS: [string, Point3][] = [['3D', [1, 0.8, 1]], ['Front', [0, 0, 1]], ['Top', [0, 1, 0.001]], ['Side', [1, 0, 0]]]

/** Picking for programming by hand: a click hands the face to the caller instead of measuring it */
/** `at` is the clicked point in the model's own coordinates */
export interface FaceSelect { faces: number[]; /** Replaces the line of help under the view */ hint?: string; onFace: (face: number, at: Point3) => void; /** 'Use this point' on a picked corner, centre, midpoint or edge point (model coordinates) */ onPoint?: (at: Point3) => void }

export default function ModelViewer({ revId, select }: { revId: string; select?: FaceSelect }) {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['cam-shape', revId], queryFn: () => camApi.shape(revId) })
  if (isLoading) return <LoadingSpinner />
  if (error || !data) {
    return (
      <Alert variant="destructive">
        <AlertDescription className="flex items-center justify-between gap-2">{apiMessage(error)}<Button size="sm" variant="outline" onClick={() => { void refetch() }}>Retry</Button></AlertDescription>
      </Alert>
    )
  }
  if (!data.faces.length) return <p className="py-10 text-center text-sm text-muted-foreground">No faces could be read from this model.</p>
  return <Viewer shape={data} select={select} />
}

interface Scene {
  faces: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[]
  look: (from: Point3) => void
  cut: (on: boolean) => void
  /** Show a snap preview (null = none) and the chosen points */
  mark: (hover: Snap | null, chosen: Point3[]) => void
}

function Viewer({ shape, select }: { shape: CamShape; select?: FaceSelect }) {
  // The scene's click handler is made once; it reads the caller's newest handler from here
  const picking = useRef(select)
  picking.current = select
  const box = useRef<HTMLDivElement>(null)
  const scene = useRef<Scene | null>(null)
  const [picks, setPicks] = useState<Pick[]>([])
  const [cut, setCut] = useState(false)
  // 'Points and edges' mode: the mouse snaps to corners, circle centres, edge midpoints and edges
  const [pointMode, setPointMode] = useState(false)
  const pointModeRef = useRef(false)
  pointModeRef.current = pointMode
  const [hover, setHover] = useState<Snap | null>(null)
  const [points, setPoints] = useState<Snap[]>([])
  const edges = useMemo(() => buildEdges(shape.faces.map(f => f.loops)), [shape])
  const hoverRef = useRef<Snap | null>(null)
  const edgesRef = useRef<Edge[]>(edges)
  edgesRef.current = edges
  const [failed, setFailed] = useState(false)
  const meshes = useMemo(() => meshShape(shape.faces), [shape])
  const checks = useMemo(() => checkDrawing(shape.faces, shape.dimensions), [shape])
  const fixtureMeshes = useMemo(() => meshShape(shape.fixtureFaces ?? []), [shape])
  const empty = meshes.filter(m => !m.positions.length).length

  useEffect(() => {
    const el = box.current
    if (!el) return
    let renderer: THREE.WebGLRenderer
    try { renderer = new THREE.WebGLRenderer({ antialias: true }) } catch { setFailed(true); return }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.setClearColor(0xf4f6f9)
    renderer.localClippingEnabled = true
    renderer.domElement.className = 'block h-full w-full'
    el.appendChild(renderer.domElement)

    const world = new THREE.Scene()
    world.add(new THREE.HemisphereLight(0xffffff, 0x8a93a3, 1.5))
    const sun = new THREE.DirectionalLight(0xffffff, 1.4)
    world.add(sun)

    const part = new THREE.Group()
    const faces = meshes.map(m => {
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(m.positions, 3))
      geometry.setAttribute('normal', new THREE.Float32BufferAttribute(m.normals, 3))
      const material = new THREE.MeshStandardMaterial({ color: PLAIN, metalness: 0.25, roughness: 0.55, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })
      const mesh = new THREE.Mesh(geometry, material)
      mesh.userData.face = m.face
      part.add(mesh)
      return mesh
    })
    // Fixture bodies of an assembly: amber, see-through, not pickable
    const fixtureMaterial = new THREE.MeshStandardMaterial({ color: FIXTURE_BODY, transparent: true, opacity: 0.55, metalness: 0.2, roughness: 0.6, side: THREE.DoubleSide })
    const fixtureGeometries = fixtureMeshes.filter(m => m.positions.length).map(m => {
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(m.positions, 3))
      geometry.setAttribute('normal', new THREE.Float32BufferAttribute(m.normals, 3))
      part.add(new THREE.Mesh(geometry, fixtureMaterial))
      return geometry
    })
    const edgeMaterial = new THREE.LineBasicMaterial({ color: 0x334155 })
    const edgePoints = shape.faces.flatMap(f => f.loops.flatMap(loop => loop.flatMap((p, i) => [...p, ...loop[(i + 1) % loop.length]])))
    const edgeGeometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(edgePoints, 3))
    part.add(new THREE.LineSegments(edgeGeometry, edgeMaterial))

    const bounds = new THREE.Box3().setFromBufferAttribute(edgeGeometry.getAttribute('position') as THREE.BufferAttribute)
    const centre = bounds.getCenter(new THREE.Vector3())
    const reach = Math.max(bounds.getSize(new THREE.Vector3()).length(), 1)
    part.position.copy(centre).negate()
    world.add(part)
    // The model editor's overlay (stock, fixtures, added features) sits on the model in the machining frame
    const editsScene = shape.edits ? buildEditsGroup(shape.edits, shape.frame) : null
    if (editsScene) part.add(editsScene.group)

    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, reach * 20)
    const controls = new OrbitControls(camera, renderer.domElement)
    const look = (from: Point3) => {
      camera.position.set(...from).normalize().multiplyScalar(reach * 4)
      camera.zoom = 1
      controls.target.set(0, 0, 0)
      camera.lookAt(0, 0, 0)
      camera.updateProjectionMatrix()
      controls.update()
    }

    // Cut through the middle, along the axis most round faces share, so the bores show
    const axis = shape.faces.find(f => f.kind === 'CYL')?.d ?? [0, 0, 1]
    const across = Math.abs(axis[0]) < 0.9 ? new THREE.Vector3(-1, 0, 0) : new THREE.Vector3(0, 0, -1)
    const plane = new THREE.Plane(across, 0)
    const materials = [...faces.map(f => f.material), edgeMaterial]

    const size = () => {
      const w = el.clientWidth, h = Math.max(el.clientHeight, 1)
      renderer.setSize(w, h, false)
      const half = reach * 0.55, wide = w / h
      Object.assign(camera, { left: -half * Math.max(wide, 1), right: half * Math.max(wide, 1), top: half / Math.min(wide, 1), bottom: -half / Math.min(wide, 1) })
      camera.updateProjectionMatrix()
    }
    look(VIEWS[0][1])
    size()
    const ro = new ResizeObserver(size)
    ro.observe(el)

    // A click picks a face; a drag turns the part
    const ray = new THREE.Raycaster()
    let down: [number, number] | null = null
    const onDown = (e: PointerEvent) => { down = [e.clientX, e.clientY] }
    // Points and edges: the nearest corner, circle centre, edge midpoint or edge point, by distance on the screen
    const overlay = new THREE.Group()
    part.add(overlay)
    const markerGeo = new THREE.SphereGeometry(1, 12, 8)
    const hoverMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b, depthTest: false })
    const chosenMat = new THREE.MeshBasicMaterial({ color: 0x16a34a, depthTest: false })
    const hoverDot = new THREE.Mesh(markerGeo, hoverMat); hoverDot.renderOrder = 20; hoverDot.visible = false
    const lineMat = new THREE.LineBasicMaterial({ color: 0xf59e0b, depthTest: false })
    const hoverLine = new THREE.Line(new THREE.BufferGeometry(), lineMat); hoverLine.renderOrder = 19; hoverLine.visible = false
    const chosenDots: THREE.Mesh[] = []
    overlay.add(hoverDot, hoverLine)
    const toPixels = (p: Point3, w: number, h: number): [number, number] | null => {
      const v = new THREE.Vector3(...p).applyMatrix4(part.matrixWorld).project(camera)
      return v.z > 1 || v.z < -1 ? null : [(v.x + 1) / 2 * w, (1 - v.y) / 2 * h]
    }
    let moveFrame = 0
    const onMove = (e: PointerEvent) => {
      if (!pointModeRef.current || e.buttons) return
      cancelAnimationFrame(moveFrame)
      moveFrame = requestAnimationFrame(() => {
        const r = renderer.domElement.getBoundingClientRect()
        camera.updateMatrixWorld(); part.updateMatrixWorld(true)
        let snap = snapAt(edgesRef.current, [e.clientX - r.left, e.clientY - r.top], p => toPixels(p, r.width, r.height), 14)
        if (snap) {
          // Hidden behind a face of the part: not offered
          const at = new THREE.Vector3(...snap.point).applyMatrix4(part.matrixWorld)
          const ndc = at.clone().project(camera)
          ray.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), camera)
          const hit = ray.intersectObjects(faces)[0]
          if (hit && hit.distance < ray.ray.origin.distanceTo(at) - reach * 0.002 && !faces[0].material.clippingPlanes?.length) snap = null
        }
        hoverRef.current = snap
        setHover(old => (old && snap && old.kind === snap.kind && old.edge === snap.edge && old.point.every((n, i) => Math.abs(n - snap!.point[i]) < 1e-9)) || (!old && !snap) ? old : snap)
      })
    }
    renderer.domElement.addEventListener('pointermove', onMove)
    const onUp = (e: PointerEvent) => {
      if (pointModeRef.current) {
        if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5 || e.button !== 0) return
        const h = hoverRef.current
        if (h) setPoints(old => (old.length === 2 ? [h] : [...old, h])); else setPoints([])
        return
      }
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5 || e.button !== 0) return
      const r = renderer.domElement.getBoundingClientRect()
      ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1), camera)
      const hit = ray.intersectObjects(faces).find(h => !faces[0].material.clippingPlanes?.length || plane.distanceToPoint(h.point) >= 0)
      if (!hit) { setPicks([]); return }
      const at = part.worldToLocal(hit.point.clone()).toArray() as Point3
      if (picking.current) { picking.current.onFace(hit.object.userData.face as number, at); return }
      const pick = { face: hit.object.userData.face as number, at }
      setPicks(old => old.length === 1 && old[0].face !== pick.face ? [old[0], pick] : [pick])
    }
    renderer.domElement.addEventListener('pointerdown', onDown)
    renderer.domElement.addEventListener('pointerup', onUp)

    let frame = 0
    const dotSize = () => ((camera.top - camera.bottom) / camera.zoom / Math.max(renderer.domElement.clientHeight, 1)) * 5
    const loop = () => {
      frame = requestAnimationFrame(loop)
      controls.update()
      const k = dotSize()
      hoverDot.scale.setScalar(k)
      for (const d of chosenDots) d.scale.setScalar(k * 1.2)
      sun.position.copy(camera.position)
      renderer.render(world, camera)
    }
    loop()
    scene.current = {
      faces, look,
      cut: on => {
        for (const m of materials) { m.clippingPlanes = on ? [plane] : []; m.needsUpdate = true }
        // Turn to the side that was cut away
        if (on) look([-across.x + 0.25 * across.z, 0.45, -across.z - 0.25 * across.x])
      },
      mark: (h, chosen) => {
        hoverDot.visible = !!h
        hoverLine.visible = false
        if (h) {
          hoverDot.position.set(...h.point)
          const e = edgesRef.current[h.edge]
          if (e) {
            hoverLine.geometry.dispose()
            hoverLine.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute((e.closed ? [...e.pts, e.pts[0]] : e.pts).flat(), 3))
            hoverLine.visible = true
          }
        }
        while (chosenDots.length > chosen.length) { const d = chosenDots.pop()!; overlay.remove(d) }
        while (chosenDots.length < chosen.length) { const d = new THREE.Mesh(markerGeo, chosenMat); d.renderOrder = 21; chosenDots.push(d); overlay.add(d) }
        chosen.forEach((p, i) => chosenDots[i].position.set(...p))
      },
    }

    return () => {
      scene.current = null
      cancelAnimationFrame(frame)
      cancelAnimationFrame(moveFrame)
      renderer.domElement.removeEventListener('pointermove', onMove)
      editsScene?.dispose()
      markerGeo.dispose(); hoverMat.dispose(); chosenMat.dispose(); lineMat.dispose(); hoverLine.geometry.dispose()
      ro.disconnect()
      controls.dispose()
      for (const f of faces) { f.geometry.dispose(); f.material.dispose() }
      for (const g of fixtureGeometries) g.dispose()
      fixtureMaterial.dispose()
      edgeGeometry.dispose()
      edgeMaterial.dispose()
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [shape, meshes, fixtureMeshes])

  useEffect(() => {
    for (const mesh of scene.current?.faces ?? []) {
      const at = picks.findIndex(p => p.face === mesh.userData.face)
      mesh.material.color.set(select?.faces.includes(mesh.userData.face as number) ? COLOURS[1] : at < 0 ? PLAIN : COLOURS[at])
    }
  }, [picks, meshes, select?.faces])
  useEffect(() => { scene.current?.cut(cut) }, [cut, meshes])
  useEffect(() => { scene.current?.mark(pointMode ? hover : null, pointMode ? points.map(p => p.point) : []) }, [hover, points, pointMode, meshes])
  useEffect(() => { if (!pointMode) { setHover(null); setPoints([]) } }, [pointMode])

  const frameText = (p: Point3) => { const f = inFrame(p, shape.frame); return `X ${f[0]}  Y ${f[1]}  Z ${f[2]} (machining frame, mm)` }
  if (failed) return <p className="py-10 text-center text-sm text-muted-foreground">This browser cannot show 3D.</p>
  const between = picks.length === 2 ? measure(shape.faces[picks[0].face], shape.faces[picks[1].face], [picks[0].at, picks[1].at]) : null

  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {VIEWS.map(([label, from]) => <Button key={label} size="sm" variant="outline" onClick={() => scene.current?.look(from)}>{label}</Button>)}
        <label className="ml-1 flex items-center gap-2 text-sm"><input type="checkbox" checked={cut} onChange={e => setCut(e.target.checked)} /> Cut open</label>
        <Button size="sm" variant={pointMode ? 'default' : 'outline'} onClick={() => setPointMode(v => !v)}>{pointMode ? 'Picking points and edges' : 'Pick points and edges'}</Button>
      </div>
      <div ref={box} className="h-[55vh] w-full touch-none overflow-hidden rounded-md border" />
      {pointMode && (
        <div className="space-y-2 rounded-md border p-3 text-sm">
          <p className="text-xs text-muted-foreground">Move over the model: the mouse snaps to a corner, a circle centre, an edge midpoint or a point on an edge (shown in orange). Click to take it; two clicks measure between them.</p>
          <p>{hover ? <><b>{SNAP_LABEL[hover.kind]}</b> · {frameText(hover.point)}</> : 'Nothing close to the mouse.'}</p>
          {points.map((p, i) => (
            <div key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-semibold text-emerald-700">Point {i + 1}: {SNAP_LABEL[p.kind]}</span>
              <span>{frameText(p.point)}</span>
              {p.kind !== 'VERTEX' && edges[p.edge] && <span className="text-muted-foreground">{describeEdge(edges[p.edge])}</span>}
              {select?.onPoint && <Button size="sm" variant="outline" onClick={() => select.onPoint?.(p.point)}>Use this point</Button>}
            </div>
          ))}
          {points.length === 2 && (() => { const g = pointGap(points[0].point, points[1].point, shape.frame); return <p>Between the points: <b className="text-lg">{g.distance} mm</b> (X {g.dx}, Y {g.dy}, Z {g.dz})</p> })()}
        </div>
      )}
      <p className="text-xs text-muted-foreground">{select?.hint ?? (select ? 'Click a hole or pocket to choose it, click again to drop it.' : 'Click a face for its size. Click a second face to measure between them.')} Drag to turn, scroll to zoom, right-drag to move.</p>
      {(shape.freeform > 0 || empty > 0) && (
        <Alert><AlertDescription>{shape.freeform + empty} face(s) of this model are free-form or could not be drawn, so they show as gaps.</AlertDescription></Alert>
      )}

      {between && (
        <p className="rounded-md border bg-muted/40 p-3 text-sm">{between.label}: <b className="text-lg">{between.value} {between.unit}</b></p>
      )}
      {picks.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {picks.map((p, i) => {
            const info = describeFace(shape.faces[p.face])
            const matches = balloonMatches(info.sizes, shape.dimensions)
            return (
              <div key={p.face} className="rounded-md border p-3 text-sm">
                <p className="mb-1 font-semibold" style={{ color: COLOURS[i] }}>{info.title}</p>
                <dl className="grid grid-cols-[auto_1fr] gap-x-3">
                  {info.rows.map(([k, v]) => <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="font-medium">{v}</dd></div>)}
                </dl>
                {matches.map((m, j) => (
                  <p key={j} className={m.inside ? 'mt-1 text-emerald-700' : 'mt-1 text-amber-700'}>
                    Balloon {m.balloonNo ?? '–'} {m.name}: {m.nominal}{m.upper !== null && m.lower !== null && ` (${m.lower} – ${m.upper})`} · model {m.model} {m.inside ? 'is inside' : 'is outside'}
                  </p>
                ))}
              </div>
            )
          })}
        </div>
      )}

      {!select && shape.drawing && (
        <div className="rounded-md border p-3 text-sm">
          <p className="mb-2 font-semibold">Model against drawing {shape.drawing}</p>
          {checks.length === 0 ? <p className="text-muted-foreground">The drawing has no diameter or radius dimensions yet.</p> : (
            <ul className="divide-y">
              {checks.map((c, i) => (
                <li key={i}>
                  <button type="button" disabled={c.face === null} className="flex w-full flex-wrap justify-between gap-2 py-1 text-left enabled:hover:bg-muted/50"
                    onClick={() => { if (c.face !== null) setPicks([{ face: c.face, at: shape.faces[c.face].o }]) }}>
                    <span>{c.balloonNo && <b className="mr-2">Balloon {c.balloonNo}</b>}{c.type === 'RADIUS' ? 'R' : 'Ø'}{c.nominal} {c.name}</span>
                    <span className={c.inside ? 'text-emerald-700' : 'text-amber-700'}>
                      {c.model === null ? 'not found in the model' : c.inside ? 'model matches' : `model is ${c.model}`}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
