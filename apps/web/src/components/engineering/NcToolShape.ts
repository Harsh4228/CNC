// The tool drawn in the NC simulator's 3D view: cutter, shank and holder as one three.js group that sits at the
// tool tip and points up the tool axis. Geometry is rebuilt only when the sizes change and is disposed with the view.
import * as THREE from 'three'
import type { V3 } from '@/lib/ncSim'
import type { ToolDims } from '@/lib/ncSimStock'
import { toolKey, toolProfile } from '@/lib/toolShape'

const COLOUR = { cut: 0x16a34a, shank: 0x64748b, holder: 0x7c3aed } as const
const WARN = 0xdc2626
const UP = new THREE.Vector3(0, 1, 0)

export class ToolShapeView {
  readonly group = new THREE.Group()
  private key = ''
  private meshes: { mesh: THREE.Mesh; part: 'cut' | 'shank' | 'holder' }[] = []
  private nose: THREE.Mesh | null = null
  private warned: boolean | null = null
  private enabled = false
  private readonly materials = {
    cut: new THREE.MeshStandardMaterial({ color: COLOUR.cut, metalness: 0.3, roughness: 0.5, transparent: true, opacity: 0.85 }),
    shank: new THREE.MeshStandardMaterial({ color: COLOUR.shank, metalness: 0.5, roughness: 0.4, transparent: true, opacity: 0.8 }),
    holder: new THREE.MeshStandardMaterial({ color: COLOUR.holder, metalness: 0.3, roughness: 0.6, transparent: true, opacity: 0.6 }),
  }
  private readonly edgeMaterial = new THREE.LineBasicMaterial({ color: 0x1e293b })
  private readonly scratch = new THREE.Vector3()

  constructor(parent: THREE.Object3D) {
    this.group.visible = false
    parent.add(this.group)
  }

  private clear() {
    for (const { mesh } of this.meshes) {
      for (const c of mesh.children) { const l = c as THREE.LineSegments; l.geometry.dispose() }
      mesh.geometry.dispose()
    }
    if (this.nose) this.nose.geometry.dispose()
    this.group.clear()
    this.meshes = []
    this.nose = null
  }

  /** Make the shape for these sizes (does nothing when they have not changed) */
  setSizes(t: ToolDims) {
    const key = toolKey(t)
    if (key === this.key) return
    this.key = key
    this.clear()
    if (t.nose) {
      this.nose = new THREE.Mesh(new THREE.SphereGeometry(Math.max(t.cutDia / 2, 0.4), 16, 12), this.materials.cut)
      this.group.add(this.nose)
      return
    }
    for (const p of toolProfile(t)) {
      const geo = new THREE.CylinderGeometry(p.r1, p.r0, p.h1 - p.h0, 32, 1)
      geo.translate(0, (p.h0 + p.h1) / 2, 0)
      const mesh = new THREE.Mesh(geo, this.materials[p.part])
      mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 30), this.edgeMaterial))
      this.group.add(mesh)
      this.meshes.push({ mesh, part: p.part })
    }
  }

  /** Put the tip at `tip` with the body going `axis` (both in the parent's coordinates); `warn` paints it red */
  place(tip: V3 | null, axis: V3, warn: boolean) {
    this.group.visible = this.enabled && !!tip
    if (!tip || !this.enabled) return
    this.group.position.set(tip[0], tip[1], tip[2])
    this.group.quaternion.setFromUnitVectors(UP, this.scratch.set(axis[0], axis[1], axis[2]).normalize())
    if (warn !== this.warned) {
      this.warned = warn
      for (const [k, m] of Object.entries(this.materials) as ['cut' | 'shank' | 'holder', THREE.MeshStandardMaterial][]) m.color.set(warn ? WARN : COLOUR[k])
    }
  }

  setEnabled(on: boolean) { this.enabled = on; if (!on) this.group.visible = false }

  dispose() {
    this.clear()
    this.group.removeFromParent()
    for (const m of Object.values(this.materials)) m.dispose()
    this.edgeMaterial.dispose()
  }
}

/** A direction in the part's own frame (u, v, d) as a direction in the model's coordinates */
export const axisInModel = (l: V3, f: { u: V3; v: V3; d: V3 }): V3 => [
  f.u[0] * l[0] + f.v[0] * l[1] + f.d[0] * l[2],
  f.u[1] * l[0] + f.v[1] * l[1] + f.d[1] * l[2],
  f.u[2] * l[0] + f.v[2] * l[1] + f.d[2] * l[2],
]
