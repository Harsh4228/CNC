// Writes a small Parasolid neutral binary transmit file: the same tube as xtWriter.ts (along Z, in metres), as NX keeps
// it inside its .prt files. Big-endian; node types, pointers and indexes in 2 bytes, whole numbers in 4, doubles in 8.
// Like a real file, the null pointer is 1 and indexes start at 2. It also carries what the reader met in real NX files:
// a field added to a known type, short-integer fields (a B-curve), a blend surface and a type defined in the file.
import zlib from 'zlib'

type F = ['d', number] | ['n', number] | ['p', number] | ['u', number] | ['c', string] | ['f', number | null] | ['v', [number, number, number]]

class Bytes {
  out: number[] = []
  u8(v: number) { this.out.push(v & 255) }
  u16(v: number) { this.u8(v >> 8); this.u8(v) }
  i32(v: number) { const b = Buffer.alloc(4); b.writeInt32BE(v); this.out.push(...b) }
  f64(v: number) { const b = Buffer.alloc(8); b.writeDoubleBE(v); this.out.push(...b) }
  chars(s: string) { for (const ch of s) this.u8(ch.charCodeAt(0)) }
  /** A length-prefixed name in a schema (one byte of length) */
  name(s: string) { this.u8(s.length); this.chars(s) }
}

const NULL = 1
const NULL_DOUBLE = -3.14158e13

/** The tube's transmit data, from "PS" on */
export function xbTube(R: number, r: number, length: number): Buffer {
  const b = new Bytes()
  b.chars('PS')
  const title = ': TRANSMIT FILE created by modeller version 3000280'
  b.i32(title.length); b.chars(title)
  const schema = 'SCH_3000280_30000_13006'
  b.i32(schema.length); b.chars(schema)
  b.u16(205); b.i32(0)

  const seen = new Set<number>()
  const node = (type: number, index: number, fields: F[], schemaBytes?: (b: Bytes) => void, length?: number) => {
    b.u16(type)
    if (!seen.has(type)) {
      if (schemaBytes) schemaBytes(b)
      else b.u8(255)
      seen.add(type)
    }
    if (length !== undefined) b.i32(length)
    b.u16(index)
    for (const [kind, value] of fields) {
      if (kind === 'd') b.i32(value)
      else if (kind === 'n' || kind === 'p') b.u16(value)
      else if (kind === 'u') b.u8(value)
      else if (kind === 'c') b.chars(value)
      else if (kind === 'f') b.f64(value ?? NULL_DOUBLE)
      else for (const x of value) b.f64(x)
    }
  }
  const m = (mm: number) => mm / 1000
  const geometry = (sense: '+' | '-' = '+'): F[] => [['d', 1], ['p', NULL], ['p', NULL], ['p', NULL], ['p', NULL], ['p', NULL], ['c', sense]]

  let next = 2
  const id = () => next++
  const shell = id()
  const faces = [id(), id(), id(), id()]        // outside, bore, bottom, top
  const circles = [[R, 0], [R, length], [r, 0], [r, length]].map(([radius, z]) => ({ radius, z, edge: id(), curve: id(), fins: [id(), id()] }))
  const [outLow, outHigh, inLow, inHigh] = circles
  const used = new Map<number, number>()
  const faceLoops = [[outLow, outHigh], [inLow, inHigh], [outLow, inLow], [outHigh, inHigh]]

  node(13, shell, [['d', 1], ['p', NULL], ['p', NULL], ['p', NULL], ['p', faces[0]], ['p', NULL], ['p', NULL], ['p', NULL], ['p', NULL]])
  faces.forEach((face, i) => {
    const surface = id()
    const loops = faceLoops[i].map(() => id())
    // A face carries an added field here, to prove that a newer schema is followed
    const addExtra = (s: Bytes) => { s.u8(15); for (let k = 0; k < 14; k++) s.chars('C'); s.chars('A'); s.name('extra'); s.u16(0); s.u16(1); s.name('d'); s.chars('Z') }
    node(14, face, [['d', 1], ['p', NULL], ['f', null], ['p', faces[i + 1] ?? NULL], ['p', NULL], ['p', loops[0]], ['p', shell], ['p', surface],
      ['c', i === 1 ? '-' : '+'], ['p', NULL], ['p', NULL], ['p', NULL], ['p', NULL], ['p', NULL], ['d', 7]], addExtra)
    faceLoops[i].forEach((circle, k) => {
      const which = used.get(circle.edge) ?? 0
      used.set(circle.edge, which + 1)
      const fin = circle.fins[which]
      node(15, loops[k], [['d', 1], ['p', NULL], ['p', fin], ['p', face], ['p', loops[k + 1] ?? NULL]])
      // A whole circle has no vertex: the fin follows itself
      node(17, fin, [['p', NULL], ['p', loops[k]], ['p', fin], ['p', fin], ['p', NULL], ['p', circle.fins[1 - which]], ['p', circle.edge], ['p', NULL], ['p', NULL], ['c', which ? '-' : '+']])
    })
    if (i < 2) node(51, surface, [...geometry(), ['v', [0, 0, 0]], ['v', [0, 0, 1]], ['f', m(i ? r : R)], ['v', [1, 0, 0]]])
    else node(50, surface, [...geometry(), ['v', [0, 0, m(i === 2 ? 0 : length)]], ['v', [0, 0, i === 2 ? -1 : 1]], ['v', [1, 0, 0]]])
  })
  for (const c of circles) {
    node(16, c.edge, [['d', 1], ['p', NULL], ['f', null], ['p', c.fins[0]], ['p', NULL], ['p', NULL], ['p', c.curve], ['p', NULL], ['p', NULL], ['p', NULL]])
    node(31, c.curve, [...geometry(), ['v', [0, 0, m(c.z)]], ['v', [0, 0, 1]], ['v', [1, 0, 0]], ['f', m(c.radius)]])
  }

  // Not part of the tube (nothing points at them): they must be stepped over byte for byte
  // A B-curve's data: degree and vertex size are short integers
  node(136, id(), [['n', 3], ['d', 4], ['n', 3], ['d', 2], ['u', 5], ['u', 0], ['u', 0], ['u', 0], ['u', 1], ['p', NULL], ['p', NULL], ['p', NULL]])
  // A blend surface: two surfaces and a spine, then range, thumb weights, boundaries, start and end
  node(56, id(), [...geometry(), ['c', 'R'], ['p', NULL], ['p', NULL], ['p', NULL], ['f', 0], ['f', 0], ['f', 1], ['f', 1], ['p', NULL], ['p', NULL], ['p', NULL], ['p', NULL]])
  // A type the base schema does not have, defined in the file: two fields, the last as long as the node says
  const defined = (s: Bytes) => {
    s.u8(2); s.name('INTERSECTION_DATA'); s.name('Intersection data')
    s.name('uv_type'); s.u16(0); s.u16(1); s.name('u')
    s.name('values'); s.u16(0); s.u16(2); s.name('f')
    s.u8(1)
  }
  node(204, id(), [['u', 3], ['f', 0.1], ['f', 0.2], ['f', 0.3], ['f', 0.4]], defined, 4)

  b.u16(1)                                       // the end
  return Buffer.from(b.out)
}

