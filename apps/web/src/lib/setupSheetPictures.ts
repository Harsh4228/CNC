// Pictures for the setup sheet, made in the browser: the model (or the tool path) from a fixed view, with the work zero
// marked and the stock outline, drawn by three.js into an off-screen canvas on a white background and returned as PNG
// data. Nothing is sent to a server. Needs WebGL; when it is missing the caller gets an error and shows text instead.

import * as THREE from 'three'
import type { V3 } from './ncSim'
import type { FaceMesh } from './camMesh'
import { BOX_EDGES, PICTURE_SIZE, boxCorners, viewDirection, type SheetView } from './setupSheet'
import type { Frame } from './ncSimWorld'
import { fromLocal } from './ncSimStock'

export interface PictureInput {
  frame: Frame
  meshes: FaceMesh[]
  /** The tool path in model coordinates (segments), drawn when `showPath` */
  path: { a: V3; b: V3; rapid: boolean; tool: number }[]
  zero: V3
  /** Stock box in local coordinates, with whether it is a bar (then a circle is drawn at each end) */
  stock: { lo: V3; hi: V3; round: boolean; R: number } | null
  view: SheetView
  showModel: boolean
  showPath: boolean
}

const TOOL_COLOURS = [0xd9480f, 0x1971c2, 0x2f9e44, 0xae3ec9, 0xc08a00, 0x0c8599, 0xc2255c, 0x495057]
export const toolColour = (tool: number): string => '#' + TOOL_COLOURS[Math.abs(tool) % TOOL_COLOURS.length].toString(16).padStart(6, '0')

const toVec = (p: V3) => new THREE.Vector3(p[0], p[1], p[2])

function lines(points: V3[], colour: number, opacity = 1): THREE.LineSegments {
  const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points.flat(), 3))
  return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: colour, transparent: opacity < 1, opacity }))
}

/** Renders every request with one renderer and returns one PNG data URL each (same order) */
export function renderPictures(inputs: PictureInput[]): string[] {
  const { w, h } = PICTURE_SIZE
  const canvas = document.createElement('canvas')
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true })
  try {
    renderer.setPixelRatio(1)
    renderer.setSize(w, h, false)
    renderer.setClearColor(0xffffff, 1)
    return inputs.map(inp => renderOne(renderer, canvas, inp))
  } finally {
    renderer.dispose()
    renderer.forceContextLoss()
  }
}

