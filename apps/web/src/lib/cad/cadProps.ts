// Mass properties of the solid: weight for a chosen material, centre of gravity, and the moments of inertia.
// The kernel's own inertia call is not available in this build, so the second moments come from the surface mesh:
// each triangle with the origin makes a tetrahedron, and the integral of x·xᵀ over a tetrahedron is exact
// (V/20 · (Σ vᵢvᵢᵀ + (Σ vᵢ)(Σ vᵢ)ᵀ)). A box is therefore exact; a curved surface is as good as its mesh (about 0.1 mm).
// Volume and the centre come from the kernel (exact); the second moments are rescaled by kernel volume / mesh volume.

export interface Mesh { vertices: ArrayLike<number>; triangles: ArrayLike<number> }

/** What does not depend on the material: shape-only numbers, with the origin moved to the centre of the solid */
export interface ShapeProps {
  /** mm³ (kernel) */ volume: number
  /** mm² (kernel) */ area: number
  /** Centre of volume, mm */ centre: [number, number, number]
  /** ∫ x·xᵀ dV about the centre, mm⁵: xx, yy, zz, xy, xz, yz */ cov: [number, number, number, number, number, number]
}

export interface MassProps {
  volume: number
  area: number
  centre: [number, number, number]
  /** kg */ mass: number
  /** Inertia tensor about the centre of gravity, kg·mm²: xx, yy, zz, xy, xz, yz (products as the tensor's off-diagonals, negated integrals) */
  inertia: [number, number, number, number, number, number]
  /** Principal moments, kg·mm², smallest first */ principal: [number, number, number]
  /** Radius of gyration about each principal axis, mm */ gyration: [number, number, number]
}

/** Second moments of a closed triangle mesh about its own centroid, and its volume */
export function meshMoments(mesh: Mesh): { volume: number; centroid: [number, number, number]; cov: ShapeProps['cov'] } {
  const v = mesh.vertices, t = mesh.triangles
  const n = Math.floor(t.length / 3)
  // pass 1: volume and centroid; the first vertex of the mesh is the working origin, which keeps the sums small
  const ox = v[0] ?? 0, oy = v[1] ?? 0, oz = v[2] ?? 0
  let vol = 0, cx = 0, cy = 0, cz = 0
  const tri = (i: number) => {
    const a = t[i * 3] * 3, b = t[i * 3 + 1] * 3, c = t[i * 3 + 2] * 3
    return [v[a] - ox, v[a + 1] - oy, v[a + 2] - oz, v[b] - ox, v[b + 1] - oy, v[b + 2] - oz, v[c] - ox, v[c + 1] - oy, v[c + 2] - oz] as const
  }
  for (let i = 0; i < n; i++) {
    const [ax, ay, az, bx, by, bz, cx2, cy2, cz2] = tri(i)
    const d = (ax * (by * cz2 - bz * cy2) - ay * (bx * cz2 - bz * cx2) + az * (bx * cy2 - by * cx2)) / 6
    vol += d; cx += d * (ax + bx + cx2) / 4; cy += d * (ay + by + cy2) / 4; cz += d * (az + bz + cz2) / 4
  }
  if (!(Math.abs(vol) > 1e-12)) return { volume: 0, centroid: [ox, oy, oz], cov: [0, 0, 0, 0, 0, 0] }
  const mx = cx / vol, my = cy / vol, mz = cz / vol
  // pass 2: ∫ x·xᵀ about the centroid
  let xx = 0, yy = 0, zz = 0, xy = 0, xz = 0, yz = 0
  for (let i = 0; i < n; i++) {
    const [ax0, ay0, az0, bx0, by0, bz0, cx0, cy0, cz0] = tri(i)
    const ax = ax0 - mx, ay = ay0 - my, az = az0 - mz, bx = bx0 - mx, by = by0 - my, bz = bz0 - mz, qx = cx0 - mx, qy = cy0 - my, qz = cz0 - mz
    const d = (ax * (by * qz - bz * qy) - ay * (bx * qz - bz * qx) + az * (bx * qy - by * qx)) / 6
    const sx = ax + bx + qx, sy = ay + by + qy, sz = az + bz + qz
    const k = d / 20
    xx += k * (ax * ax + bx * bx + qx * qx + sx * sx)
    yy += k * (ay * ay + by * by + qy * qy + sy * sy)
    zz += k * (az * az + bz * bz + qz * qz + sz * sz)
    xy += k * (ax * ay + bx * by + qx * qy + sx * sy)
    xz += k * (ax * az + bx * bz + qx * qz + sx * sz)
    yz += k * (ay * az + by * bz + qy * qz + sy * sz)
  }
  return { volume: vol, centroid: [mx + ox, my + oy, mz + oz], cov: [xx, yy, zz, xy, xz, yz] }
}

