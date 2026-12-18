/**
 * 3D picture of the machine simulation: the table, the part with its stock and fixtures turn and tilt (or the head tilts), the
 * tool, holder and spindle head move. Boxes and cylinders of the sizes the user typed; the machine's real shape is not drawn.
 * The frame shown is `index` of the simulated frames. Not proven on a machine.
 */
import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { poseAt, type CamKinematics, type M3, type V } from '@/lib/kinematics'
import { tableBox, type Box, type SimFrame, type SimSetup } from '@/lib/machineSim'

const basis = (m: M3, t: V) => new THREE.Matrix4().set(m[0][0], m[0][1], m[0][2], t[0], m[1][0], m[1][1], m[1][2], t[1], m[2][0], m[2][1], m[2][2], t[2], 0, 0, 0, 1)
const boxMesh = (b: Box, color: number, opacity: number) => {
  const size = new THREE.Vector3(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2])
  const g = new THREE.BoxGeometry(size.x, size.y, size.z)
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color, transparent: opacity < 1, opacity, roughness: 0.8 }))
  m.position.set((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2)
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(g), new THREE.LineBasicMaterial({ color: 0x334155 }))
  m.add(edges)
  return m
}

export function MachineSimView({ kin, setup, frames, index }: { kin: CamKinematics; setup: SimSetup; frames: SimFrame[]; index: number }) {
  const host = useRef<HTMLDivElement>(null)
  const update = useRef<(i: number) => void>(() => {})
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const el = host.current
    if (!el) return
    let renderer: THREE.WebGLRenderer
    try { renderer = new THREE.WebGLRenderer({ antialias: true }) } catch { setFailed(true); return }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    el.appendChild(renderer.domElement)
    const scene = new THREE.Scene()
    scene.background = new THREE.Color(0xf1f5f9)
    scene.add(new THREE.AmbientLight(0xffffff, 0.8))
    const sun = new THREE.DirectionalLight(0xffffff, 0.9); sun.position.set(300, -400, 600); scene.add(sun)

    const [x0, x1] = kin.limits.x, [y0, y1] = kin.limits.y, [z0, z1] = kin.limits.z
    const centre = new THREE.Vector3((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)
    const span = Math.max(x1 - x0, y1 - y0, z1 - z0)
    // the box of linear travel (head machines: of the head's tilt pivot)
    const travel = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0)), new THREE.LineBasicMaterial({ color: 0x94a3b8 }))
    travel.position.copy(centre); scene.add(travel)

    const camera = new THREE.PerspectiveCamera(40, 1, 1, span * 20)
    camera.up.set(0, 0, 1)
    camera.position.set(centre.x + span * 0.9, centre.y - span * 1.1, centre.z + span * 0.8)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.target.copy(centre)

    // everything fixed to the part: stock, fixtures, table, the path
    const part = new THREE.Group(); part.matrixAutoUpdate = false; scene.add(part)
    if (setup.stock) part.add(boxMesh(setup.stock, 0x60a5fa, 0.35))
    for (const f of setup.fixtures) part.add(boxMesh(f, 0x64748b, 0.9))
    const tb = tableBox(kin); if (tb) part.add(boxMesh(tb, 0x475569, 0.9))
    const pathPts = frames.map(f => new THREE.Vector3(...f.tip))
    if (pathPts.length > 1) part.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pathPts), new THREE.LineBasicMaterial({ color: 0xea580c })))
    const bad = frames.filter(f => f.bad).map(f => new THREE.Vector3(...f.tip))
    if (bad.length) part.add(new THREE.Points(new THREE.BufferGeometry().setFromPoints(bad), new THREE.PointsMaterial({ color: 0xdc2626, size: Math.max(2, span / 150) })))

    // everything fixed to the head: tool, holder, spindle head
    const toolMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b }), holderMat = new THREE.MeshStandardMaterial({ color: 0x334155 }), headMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.55 })
    const cyl = (d: number, len: number, mat: THREE.Material) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(d / 2, d / 2, len, 24), mat); return m }
    const tool = cyl(setup.toolDia, setup.toolLength, toolMat), holder = cyl(setup.holderDia, setup.holderLength, holderMat)
    const hb = kin.head
    const head = hb ? new THREE.Mesh(new THREE.BoxGeometry(hb.sizeX, hb.sizeY, hb.height), headMat) : null
    for (const o of [tool, holder, head]) if (o) { o.matrixAutoUpdate = false; scene.add(o) }

    const place = (o: THREE.Object3D, tip: V, headR: M3, from: number, len: number, cylinder: boolean) => {
      // headR columns are the head's axes in the machine frame; the tool axis is the third column
      const d: V = [headR[0][2], headR[1][2], headR[2][2]]
      const c: V = [tip[0] + d[0] * (from + len / 2), tip[1] + d[1] * (from + len / 2), tip[2] + d[2] * (from + len / 2)]
      if (cylinder) {
        // CylinderGeometry stands along Y: rotate Y onto the tool axis
        const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...d))
        o.matrix.compose(new THREE.Vector3(...c), q, new THREE.Vector3(1, 1, 1))
      } else {
        o.matrix.copy(basis(headR, c))
      }
    }
    update.current = (i: number) => {
      const f = frames[Math.max(0, Math.min(frames.length - 1, i))]
      if (!f) return
      const p = poseAt(kin, f.tip, f.tilt, f.turn)
      part.matrix.copy(basis(p.R, p.t)); part.matrixWorldNeedsUpdate = true
      place(tool, p.tipM, p.headR, 0, setup.toolLength, true)
      place(holder, p.tipM, p.headR, setup.toolLength, setup.holderLength, true)
      if (head && hb) place(head, p.tipM, p.headR, setup.toolLength + setup.holderLength, hb.height, false)
      toolMat.color.set(f.bad ? 0xdc2626 : 0xf59e0b)
      for (const o of [tool, holder, head]) if (o) o.matrixWorldNeedsUpdate = true
    }
    update.current(0)

    const size = () => { const w = el.clientWidth || 600, h = el.clientHeight || 360; renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix() }
    size()
    const ro = new ResizeObserver(size); ro.observe(el)
    let raf = 0
    const loop = () => { raf = requestAnimationFrame(loop); controls.update(); renderer.render(scene, camera) }
    loop()
    return () => {
      cancelAnimationFrame(raf); ro.disconnect(); controls.dispose()
      scene.traverse((n) => { const m = n as THREE.Mesh; m.geometry?.dispose(); const mat = m.material as THREE.Material | THREE.Material[] | undefined; if (Array.isArray(mat)) mat.forEach(x => x.dispose()); else mat?.dispose() })
      renderer.dispose(); renderer.domElement.remove()
      update.current = () => {}
    }
  }, [kin, setup, frames])

  useEffect(() => { update.current(index) }, [index, kin, setup, frames])

  if (failed) return <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">The 3D picture needs WebGL, which this browser does not give. The list of findings below is still valid.</p>
  return (
    <div className="space-y-1">
      <div ref={host} className="h-[360px] w-full overflow-hidden rounded-md border" aria-label="3D view of the machine simulation" />
      <p className="text-xs text-muted-foreground">Grey box: the linear travel you typed. Blue: stock. Dark grey: table and fixtures. Orange line: the tool path on the part. Red: where something is wrong. Simple boxes and cylinders of the sizes typed here, not the machine&apos;s real shape.</p>
    </div>
  )
}
