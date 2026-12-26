// The STEP (ISO 10303-21) text into a table of entities. Shared by the solid reader (step.ts) and the product structure (stepAssembly.ts).
export class Ref { constructor(readonly id: number) {} }
export type Val = number | string | boolean | null | Ref | Val[]
/** `parts` is set for a complex instance, like a rational B-spline: each of its parts with its own arguments */
export interface Entity { type: string; args: Val[]; parts?: Record<string, Val[]> }

export function parseEntities(text: string): Map<number, Entity> {
  const out = new Map<number, Entity>()
  let i = text.indexOf('DATA;')
  if (i < 0) return out
  i += 5
  const n = text.length
  const wordRe = /[A-Za-z0-9_]*/y
  const numRe = /[-+]?\d+(\.\d*)?([Ee][-+]?\d+)?/y
  const space = () => {
    for (;;) {
      while (i < n && text.charCodeAt(i) <= 32) i++
      if (!text.startsWith('/*', i)) return
      const e = text.indexOf('*/', i + 2)
      i = e < 0 ? n : e + 2
    }
  }
  const word = () => { wordRe.lastIndex = i; const w = wordRe.exec(text)![0]; i += w.length; return w }
  const quoted = () => {
    let s = ''
    i++
    while (i < n) {
      if (text[i] === "'") {
        if (text[i + 1] === "'") { s += "'"; i += 2; continue }
        i++
        break
      }
      s += text[i++]
    }
    return s
  }
  const list = (depth: number): Val[] => {
    i++
    const items: Val[] = []
    while (i < n) {
      space()
      if (text[i] === ')') { i++; break }
      if (text[i] === ',') { i++; continue }
      items.push(value(depth + 1))
    }
    return items
  }
  const value = (depth: number): Val => {
    if (depth > 30) throw new Error('STEP file is nested too deeply')
    const c = text[i]
    if (c === "'") return quoted()
    if (c === '(') return list(depth)
    if (c === '#') { i++; return new Ref(Number(word())) }
    if (c === '$' || c === '*') { i++; return null }
    if (c === '.' || c === '"') {
      const e = text.indexOf(c, i + 1)
      const w = text.slice(i + 1, e < 0 ? n : e)
      i = e < 0 ? n : e + 1
      return w === 'T' ? true : w === 'F' ? false : w
    }
    numRe.lastIndex = i
    const m = numRe.exec(text)
    if (m) { i += m[0].length; return Number(m[0]) }
    const w = word()
    space()
    if (text[i] === '(') { const inner = list(depth); return inner.length === 1 ? inner[0] : inner }
    if (!w) i++
    return w
  }
  while (i < n) {
    space()
    if (text.startsWith('ENDSEC', i)) break
    if (text[i] !== '#') { i++; continue }
    i++
    const id = Number(word())
    space()
    if (text[i] !== '=') continue
    i++
    space()
    if (text[i] === '(') {
      // A complex instance: units and contexts (not part of the shape), and rational B-splines (kept, part by part)
      i++
      const parts: Record<string, Val[]> = {}
      while (i < n) {
        space()
        if (text[i] === ')') { i++; break }
        const w = word()
        if (!w) { i++; continue }
        space()
        if (text[i] === '(') parts[w] = list(0)
      }
      // … and the PMI's measures, geometric tolerances and sizes (stepPmi.ts)
      if (parts.B_SPLINE_SURFACE || parts.B_SPLINE_CURVE || parts.REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION || parts.REPRESENTATION_RELATIONSHIP
        || parts.MEASURE_WITH_UNIT || parts.GEOMETRIC_TOLERANCE || parts.DIMENSIONAL_SIZE) out.set(id, { type: 'COMPLEX', args: [], parts })
    }
    else {
      const type = word()
      space()
      if (text[i] === '(') out.set(id, { type, args: list(0) })
    }
    space()
    if (text[i] === ';') i++
  }
  return out
}