/** Eigenvalues of a symmetric 3x3 matrix (Jacobi rotations), smallest first */
export function principalValues(m: [number, number, number, number, number, number]): [number, number, number] {
  const a = [[m[0], m[3], m[4]], [m[3], m[1], m[5]], [m[4], m[5], m[2]]]
  for (let sweep = 0; sweep < 50; sweep++) {
    const off = Math.abs(a[0][1]) + Math.abs(a[0][2]) + Math.abs(a[1][2])
    const scale = Math.abs(a[0][0]) + Math.abs(a[1][1]) + Math.abs(a[2][2])
    if (off <= 1e-14 * (scale || 1)) break
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]] as const) {
      if (Math.abs(a[p][q]) < 1e-300) continue
      const theta = (a[q][q] - a[p][p]) / (2 * a[p][q])
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1))
      const c = 1 / Math.sqrt(t * t + 1), s = t * c
      for (let k = 0; k < 3; k++) { const kp = a[k][p], kq = a[k][q]; a[k][p] = c * kp - s * kq; a[k][q] = s * kp + c * kq }
      for (let k = 0; k < 3; k++) { const pk = a[p][k], qk = a[q][k]; a[p][k] = c * pk - s * qk; a[q][k] = s * pk + c * qk }
    }
  }
  const e = [a[0][0], a[1][1], a[2][2]].sort((x, y) => x - y)
  return [e[0], e[1], e[2]]
}

/** The shape-only numbers: kernel volume, area and centre with the mesh's second moments (rescaled to the kernel volume) */
export function shapeProps(kernel: { volume: number; area: number; centre: [number, number, number] }, mesh: Mesh): ShapeProps {
  const m = meshMoments(mesh)
  const k = m.volume > 0 ? kernel.volume / m.volume : 1
  return { ...kernel, cov: m.cov.map(c => c * k) as ShapeProps['cov'] }
}

/** Materials a machine shop works in, with density in g/cm³ (typical values; the certificate of the bar wins) */
export const MATERIALS: { name: string; density: number }[] = [
  { name: 'Mild steel (EN8, EN9, C45)', density: 7.85 }, { name: 'Alloy steel (EN24, EN19)', density: 7.85 },
  { name: 'Stainless steel 304 / 316', density: 8.0 }, { name: 'Cast iron', density: 7.2 },
  { name: 'Aluminium 6061 / 6082', density: 2.7 }, { name: 'Aluminium 7075', density: 2.81 },
  { name: 'Brass', density: 8.5 }, { name: 'Copper', density: 8.96 }, { name: 'Bronze', density: 8.8 },
  { name: 'Titanium Ti-6Al-4V', density: 4.43 }, { name: 'Nylon / PA6', density: 1.14 }, { name: 'Delrin / POM', density: 1.41 },
]

/** Mass and inertia for a density in g/cm³ (volume mm³ → cm³ → g → kg; inertia in kg·mm²) */
export function massProps(shape: ShapeProps, density: number): MassProps {
  const rho = density * 1e-6   // kg per mm³ for g/cm³ (1 g/cm³ = 1e-6 kg/mm³)
  const mass = shape.volume * rho
  const [xx, yy, zz, xy, xz, yz] = shape.cov.map(c => c * rho)
  // inertia tensor from the covariance: I = tr(C)·1 − C
  const tr = xx + yy + zz
  const inertia: MassProps['inertia'] = [tr - xx, tr - yy, tr - zz, -xy, -xz, -yz]
  const principal = principalValues(inertia)
  return {
    volume: shape.volume, area: shape.area, centre: shape.centre, mass, inertia, principal,
    gyration: principal.map(p => (mass > 0 ? Math.sqrt(Math.max(0, p / mass)) : 0)) as MassProps['gyration'],
  }
}

/** A number for a screen: enough digits to be useful, no more (12.3, 0.0628, 1 240, 2.5e-5 never shows as 0) */
export function fmtQty(n: number): string {
  if (!Number.isFinite(n)) return '—'
  if (n === 0) return '0'
  const a = Math.abs(n)
  if (a >= 1e6) return n.toExponential(3).replace('e+', ' × 10^')
  if (a >= 1000) return Math.round(n).toLocaleString('en-IN')
  if (a >= 100) return n.toFixed(1)
  if (a >= 1) return n.toFixed(2)
  if (a >= 0.001) return n.toFixed(4).replace(/0+$/, '').replace(/\.$/, '')
  return n.toExponential(2)
}
