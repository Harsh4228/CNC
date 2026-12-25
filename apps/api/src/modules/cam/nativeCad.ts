// 3D models in the CAD program's own format. NX (.prt), SolidWorks (.sldprt) and Solid Edge (.par, .psm) are built on
// Parasolid and keep the part's solid inside the file as a Parasolid transmit file (header in text, data in neutral
// binary, often zlib-compressed). That solid is found and read like an .x_t / .x_b export: the real faces, sizes and
// diameters, nothing guessed. Creo, Inventor and CATIA files use other, closed kernels: they are named in plain words
// with what to export instead.
import zlib from 'zlib'
import path from 'path'
import { parseParasolid, parseParasolidBinary, solidFromNodes } from './parasolid'
import type { Solid } from './step'

/** Files that may hold a Parasolid solid: exports (.x_b, .xmt_bin, .xmt_txt) and native NX / SolidWorks / Solid Edge parts */
export const PARASOLID_NATIVE = ['.x_b', '.xmt_bin', '.xmt_txt', '.prt', '.sldprt', '.par', '.psm']
export const isParasolidNative = (file: string) => PARASOLID_NATIVE.includes(path.extname(file).toLowerCase())

/** Native files can carry previews and light-weight copies besides the solid: up to this size is looked through */
export const MAX_NATIVE_BYTES = 150 * 1024 * 1024

const HEADER = Buffer.from('**PARASOLID')
const HEADER_END = Buffer.from('**END_OF_HEADER')
const HEADER_START = Buffer.from('**ABCDEFGHIJKLMNOPQRSTUVWXYZ')

/** Which CAD program wrote the file, from its first bytes, when that is clear */
export function cadProgram(buf: Buffer): 'NX' | 'CREO' | 'CATIA' | 'OLE' | null {
  const head = buf.subarray(0, 16).toString('latin1')
  if (head.startsWith('SPLMSSTR')) return 'NX'
  if (head.startsWith('#UGC')) return 'CREO'
  if (head.startsWith('V5_CFV2')) return 'CATIA'
  if (buf.length >= 8 && buf.readUInt32BE(0) === 0xd0cf11e0 && buf.readUInt32BE(4) === 0xa1b11ae1) return 'OLE'
  return null
}

const isZlib = (b: Buffer, i: number) => b[i] === 0x78 && [0x01, 0x5e, 0x9c, 0xda].includes(b[i + 1])

/** One compressed stream from `at`, data after its end ignored; null when it is not one */
function inflateAt(buf: Buffer, at: number, max = 400 * 1024 * 1024): Buffer | null {
  try {
    const out = zlib.inflateSync(buf.subarray(at), { maxOutputLength: max, finishFlush: zlib.constants.Z_SYNC_FLUSH })
    return out.length ? out : null
  } catch {
    return null
  }
}

export interface EmbeddedParasolid { format: 'text' | 'binary'; /** text: the whole file; binary: the data from "PS" on */ data: Buffer }

/** The Parasolid transmit files in a buffer: plain, or with their data compressed after the text header */
function plainParasolids(buf: Buffer, limit = 6): EmbeddedParasolid[] {
  const found: EmbeddedParasolid[] = []
  for (let at = buf.indexOf(HEADER); at >= 0 && found.length < limit; at = buf.indexOf(HEADER, at + HEADER.length)) {
    const start = buf.lastIndexOf(HEADER_START, at)
    const end = buf.indexOf(HEADER_END, at)
    if (start < 0 || at - start > 200 || end < 0 || end - at > 8192) continue
    const header = buf.subarray(start, end).toString('latin1')
    const lineEnd = buf.indexOf(0x0a, end)
    if (lineEnd < 0) continue
    const body = lineEnd + 1
    const binary = /FORMAT=binary/i.test(header) || buf.subarray(body, body + 2).toString('latin1') === 'PS'
    let data: Buffer | null = buf.subarray(body)
    if (isZlib(buf, body)) data = inflateAt(buf, body)
    if (!data) continue
    if (binary) {
      if (data.subarray(0, 2).toString('latin1') === 'PS') found.push({ format: 'binary', data })
    } else {
      found.push({ format: 'text', data: Buffer.concat([buf.subarray(start, lineEnd + 1), data]) })
    }
  }
  return found
}

