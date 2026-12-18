// Rest roughing: what the first (larger) cutter left. The stock is a height field (the height of its top in each small cell, from
// the top of the part, Z0, down); every pass of the first cutter lowers it inside the cutter's reach. A smaller cutter then roughs
// only where stock is still above its level (surface.ts takes a `RestStock`), and lowers the field as it goes.
// The field is on the safe side for a second cutter: a cell is counted as cut only when a cutter point passed within the cell's
// reach, so the second cutter does at least what is needed (it may cut some air, never fewer stock cells).
import type { P2 } from './pockets'
import type { RestStock, RoughResult } from './surface'

export class StockMap implements RestStock {
  readonly nx: number
  readonly ny: number
  /** Height of the top of the stock in each cell; -Infinity outside the stock box */
  readonly top: Float32Array

  constructor(readonly box: [number, number, number, number], readonly h = 0.4) {
    this.nx = Math.ceil((box[2] - box[0]) / h) + 1
    this.ny = Math.ceil((box[3] - box[1]) / h) + 1
    this.top = new Float32Array(this.nx * this.ny)
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        const x = box[0] + i * h, y = box[1] + j * h
        this.top[i + j * this.nx] = x <= box[2] && y <= box[3] ? 0 : -Infinity
      }
    }
  }

  /** A map after the cutting passes of a roughing result (a flat end mill of diameter `dia`) */
  static after(first: RoughResult, dia: number): StockMap {
    const map = new StockMap(first.stock)
    for (const c of first.cuts) map.cut(c.pts, c.z, dia / 2)
    return map
  }

  cut(pts: P2[], z: number, r: number) {
    const { h, nx, ny, box, top } = this
    // Round discs along the path, no further apart than leaves the edge within 0.05 mm of a straight cut
    const step = Math.max(h, Math.min(2, Math.sqrt(0.4 * r)))
    const stamp = (x: number, y: number) => {
      for (let j = Math.max(0, Math.floor((y - r - box[1]) / h)); j <= Math.min(ny - 1, Math.ceil((y + r - box[1]) / h)); j++) {
        for (let i = Math.max(0, Math.floor((x - r - box[0]) / h)); i <= Math.min(nx - 1, Math.ceil((x + r - box[0]) / h)); i++) {
          const cx = box[0] + i * h, cy = box[1] + j * h
          // The cell counts as cut when its centre is inside the cutter
          if ((cx - x) ** 2 + (cy - y) ** 2 <= r * r && top[i + j * nx] > z) top[i + j * nx] = z
        }
      }
    }
    for (let i = 0; i < pts.length; i++) {
      stamp(pts[i][0], pts[i][1])
      if (i) {
        const a = pts[i - 1], b = pts[i]
        const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step)
        for (let k = 1; k < n; k++) stamp(a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n)
      }
    }
  }

  remains(x: number, y: number, r: number, z: number): boolean {
    const { h, nx, ny, box, top } = this
    for (let j = Math.max(0, Math.floor((y - r - box[1]) / h)); j <= Math.min(ny - 1, Math.ceil((y + r - box[1]) / h)); j++) {
      for (let i = Math.max(0, Math.floor((x - r - box[0]) / h)); i <= Math.min(nx - 1, Math.ceil((x + r - box[0]) / h)); i++) {
        const cx = box[0] + i * h, cy = box[1] + j * h
        if ((cx - x) ** 2 + (cy - y) ** 2 <= r * r && top[i + j * nx] > z + 0.02) return true
      }
    }
    return false
  }

  /** Cells whose stock top is above `z` (a count, to compare two maps) */
  above(z: number): number {
    let n = 0
    for (let k = 0; k < this.top.length; k++) if (this.top[k] > z) n++
    return n
  }
}
