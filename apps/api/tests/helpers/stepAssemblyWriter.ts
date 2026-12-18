// Builds a STEP assembly file out of part files written by stepWriter.ts: products, usage occurrences and the
// placements (CONTEXT_DEPENDENT_SHAPE_REPRESENTATION + ITEM_DEFINED_TRANSFORMATION) the way CAD programs write them.
type P = [number, number, number]
export interface At { o: P; z?: P; x?: P }
export interface AsmNode { name: string; /** A whole STEP file of one part */ text?: string; at?: At; children?: AsmNode[] }

/** Rotation about Z by `deg` plus a move: the placement frame is the part's axes seen from the assembly */
export const placedAt = (o: P, deg = 0): At => {
  const a = deg * Math.PI / 180
  return { o, z: [0, 0, 1], x: [Math.cos(a), Math.sin(a), 0] }
}

export function stepAssembly(root: AsmNode, opts: { swap?: boolean } = {}): string {
  const lines: string[] = []
  const add = (s: string) => { lines.push(`#${lines.length + 1}=${s};`); return `#${lines.length}` }
  const n = (v: number) => (Number.isInteger(v) ? `${v}.` : String(v))
  const axis = (at: At) => add(`AXIS2_PLACEMENT_3D('',${add(`CARTESIAN_POINT('',(${at.o.map(n).join(',')}))`)},${add(`DIRECTION('',(${(at.z ?? [0, 0, 1]).map(n).join(',')}))`)},${add(`DIRECTION('',(${(at.x ?? [1, 0, 0]).map(n).join(',')}))`)})`)
  const ctx = add("REPRESENTATION_CONTEXT('','')")
  const dctx = add("PRODUCT_DEFINITION_CONTEXT('part definition',#0,'design')")

  /** Copies the part's own entities in, shifted; returns the id of its solid */
  const embed = (text: string): string => {
    const body = text.slice(text.indexOf('DATA;') + 5, text.indexOf('ENDSEC;', text.indexOf('DATA;')))
    const offset = lines.length
    let solid = ''
    for (const raw of body.split('\n')) {
      const m = /^#(\d+)=(.*);$/.exec(raw.trim())
      if (!m || m[2].startsWith('(')) continue
      const shifted = m[2].replace(/#(\d+)/g, (_, d) => `#${Number(d) + offset}`)
      lines.push(`#${Number(m[1]) + offset}=${shifted};`)
      if (shifted.startsWith('MANIFOLD_SOLID_BREP')) solid = `#${Number(m[1]) + offset}`
    }
    // Part files number their lines 1..k, so the offset keeps the table dense
    return solid
  }

  const make = (node: AsmNode): { pd: string; rep: string; origin: string; items: string[] } => {
    const product = add(`PRODUCT('${node.name}','${node.name}','',())`)
    const pdf = add(`PRODUCT_DEFINITION_FORMATION('','',${product})`)
    const pd = add(`PRODUCT_DEFINITION('design','',${pdf},${dctx})`)
    const pds = add(`PRODUCT_DEFINITION_SHAPE('','',${pd})`)
    const origin = axis({ o: [0, 0, 0] })
    const items = [origin]
    if (node.text) items.push(embed(node.text))
    const rec = { pd, rep: '', origin, items }
    // The representation is written last, once the placements of the children are among its items
    const kids = (node.children ?? []).map((c) => {
      const k = make(c)
      const nauo = add(`NEXT_ASSEMBLY_USAGE_OCCURRENCE('${c.name}-1','${c.name}','',${pd},${k.pd},$)`)
      const usage = add(`PRODUCT_DEFINITION_SHAPE('','',${nauo})`)
      const at = c.at ?? { o: [0, 0, 0] as P }
      const place = axis(at)
      items.push(place)
      return { k, usage, place }
    })
    rec.rep = add(`SHAPE_REPRESENTATION('${node.name}',(${items.join(',')}),${ctx})`)
    add(`SHAPE_DEFINITION_REPRESENTATION(${pds},${rec.rep})`)
    for (const { k, usage, place } of kids) {
      const [r1, r2, i1, i2] = opts.swap ? [rec.rep, k.rep, place, k.origin] : [k.rep, rec.rep, k.origin, place]
      const itd = add(`ITEM_DEFINED_TRANSFORMATION('','',${i1},${i2})`)
      const rel = add(`(REPRESENTATION_RELATIONSHIP('','',${r1},${r2}) REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(${itd}) SHAPE_REPRESENTATION_RELATIONSHIP())`)
      add(`CONTEXT_DEPENDENT_SHAPE_REPRESENTATION(${rel},${usage})`)
    }
    return rec
  }
  make(root)
  add('(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.))')
  return `ISO-10303-21;\nHEADER;\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN'));\nENDSEC;\nDATA;\n${lines.join('\n')}\nENDSEC;\nEND-ISO-10303-21;\n`
}
