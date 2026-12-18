// Draws the model editor's overlay in the 3D view: the stock (amber wire), the fixtures (grey solids), and the features
// added to the working model (red wire for what is cut, green for a boss). Everything is built in the part's machining
// frame (X / Y across, Z along the axis, as the numbers are typed) and the group carries the frame's matrix, so it
// lands on the model wherever the model sits in its file.
import * as THREE from 'three'
import type { CamEditsView, CamFrame } from '@/lib/api'

export interface EditsScene { group: THREE.Group; dispose: () => void }

const STOCK = 0xd97706, CUT = 0xdc2626, ADD = 0x16a34a, FIXTURE = 0x64748b

export function buildEditsGroup(edits: CamEditsView, frame: CamFrame): EditsScene {
  const group = new THREE.Group()
  const disposables: { dispose: () => void }[] = []
  const track = <T extends { dispose: () => void }>(x: T): T => { disposables.push(x); return x }
  // Frame → model coordinates
  group.matrixAutoUpdate = false
  group.matrix.makeBasis(new THREE.Vector3(...frame.u), new THREE.Vector3(...frame.v), new THREE.Vector3(...frame.d)).setPosition(new THREE.Vector3(...frame.o))

  const wire = (geometry: THREE.BufferGeometry, color: number, at: [number, number, number], turn = false) => {
    track(geometry)
    const edges = track(new THREE.EdgesGeometry(geometry))
    const mat = track(new THREE.LineBasicMaterial({ color, depthTest: false }))
    const line = new THREE.LineSegments(edges, mat)
    line.renderOrder = 15
    line.position.set(...at)
    if (turn) line.rotation.x = Math.PI / 2
    group.add(line)
  }
  const solid = (geometry: THREE.BufferGeometry, color: number, at: [number, number, number], turn = false) => {
    track(geometry)
    const mat = track(new THREE.MeshStandardMaterial({ color, transparent: true, opacity: 0.4, depthWrite: false, side: THREE.DoubleSide }))
    const mesh = new THREE.Mesh(geometry, mat)
    mesh.position.set(...at)
    if (turn) mesh.rotation.x = Math.PI / 2
    group.add(mesh)
    const edges = track(new THREE.EdgesGeometry(geometry))
    const line = new THREE.LineSegments(edges, track(new THREE.LineBasicMaterial({ color })))
    line.position.set(...at)
    if (turn) line.rotation.x = Math.PI / 2
    group.add(line)
  }
  const box = (x: [number, number], y: [number, number], z: [number, number]) =>
    ({ g: new THREE.BoxGeometry(x[1] - x[0], y[1] - y[0], z[1] - z[0]), at: [(x[0] + x[1]) / 2, (y[0] + y[1]) / 2, (z[0] + z[1]) / 2] as [number, number, number] })
  // Cylinders of three.js stand along Y: turned a quarter so they stand along the part's Z
  const cyl = (dia: number, z: [number, number], cx: number, cy: number) =>
    ({ g: new THREE.CylinderGeometry(dia / 2, dia / 2, z[1] - z[0], 40), at: [cx, cy, (z[0] + z[1]) / 2] as [number, number, number] })

  const s = edits.stock
  if (s) {
    if (s.shape === 'BOX') { const b = box(s.x, s.y, s.z); wire(b.g, STOCK, b.at) }
    else if (s.shape === 'POLYGON' && s.outline) {
      const pts = s.outline
      const lines: number[] = []
      pts.forEach((p, i) => {
        const q = pts[(i + 1) % pts.length]
        lines.push(p[0], p[1], s.z[0], q[0], q[1], s.z[0], p[0], p[1], s.z[1], q[0], q[1], s.z[1], p[0], p[1], s.z[0], p[0], p[1], s.z[1])
      })
      const g = track(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(lines, 3)))
      const line = new THREE.LineSegments(g, track(new THREE.LineBasicMaterial({ color: STOCK, depthTest: false })))
      line.renderOrder = 15
      group.add(line)
    } else if (s.dia) {
      const c = cyl(s.dia, s.z, s.cx, s.cy); wire(c.g, STOCK, c.at, true)
      if (s.bore) { const b = cyl(s.bore, s.z, s.cx, s.cy); wire(b.g, STOCK, b.at, true) }
    }
  }
  for (const f of edits.fixtures) {
    if (f.shape === 'CYLINDER' && f.dia) { const c = cyl(f.dia, f.z, f.cx, f.cy); solid(c.g, FIXTURE, c.at, true) }
    else { const b = box(f.x, f.y, f.z); solid(b.g, FIXTURE, b.at) }
  }
  // Added holes, pockets and bosses: the end each lies on and the direction into the part
  const top = (side: 'A' | 'B') => (side === 'A' ? frame.zMax : frame.zMin)
  for (const f of edits.features) {
    if (f.type !== 'HOLE' && f.type !== 'POCKET' && f.type !== 'BOSS') continue
    const dir = f.side === 'A' ? -1 : 1
    const y = f.side === 'A' ? f.y : -f.y
    const length = frame.zMax - frame.zMin
    const reach = f.type === 'HOLE' ? (f.depth ?? length) : f.type === 'POCKET' ? Math.min(f.depth, length) : f.height
    // A boss stands out of the face, a cut goes into it
    const out = f.type === 'BOSS' ? -dir : dir
    const z0 = top(f.side), z1 = z0 + out * reach
    const z: [number, number] = [Math.min(z0, z1), Math.max(z0, z1)]
    const color = f.type === 'BOSS' ? ADD : CUT
    if (f.type === 'HOLE') { const c = cyl(f.dia, z, f.x, y); wire(c.g, color, c.at, true) }
    else if (f.shape === 'ROUND' && f.dia) { const c = cyl(f.dia, z, f.x, y); wire(c.g, color, c.at, true) }
    else if (f.width && f.length) { const b = box([f.x - f.width / 2, f.x + f.width / 2], [y - f.length / 2, y + f.length / 2], z); wire(b.g, color, b.at) }
  }
  return { group, dispose: () => { for (const d of disposables) d.dispose() } }
}
