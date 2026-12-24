// The modeller's 3D view: the mesh the kernel made, orbit / pan / zoom, standard views, datum planes, and picking —
// while a feature asks for edges or faces, the one under the mouse lights up and a click (not a drag) picks it.
// Loaded only with the modeller.
import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js'
import { Button } from '@/components/ui/button'
import type { CadResult } from '@/lib/cad/useCadKernel'
import { faceAtTriangle, raySegmentParam, segDist, yOf } from '@/lib/cad/cadPick'

const VIEWS: [string, [number, number, number]][] = [['3D', [1, -1, 0.8]], ['Front', [0, -1, 0]], ['Top', [0, -0.001, 1]], ['Side', [1, 0, 0]]]
const CHOSEN = '#2563eb', HOVER = '#f97316'
/** How near (pixels) the mouse must be to an edge to pick it */
const NEAR = 8

/** What the view is picking: edges or faces, the ones already picked (indexes into result.pick), and what a click does */
export interface ViewPick { what: 'EDGE' | 'FACE'; chosen: number[]; onPick: (index: number) => void }

interface Scene {
  view: (d: [number, number, number]) => void
  show: (r: CadResult | null) => void
  paint: () => void
}

export function CadView({ result, pick = null }: { result: CadResult | null; pick?: ViewPick | null }) {
  const host = useRef<HTMLDivElement>(null)
  const scene = useRef<Scene | null>(null)
  // the latest result and pick, read by the mouse handlers without re-creating the scene
  const cur = useRef<{ result: CadResult | null; pick: ViewPick | null }>({ result, pick })
  cur.current = { result, pick }

  useEffect(() => {
    const el = host.current
    if (!el) return
    const renderer = new THREE.WebGLRenderer({ antialias: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    el.appendChild(renderer.domElement)
    const sc = new THREE.Scene()
    sc.background = new THREE.Color('#f4f6f9')
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100000)
    camera.up.set(0, 0, 1)
    sc.add(new THREE.HemisphereLight('#ffffff', '#8a94a6', 1.1))
    const sun = new THREE.DirectionalLight('#ffffff', 1.4)
    sun.position.set(1, -2, 3)
    sc.add(sun)
    const grid = new THREE.GridHelper(200, 20, '#b8c0cc', '#dde2ea')
    grid.rotation.x = Math.PI / 2
    sc.add(grid)
    sc.add(new THREE.AxesHelper(30))
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    let group: THREE.Group | null = null
    let solid: THREE.Mesh | null = null
    let overlay: THREE.Group | null = null
    let centre = new THREE.Vector3(), radius = 60, fitted = false
    let hover = -1

    const dispose = (g: THREE.Object3D | null) => {
      g?.traverse(o => {
        if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) { o.geometry.dispose(); (o.material as THREE.Material).dispose() }
      })
      if (g) sc.remove(g)
    }

    const resize = () => {
      const w = el.clientWidth, h = Math.max(200, el.clientHeight)
      renderer.setSize(w, h)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
    }
    const ro = new ResizeObserver(resize)
    ro.observe(el)
    resize()

    const view = (d: [number, number, number]) => {
      const dir = new THREE.Vector3(...d).normalize()
      camera.position.copy(centre).addScaledVector(dir, radius * 2.6)
      controls.target.copy(centre)
      controls.update()
    }

    const show = (r: CadResult | null) => {
      dispose(group); group = null; solid = null; hover = -1
      if (!r) { paint(); return }
      group = new THREE.Group()
      if (r.mesh) {
        const g = new THREE.BufferGeometry()
        g.setAttribute('position', new THREE.BufferAttribute(r.mesh.vertices, 3))
        g.setAttribute('normal', new THREE.BufferAttribute(r.mesh.normals, 3))
        g.setIndex(new THREE.BufferAttribute(r.mesh.triangles, 1))
        solid = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: '#9fb0c6', metalness: 0.2, roughness: 0.55, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }))
        group.add(solid)
        // the kernel's own edges when it gave them (exact), else the mesh's sharp creases
        let lines: THREE.BufferGeometry
        if (r.pick) { lines = new THREE.BufferGeometry(); lines.setAttribute('position', new THREE.BufferAttribute(r.pick.lines, 3)) }
        else lines = new THREE.EdgesGeometry(g, 30)
        group.add(new THREE.LineSegments(lines, new THREE.LineBasicMaterial({ color: '#1f2937' })))
        g.computeBoundingSphere()
        const s = g.boundingSphere!
        centre = s.center.clone()
        radius = Math.max(s.radius, 5)
      }
      // datum planes: a see-through square on each
      const size = r.mesh ? radius * 1.4 : 60
      for (const d of r.datums) {
        const m = new THREE.Matrix4().makeBasis(new THREE.Vector3(...d.frame.x), new THREE.Vector3(...yOf(d.frame)), new THREE.Vector3(...d.frame.n)).setPosition(...d.frame.o)
        const pg = new THREE.PlaneGeometry(size, size)
        const sq = new THREE.Mesh(pg, new THREE.MeshBasicMaterial({ color: '#f59e0b', transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false }))
        const rim = new THREE.LineSegments(new THREE.EdgesGeometry(pg), new THREE.LineBasicMaterial({ color: '#d97706' }))
        sq.applyMatrix4(m); rim.applyMatrix4(m)
        group.add(sq, rim)
      }
      sc.add(group)
      // the camera is placed once; later rebuilds keep the user's view
      if (r.mesh && !fitted) { view(VIEWS[0][1]); fitted = true }
      paint()
    }

    /** The highlights: picked edges / faces in blue, the one under the mouse in orange */
    const paint = () => {
      dispose(overlay); overlay = null
      const { result: r, pick: p } = cur.current
      if (!p || !r?.pick || !solid) return
      overlay = new THREE.Group()
      const info = r.pick
      const marks = [...p.chosen.map(i => [i, CHOSEN] as const), ...(hover >= 0 ? [[hover, HOVER] as const] : [])]
      for (const [i, colour] of marks) {
        if (p.what === 'EDGE') {
          const e = info.edges[i]; if (!e) continue
          // a thick line (plain WebGL lines are always 1 px), drawn over the solid
          const g = new LineSegmentsGeometry().setPositions(info.lines.slice(e.start * 3, (e.start + e.count) * 3))
          const mat = new LineMaterial({ color: colour, linewidth: 4, depthTest: false })
          mat.resolution.set(el.clientWidth, el.clientHeight)
          const line = new LineSegments2(g, mat)
          line.renderOrder = 10
          overlay.add(line)
        } else {
          const f = info.faces[i]; if (!f || !r.mesh) continue
          // the face's own triangles, copied: a shared buffer would be dropped with the highlight
          const v = r.mesh.vertices, t = r.mesh.triangles, pos = new Float32Array(f.count * 3)
          for (let k = 0; k < f.count; k++) pos.set(v.subarray(t[f.start + k] * 3, t[f.start + k] * 3 + 3), k * 3)
          const g = new THREE.BufferGeometry()
          g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
          overlay.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false })))
        }
      }
      sc.add(overlay)
    }

    // ---- picking ----
    const ray = new THREE.Raycaster()
    const a = new THREE.Vector3(), b = new THREE.Vector3(), pa = new THREE.Vector3(), pb = new THREE.Vector3()
    /** The edge / face under the mouse (pixels inside the view), or -1 */
    const hit = (mx: number, my: number): number => {
      const { result: r, pick: p } = cur.current
      if (!p || !r?.pick || !solid) return -1
      const w = el.clientWidth, h = el.clientHeight
      ray.setFromCamera(new THREE.Vector2(mx / w * 2 - 1, 1 - my / h * 2), camera)
      const front = ray.intersectObject(solid)[0]
      if (p.what === 'FACE') return front?.faceIndex != null ? faceAtTriangle(r.pick.faces, front.faceIndex) : -1
      // an edge hidden behind a face is not pickable: it must be no further than the face under the mouse
      const limit = front ? front.distance + radius * 0.02 : Infinity
      const L = r.pick.lines
      const screen = (v: THREE.Vector3, out: THREE.Vector3) => { out.copy(v).project(camera); return [(out.x + 1) / 2 * w, (1 - out.y) / 2 * h] as [number, number] }
      let best = -1, bestD = NEAR
      r.pick.edges.forEach((e, i) => {
        for (let k = e.start; k + 1 < e.start + e.count; k += 2) {
          a.fromArray(L, k * 3); b.fromArray(L, (k + 1) * 3)
          const sa = screen(a, pa), sb = screen(b, pb)
          if (pa.z > 1 || pb.z > 1) continue
          const { d } = segDist([mx, my], sa, sb)
          if (d >= bestD) continue
          // the edge's point nearest the mouse ray, found in 3D
          const s = raySegmentParam(ray.ray.origin.toArray(), ray.ray.direction.toArray(), a.toArray(), b.toArray())
          if (camera.position.distanceTo(a.clone().lerp(b, s)) > limit) continue
          best = i; bestD = d
        }
      })
      return best
    }

    let mouse: [number, number] | null = null
    let down: { x: number; y: number } | null = null
    const local = (e: PointerEvent): [number, number] => { const rc = el.getBoundingClientRect(); return [e.clientX - rc.left, e.clientY - rc.top] }
    const onMove = (e: PointerEvent) => { mouse = local(e) }
    const onLeave = () => { mouse = null; if (hover >= 0) { hover = -1; paint() } }
    const onDown = (e: PointerEvent) => { const [x, y] = local(e); down = { x, y } }
    const onUp = (e: PointerEvent) => {
      const [x, y] = local(e)
      const click = down && Math.hypot(x - down.x, y - down.y) < 5
      down = null
      const p = cur.current.pick
      if (!click || !p || e.button !== 0) return
      const i = hit(x, y)
      if (i >= 0) p.onPick(i)
    }
    const canvas = renderer.domElement
    canvas.addEventListener('pointermove', onMove)
    canvas.addEventListener('pointerleave', onLeave)
    canvas.addEventListener('pointerdown', onDown)
    canvas.addEventListener('pointerup', onUp)

    scene.current = { view, show, paint }

    let raf = 0
    const loop = () => {
      raf = requestAnimationFrame(loop)
      controls.update()
      // the hover test runs at most once a frame, and only while picking
      if (mouse && cur.current.pick && !down) {
        const h = hit(mouse[0], mouse[1])
        if (h !== hover) { hover = h; canvas.style.cursor = h >= 0 ? 'pointer' : ''; paint() }
      } else if (!cur.current.pick && canvas.style.cursor) canvas.style.cursor = ''
      renderer.render(sc, camera)
    }
    loop()
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      canvas.removeEventListener('pointermove', onMove)
      canvas.removeEventListener('pointerleave', onLeave)
      canvas.removeEventListener('pointerdown', onDown)
      canvas.removeEventListener('pointerup', onUp)
      controls.dispose()
      dispose(overlay)
      dispose(group)
      renderer.dispose()
      canvas.remove()
      scene.current = null
    }
  }, [])

  useEffect(() => { scene.current?.show(result) }, [result])
  useEffect(() => { scene.current?.paint() }, [pick])

  return (
    <div className="relative h-full min-h-[320px] overflow-hidden rounded-md border">
      <div ref={host} className="absolute inset-0" />
      <div className="absolute left-2 top-2 flex gap-1">
        {VIEWS.map(([label, d]) => <Button key={label} size="sm" variant="secondary" onClick={() => scene.current?.view(d)}>{label}</Button>)}
      </div>
      {result && !result.mesh && <p className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-muted-foreground">No solid yet. Add a block, an extrude or a revolve.</p>}
    </div>
  )
}
