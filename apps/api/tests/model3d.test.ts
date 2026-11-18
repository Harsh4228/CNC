import { describe, expect, it, afterAll } from 'bun:test'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { readModelGeometry, modelSummaryText } from '../src/services/model3d'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'model3d-'))
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))
const write = (name: string, data: string | Buffer) => { const p = path.join(dir, name); fs.writeFileSync(p, data); return p }

const STEP = `ISO-10303-21;
HEADER;
FILE_SCHEMA(('AUTOMOTIVE_DESIGN'));
ENDSEC;
DATA;
#1=PRODUCT('VB-40','VB-40','',(#2));
#10=CARTESIAN_POINT('',(0.,0.,0.));
#11=CARTESIAN_POINT('',(120.,0.,0.));
#12=CARTESIAN_POINT('',(120.,80.,0.));
#13=CARTESIAN_POINT('',(0.,80.,45.5));
#20=CYLINDRICAL_SURFACE('',#30,20.);
#21=CYLINDRICAL_SURFACE('',#31,20.);
#22=CYLINDRICAL_SURFACE('',#32,4.25);
#40=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.));
ENDSEC;
END-ISO-10303-21;
`

/** A 10 mm cube as a binary STL (12 triangles, outward normals not needed for size / volume) */
function cubeStl(): Buffer {
  const v = [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0], [0, 0, 10], [10, 0, 10], [10, 10, 10], [0, 10, 10]]
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]]
  const buf = Buffer.alloc(84 + f.length * 50)
  buf.writeUInt32LE(f.length, 80)
  f.forEach((t, i) => t.forEach((vi, k) => v[vi].forEach((c, j) => buf.writeFloatLE(c, 84 + i * 50 + 12 + k * 12 + j * 4))))
  return buf
}

describe('3D model reading', () => {
  it('STEP: overall size, round faces, part name, unit', async () => {
    const g = await readModelGeometry(write('part.step', STEP))
    expect(g?.format).toBe('STEP')
    expect(g?.partName).toBe('VB-40')
    expect(g?.sizeMm).toEqual({ x: 120, y: 80, z: 45.5 })
    expect(g?.diameters).toEqual([{ mm: 40, faces: 2 }, { mm: 8.5, faces: 1 }])
    expect(modelSummaryText(g!)).toContain('Ø40×2')
  })

  it('STEP in inches is converted to mm', async () => {
    const g = await readModelGeometry(write('inch.stp', STEP.replace("SI_UNIT(.MILLI.,.METRE.)", "CONVERSION_BASED_UNIT('INCH',#5)")))
    expect(g?.sizeMm.x).toBe(3048)
    expect(g?.diameters[0].mm).toBe(1016)
  })

  it('binary STL: size and volume of a 10 mm cube', async () => {
    const g = await readModelGeometry(write('cube.stl', cubeStl()))
    expect(g?.format).toBe('STL')
    expect(g?.sizeMm).toEqual({ x: 10, y: 10, z: 10 })
    expect(g?.volumeCm3).toBe(1)
  })

  it('unreadable or unsupported files give null, never throw', async () => {
    expect(await readModelGeometry(write('x.sldprt', 'binary'))).toBeNull()
    expect(await readModelGeometry(write('bad.step', 'not a step file'))).toBeNull()
    expect(await readModelGeometry(write('empty.stl', ''))).toBeNull()
  })
})