const HEADER = '**ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz**************************\n'
  + '**PARASOLID !"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~0123456789**************************\n'
  + '**PART1;\nMC=x64/Windows NT;\nAPPL=unigraphics;\nFORMAT=binary;\nGUISE=transmit;\nKEY=part_file;\n'
  + '**PART2;\nSCH=SCH_3000280_30000;\nUSFLD_SIZE=0;\n**PART3;\n**END_OF_HEADER*****************************************************************\n'

/** An .x_b export: the text header, then the binary data as it is */
export function xbFile(R: number, r: number, length: number): Buffer {
  return Buffer.concat([Buffer.from(HEADER, 'latin1'), xbTube(R, r, length)])
}

/**
 * A stand-in for an NX .prt: Siemens' container start, other streams around, and the solid as NX keeps it — the text
 * header followed by the zlib-compressed binary data.
 */
export function nxPart(R: number, r: number, length: number): Buffer {
  const noise = (n: number, seed: number) => Buffer.from(Array.from({ length: n }, (_, i) => (i * 31 + seed * 17) % 251))
  return Buffer.concat([
    Buffer.from('SPLMSSTR\x06\xa78\x11\x00\x00\x00\x00HEADER\r\x00/Root/UG_PART/UG_PART\x00/Root/images/preview4\x00', 'latin1'),
    noise(3000, 1),
    Buffer.from(HEADER, 'latin1'),
    zlib.deflateSync(xbTube(R, r, length)),
    noise(5000, 2),
  ])
}
