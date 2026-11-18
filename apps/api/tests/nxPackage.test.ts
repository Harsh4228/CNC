import { describe, expect, it } from 'bun:test'
import zlib from 'zlib'
import { makeZip, crc32 } from '../src/utils/zip'
import { nxJournal } from '../src/modules/engineering/nxPackage'

/** Reads the entries back from a zip made by makeZip (local headers only) */
function readZip(buf: Buffer): Record<string, Buffer> {
  const out: Record<string, Buffer> = {}
  let p = 0
  while (buf.readUInt32LE(p) === 0x04034b50) {
    const method = buf.readUInt16LE(p + 8), crc = buf.readUInt32LE(p + 14), size = buf.readUInt32LE(p + 18)
    const nameLen = buf.readUInt16LE(p + 26), extra = buf.readUInt16LE(p + 28)
    const name = buf.subarray(p + 30, p + 30 + nameLen).toString('utf8')
    const body = buf.subarray(p + 30 + nameLen + extra, p + 30 + nameLen + extra + size)
    const data = method === 8 ? zlib.inflateRawSync(body) : Buffer.from(body)
    expect(crc32(data)).toBe(crc)
    out[name] = data
    p += 30 + nameLen + extra + size
  }
  expect(buf.readUInt32LE(buf.length - 22)).toBe(0x06054b50)
  return out
}

describe('NX package', () => {
  it('zip: entries come back byte for byte (deflated and stored)', () => {
    const big = 'G01 X10. Y20. F300\n'.repeat(500)
    const bin = Buffer.from([0, 1, 2, 3, 250, 255])
    const files = readZip(makeZip([{ name: 'O1234.nc', data: big }, { name: 'part.stp', data: bin }, { name: 'tools.csv', data: 'ä,Ø10' }]))
    expect(files['O1234.nc'].toString()).toBe(big)
    expect([...files['part.stp']]).toEqual([...bin])
    expect(files['tools.csv'].toString('utf8')).toBe('ä,Ø10')
  })

  it('journal: data is embedded so quotes and backslashes survive', () => {
    const data = { packageVersion: '1.0', item: { code: "VB-40's", name: 'Body \\ """' }, setups: [], tools: [] }
    const py = nxJournal(data)
    const m = /json\.loads\(r'''([\s\S]*?)'''\)/.exec(py)
    expect(m).not.toBeNull()
    // What Python's json.loads(r'''…''') would read
    expect(JSON.parse(m![1])).toEqual(data)
    expect(m![1]).not.toContain("'''")
  })
})