function renderOne(renderer: THREE.WebGLRenderer, canvas: HTMLCanvasElement, inp: PictureInput): string {
  const { w, h } = PICTURE_SIZE
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0xffffff)
  const pts: V3[] = []

  if (inp.showModel) {
    for (const m of inp.meshes) {
      if (!m.positions.length) continue
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute(m.positions, 3))
      g.setAttribute('normal', new THREE.Float32BufferAttribute(m.normals, 3))
      scene.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xb8c0cc, roughness: 0.7, metalness: 0.1, side: THREE.DoubleSide })))
      for (let i = 0; i + 2 < m.positions.length; i += 3) pts.push([m.positions[i], m.positions[i + 1], m.positions[i + 2]])
    }
  }
  const { dir, up } = viewDirection(inp.view, inp.frame)
  scene.add(new THREE.AmbientLight(0xffffff, 0.8))
  const sun = new THREE.DirectionalLight(0xffffff, 1.6)
  sun.position.copy(toVec(dir)).multiplyScalar(1000).add(new THREE.Vector3(300, 200, 400))
  scene.add(sun)

  if (inp.showPath) {
    const rapids: V3[] = []
    const byTool = new Map<number, V3[]>()
    for (const s of inp.path) {
      if (s.rapid) { rapids.push(s.a, s.b); continue }
      const arr = byTool.get(s.tool) ?? []
      arr.push(s.a, s.b)
      byTool.set(s.tool, arr)
    }
    if (rapids.length) scene.add(lines(rapids, 0x9aa5b1, 0.5))
    for (const [tool, arr] of byTool) scene.add(lines(arr, parseInt(toolColour(tool).slice(1), 16)))
    for (const p of inp.path) pts.push(p.a, p.b)
  }

  if (inp.stock) {
    const c = boxCorners(inp.stock.lo, inp.stock.hi).map(l => fromLocal(l, inp.frame))
    const seg: V3[] = []
    for (const [a, b] of BOX_EDGES) seg.push(c[a], c[b])
    scene.add(lines(seg, 0xe8590c))
    pts.push(...c)
  }

  // Work zero: three axes along the work frame (X red, Y green, Z blue = towards the tool)
  if (!pts.length) pts.push(inp.zero)
  const box = new THREE.Box3().setFromPoints(pts.map(toVec))
  const size = box.getSize(new THREE.Vector3()).length() || 1
  const L = size * 0.18
  const axes: [V3, number][] = [[inp.frame.u, 0xe03131], [inp.frame.v, 0x2f9e44], [inp.frame.d, 0x1c7ed6]]
  for (const [d, col] of axes) {
    const tip: V3 = [inp.zero[0] + d[0] * L, inp.zero[1] + d[1] * L, inp.zero[2] + d[2] * L]
    const l = lines([inp.zero, tip], col)
    scene.add(l)
  }
  const dot = new THREE.Mesh(new THREE.SphereGeometry(size * 0.012, 12, 8), new THREE.MeshBasicMaterial({ color: 0xc92a2a }))
  dot.position.copy(toVec(inp.zero))
  scene.add(dot)
  pts.push(...axes.map(([d]): V3 => [inp.zero[0] + d[0] * L, inp.zero[1] + d[1] * L, inp.zero[2] + d[2] * L]))

  // Orthographic camera fitted to everything drawn
  const centre = new THREE.Box3().setFromPoints(pts.map(toVec)).getCenter(new THREE.Vector3())
  const fwd = toVec(dir).normalize()
  const upV = toVec(up).normalize()
  const right = new THREE.Vector3().crossVectors(upV, fwd).normalize()
  const trueUp = new THREE.Vector3().crossVectors(fwd, right).normalize()
  let minR = Infinity, maxR = -Infinity, minU = Infinity, maxU = -Infinity
  for (const p of pts) {
    const v = toVec(p).sub(centre)
    const r = v.dot(right), u = v.dot(trueUp)
    minR = Math.min(minR, r); maxR = Math.max(maxR, r); minU = Math.min(minU, u); maxU = Math.max(maxU, u)
  }
  const pad = 1.12
  let halfW = Math.max((maxR - minR) / 2, 1) * pad, halfH = Math.max((maxU - minU) / 2, 1) * pad
  const aspect = w / h
  if (halfW / halfH < aspect) halfW = halfH * aspect; else halfH = halfW / aspect
  const cx = (maxR + minR) / 2, cy = (maxU + minU) / 2
  const cam = new THREE.OrthographicCamera(-halfW + cx, halfW + cx, halfH + cy, -halfH + cy, 0.1, size * 10 + 10)
  cam.position.copy(centre).addScaledVector(fwd, size * 3)
  cam.up.copy(trueUp)
  cam.lookAt(centre)
  cam.updateMatrixWorld(true)
  cam.updateProjectionMatrix()
  renderer.render(scene, cam)

  // 2D layer: labels at the projected positions
  const out = document.createElement('canvas')
  out.width = w; out.height = h
  const ctx = out.getContext('2d')
  if (!ctx) throw new Error('No 2D canvas')
  ctx.drawImage(canvas, 0, 0)
  const project = (p: V3) => { const v = toVec(p).project(cam); return { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h } }
  ctx.font = 'bold 26px Arial, sans-serif'
  ctx.textBaseline = 'middle'
  const names = ['X', 'Y', 'Z']
  axes.forEach(([d, col], i) => {
    const q = project([inp.zero[0] + d[0] * L * 1.15, inp.zero[1] + d[1] * L * 1.15, inp.zero[2] + d[2] * L * 1.15])
    ctx.fillStyle = '#' + col.toString(16).padStart(6, '0')
    ctx.fillText(names[i], q.x - 8, q.y)
  })
  const z = project(inp.zero)
  ctx.fillStyle = '#c92a2a'
  ctx.fillText('ZERO', z.x + 14, z.y + 22)
  ctx.strokeStyle = '#ced4da'; ctx.lineWidth = 2
  ctx.strokeRect(1, 1, w - 2, h - 2)
  return out.toDataURL('image/png')
}