/**
 * Every Parasolid transmit file in the buffer: plain, or inside one of its compressed streams (SolidWorks and Solid
 * Edge keep theirs compressed). At most `tries` streams are opened.
 */
export function findParasolids(buf: Buffer, tries = 4000): EmbeddedParasolid[] {
  const plain = plainParasolids(buf)
  if (plain.length) return plain
  const found: EmbeddedParasolid[] = []
  for (let i = 0, opened = 0; i < buf.length - 2 && opened < tries && found.length < 6; i++) {
    if (!isZlib(buf, i)) continue
    opened++
    const out = inflateAt(buf, i, 200 * 1024 * 1024)
    if (!out || out.length < 64) continue
    if (out.indexOf(HEADER) >= 0) found.push(...plainParasolids(out))
    else if (out.subarray(0, 2).toString('latin1') === 'PS' && out.subarray(0, 120).toString('latin1').includes('TRANSMIT FILE')) {
      found.push({ format: 'binary', data: out })
    }
  }
  return found
}

/** Plain words for a native file that holds no readable solid */
export function nativeRefusal(buf: Buffer, fileName: string): string {
  const ext = path.extname(fileName).toLowerCase()
  const program = cadProgram(buf)
  const name = path.basename(fileName)
  if (program === 'CREO') {
    return `${name} is a Creo (Pro/ENGINEER) part. Creo files cannot be read here: in Creo use File → Save a Copy → STEP (or Parasolid .x_t) and upload that.`
  }
  if (program === 'CATIA' || ext === '.catpart' || ext === '.catproduct') return `${name} is a CATIA file. It cannot be read here: in CATIA save it as STEP (File → Save As → .stp) and upload that.`
  if (ext === '.ipt' || ext === '.iam') return `${name} is an Inventor file. It cannot be read here: in Inventor use File → Export → CAD Format → STEP and upload that.`
  if (ext === '.sldasm') return `${name} is a SolidWorks assembly. Upload the one part as STEP, or its own .sldprt part file.`
  return `${name}: no solid was found in this file. In the CAD program save the part as STEP (.stp) or Parasolid (.x_t) and upload that.`
}

/**
 * The solid in a Parasolid export or a native NX / SolidWorks / Solid Edge part. A file with more than one solid gives
 * the one with the most faces. Throws an Error with plain words when there is none or it cannot be read.
 */
export function readNativeSolid(buf: Buffer, fileName: string): Solid {
  const ext = path.extname(fileName).toLowerCase()
  let found: EmbeddedParasolid[]
  if (ext === '.x_b' || ext === '.xmt_bin') {
    // A binary export: the data follows the text header, or the file is the data alone
    found = buf.subarray(0, 2).toString('latin1') === 'PS' ? [{ format: 'binary', data: buf }] : findParasolids(buf)
  } else {
    found = findParasolids(buf)
  }
  if (!found.length) throw new Error(nativeRefusal(buf, fileName))

  let best: Solid | null = null
  let firstError: Error | null = null
  for (const p of found) {
    try {
      const nodes = p.format === 'binary' ? parseParasolidBinary(p.data) : parseParasolid(p.data.toString('latin1'))
      const solid = solidFromNodes(nodes)
      if (!best || solid.faces.length > best.faces.length) best = solid
    } catch (err) {
      firstError ??= err as Error
    }
  }
  if (!best || !best.faces.length) {
    throw new Error(firstError?.message ?? `${path.basename(fileName)}: the solid in this file has no faces that can be read. Export it as STEP and upload that.`)
  }
  const program = cadProgram(buf) === 'NX' ? 'NX part file' : ext === '.sldprt' ? 'SolidWorks part file' : ext === '.par' || ext === '.psm' ? 'Solid Edge part file' : 'Parasolid file'
  return { ...best, unitNote: `${program}: the Parasolid solid inside it, in mm${best.unitNote.includes('bodies') ? best.unitNote.slice(best.unitNote.indexOf(' ·')) : ''}` }
}
