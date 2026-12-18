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

interface Pick { face: number; at: Point3 }
const COLOURS = ['#2563eb', '#ea580c']
const PLAIN = '#aab4c2'
const VIEWS: [string, Point3][] = [['3D', [1, 0.8, 1]], ['Front', [0, 0, 1]], ['Top', [0, 1, 0.001]], ['Side', [1, 0, 0]]]

/** Picking for programming by hand: a click hands the face to the caller instead of measuring it */
/** `at` is the clicked point in the model's own coordinates */
export interface FaceSelect { faces: number[]; onFace: (face: number, at: Point3) => void }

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
}

function Viewer({ shape, select }: { shape: CamShape; select?: FaceSelect }) {
  // The scene's click handler is made once; it reads the caller's newest handler from here
  const picking = useRef(select)
  picking.current = select
  const box = useRef<HTMLDivElement>(null)
  const scene = useRef<Scene | null>(null)
  const [picks, setPicks] = useState<Pick[]>([])
  const [cut, setCut] = useState(false)
  const [failed, setFailed] = useState(false)
  const meshes = useMemo(() => meshShape(shape.faces), [shape])
  const checks = useMemo(() => checkDrawing(shape.faces, shape.dimensions), [shape])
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
    const edgeMaterial = new THREE.LineBasicMaterial({ color: 0x334155 })
    const edgePoints = shape.faces.flatMap(f => f.loops.flatMap(loop => loop.flatMap((p, i) => [...p, ...loop[(i + 1) % loop.length]])))
    const edgeGeometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(edgePoints, 3))
    part.add(new THREE.LineSegments(edgeGeometry, edgeMaterial))

    const bounds = new THREE.Box3().setFromBufferAttribute(edgeGeometry.getAttribute('position') as THREE.BufferAttribute)
    const centre = bounds.getCenter(new THREE.Vector3())
    const reach = Math.max(bounds.getSize(new THREE.Vector3()).length(), 1)
    part.position.copy(centre).negate()
    world.add(part)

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
    const onUp = (e: PointerEvent) => {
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
    const loop = () => {
      frame = requestAnimationFrame(loop)
      controls.update()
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
    }

    return () => {
      scene.current = null
      cancelAnimationFrame(frame)
      ro.disconnect()
      controls.dispose()
      for (const f of faces) { f.geometry.dispose(); f.material.dispose() }
      edgeGeometry.dispose()
      edgeMaterial.dispose()
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [shape, meshes])

  useEffect(() => {
    for (const mesh of scene.current?.faces ?? []) {
      const at = picks.findIndex(p => p.face === mesh.userData.face)
      mesh.material.color.set(select?.faces.includes(mesh.userData.face as number) ? COLOURS[1] : at < 0 ? PLAIN : COLOURS[at])
    }
  }, [picks, meshes, select?.faces])
  useEffect(() => { scene.current?.cut(cut) }, [cut, meshes])

  if (failed) return <p className="py-10 text-center text-sm text-muted-foreground">This browser cannot show 3D.</p>
  const between = picks.length === 2 ? measure(shape.faces[picks[0].face], shape.faces[picks[1].face], [picks[0].at, picks[1].at]) : null

  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {VIEWS.map(([label, from]) => <Button key={label} size="sm" variant="outline" onClick={() => scene.current?.look(from)}>{label}</Button>)}
        <label className="ml-1 flex items-center gap-2 text-sm"><input type="checkbox" checked={cut} onChange={e => setCut(e.target.checked)} /> Cut open</label>
      </div>
      <div ref={box} className="h-[55vh] w-full touch-none overflow-hidden rounded-md border" />
      <p className="text-xs text-muted-foreground">{select ? 'Click a hole or pocket to choose it, click again to drop it.' : 'Click a face for its size. Click a second face to measure between them.'} Drag to turn, scroll to zoom, right-drag to move.</p>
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
