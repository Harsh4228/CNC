import { describe, expect, test, afterAll } from 'bun:test'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { parseParasolidBinary, readParasolidBinarySolid, readParasolidSolid } from '../src/modules/cam/parasolid'
import { cadProgram, findParasolids, readNativeSolid } from '../src/modules/cam/nativeCad'
import { findFeatures } from '../src/modules/cam/features'
import { measureModel, readModelGeometry } from '../src/services/model3d'
import { nxPart, xbFile, xbTube } from './helpers/xtBinary'
import { xtTube } from './helpers/xtWriter'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'native-cad-'))
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))
const write = (name: string, data: string | Buffer) => { const p = path.join(dir, name); fs.writeFileSync(p, data); return p }
const faceList = (s: ReturnType<typeof readParasolidSolid>) => s.faces.map(f => [f.kind, Math.round(f.R * 1000) / 1000, f.same])

describe('Parasolid binary (.x_b, and inside NX part files)', () => {
  test('the binary tube gives the same faces as the text one', () => {
    expect(faceList(readParasolidBinarySolid(xbTube(30, 12, 50)))).toEqual(faceList(readParasolidSolid(xtTube(30, 12, 50))))
    expect(faceList(readParasolidBinarySolid(xbTube(30, 12, 50)))).toEqual([['CYL', 30, true], ['CYL', 12, false], ['PLANE', 0, true], ['PLANE', 0, true]])
  })

  test('short-integer fields, a blend surface and a type defined in the file are stepped over exactly', () => {
    const nodes = [...parseParasolidBinary(xbTube(30, 12, 50)).values()]
    const curve = nodes.find(n => n.type === 136)!
    expect([curve.f.degree, curve.f.n_vertices, curve.f.vertex_dim, curve.f.n_knots]).toEqual([3, 4, 3, 2])
    const blend = nodes.find(n => n.type === 56)!
    expect([blend.f.blend_type, blend.f.range, blend.f.thumb_weight]).toEqual(['R', [0, 0], [1, 1]])
    const defined = nodes.find(n => n.type === 204)!
    expect(defined.f).toEqual({ uv_type: 3, values: [0.1, 0.2, 0.3, 0.4] })
  })

  test('the turned part is found as from STEP', () => {
    const part = findFeatures(readParasolidBinarySolid(xbTube(30, 12, 50)))
    expect(part.turned).toBe(true)
    expect([part.length, part.maxDia].map(n => Math.round(n * 1000) / 1000)).toEqual([50, 60])
  })

  test('a broken file is refused in plain words', () => {
    expect(() => parseParasolidBinary(Buffer.from('XX'))).toThrow('no binary transmit header')
    expect(() => parseParasolidBinary(xbTube(30, 12, 50).subarray(0, 300))).toThrow('could not be read')
  })
})

describe('native part files', () => {
  test('NX .prt: the compressed solid inside is found and read', () => {
    const buf = nxPart(30, 12, 50)
    expect(cadProgram(buf)).toBe('NX')
    expect(findParasolids(buf).map(p => p.format)).toEqual(['binary'])
    const solid = readNativeSolid(buf, 'PJ-400.prt')
    expect(faceList(solid)).toEqual([['CYL', 30, true], ['CYL', 12, false], ['PLANE', 0, true], ['PLANE', 0, true]])
    expect(solid.unitNote).toContain('NX part file')
  })

  test('.x_b export: header and binary data as they are', () => {
    expect(faceList(readNativeSolid(xbFile(30, 12, 50), 'shaft.x_b'))).toEqual([['CYL', 30, true], ['CYL', 12, false], ['PLANE', 0, true], ['PLANE', 0, true]])
  })

  test('a solid compressed as a whole (as SolidWorks and Solid Edge keep it) is found too', async () => {
    const zlib = await import('zlib')
    const buf = Buffer.concat([Buffer.from('\x14\x00\x06\x00 SolidWorks stream ', 'latin1'), zlib.deflateSync(xbFile(25, 10, 40)), Buffer.alloc(100, 7)])
    expect(faceList(readNativeSolid(buf, 'bush.sldprt'))).toEqual([['CYL', 25, true], ['CYL', 10, false], ['PLANE', 0, true], ['PLANE', 0, true]])
  })

  test('Creo, Inventor and empty files are named, with what to export', () => {
    expect(() => readNativeSolid(Buffer.from('#UGC:2 PART 1234 1700 1000 1 not_compressed\n', 'latin1'), 'body.prt')).toThrow(/Creo .*STEP/)
    expect(() => readNativeSolid(Buffer.from('nothing here'), 'x.sldprt')).toThrow(/no solid was found .*STEP/)
  })
})

describe('measuring native and Parasolid files (chat quotes, drawing reading)', () => {
  test('an NX .prt gives size and round faces', async () => {
    const g = await readModelGeometry(write('PJ-400.prt', nxPart(30, 12, 50)))
    expect(g?.format).toBe('PARASOLID')
    expect(g?.sizeMm).toEqual({ x: 60, y: 60, z: 50 })
    expect(g?.diameters).toEqual([{ mm: 60, faces: 1 }, { mm: 24, faces: 1 }])
    expect(g?.notes[0]).toContain('NX part file')
  })

  test('.x_t text and .x_b binary are measured too', async () => {
    expect((await readModelGeometry(write('a.x_t', xtTube(20, 8, 30))))?.diameters.map(d => d.mm)).toEqual([40, 16])
    expect((await readModelGeometry(write('a.x_b', xbFile(20, 8, 30))))?.sizeMm).toEqual({ x: 40, y: 40, z: 30 })
  })

  test('an unreadable file says why', async () => {
    const creo = await measureModel(write('creo.prt', '#UGC:2 PART 1 2 3\n'), 'Housing.prt')
    expect(creo.geometry).toBeNull()
    expect(creo.why).toMatch(/Housing\.prt is a Creo .*STEP/)
    const inventor = await measureModel(write('bracket.ipt', Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0])))
    expect(inventor.why).toMatch(/Inventor .*STEP/)
  })
})
