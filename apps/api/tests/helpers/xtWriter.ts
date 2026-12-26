// Writes a small Parasolid text file: a tube along Z, in metres like the real thing.

/**
 * A tube of outer radius R and bore radius r, from z = 0 to z = length (all in mm). `round` > 0 rounds the top outside
 * edge with a rolling-ball blend of that radius (a Parasolid blend surface, as NX writes fillets); `blendRange` writes
 * another radius into the blend than its edges have, to prove such a face is refused.
 */
export function xtTube(R: number, r: number, length: number, round = 0, blendRange = round): string {
  const out: string[] = []
  const seen = new Set<number>()
  let next = 1
  const id = () => next++
  /** The first node of a type says whether its fields differ from the base schema (255: they do not) */
  const node = (type: number, index: number, body: string, edits = '255 ') => {
    out.push(`${type} ${seen.has(type) ? '' : edits}${index} ${body}`)
    seen.add(type)
  }
  const m = (mm: number) => `${mm / 1000} `

  const shell = id()
  const faces = round ? [id(), id(), id(), id(), id()] : [id(), id(), id(), id()]        // outside, bore, bottom, top (, round)
  const rings = [[R, 0], [R, length - round], [r, 0], [r, length], ...(round ? [[R - round, length]] : [])]
  const circles = rings.map(([radius, z]) => ({ radius, z, edge: id(), curve: id(), fins: [id(), id()] }))
  const [outLow, outHigh, inLow, inHigh, topOuter] = circles
  const used = new Map<number, number>()
  const faceLoops = round
    ? [[outLow, outHigh], [inLow, inHigh], [outLow, inLow], [topOuter, inHigh], [outHigh, topOuter]]
    : [[outLow, outHigh], [inLow, inHigh], [outLow, inLow], [outHigh, inHigh]]

  node(13, shell, `1 0 0 0 ${faces[0]} 0 0 0 0 `)
  const faceSurfaces = faces.map(() => id())
  faces.forEach((face, i) => {
    const surface = faceSurfaces[i]
    const loops = faceLoops[i].map(() => id())
    // A face carries an added field here, to prove that a newer schema is followed
    node(14, face, `1 0 ?${faces[i + 1] ?? 0} 0 ${loops[0]} ${shell} ${surface} ${i === 1 ? '-' : '+'}0 0 0 0 0 7 `, '15 CCCCCCCCCCCCCCA5 extra0 0 1 dZ')
    faceLoops[i].forEach((circle, k) => {
      const which = used.get(circle.edge) ?? 0
      used.set(circle.edge, which + 1)
      const fin = circle.fins[which]
      node(15, loops[k], `1 0 ${fin} ${face} ${loops[k + 1] ?? 0} `)
      // A whole circle has no vertex: the fin follows itself
      node(17, fin, `0 ${loops[k]} ${fin} ${fin} 0 ${circle.fins[1 - which]} ${circle.edge} 0 0 ${which ? '-' : '+'}`)
    })
    if (i < 2) node(51, surface, `1 0 0 0 0 0 +0 0 0 0 0 1 ${m(i ? r : R)}1 0 0 `)
    else if (i < 4) node(50, surface, `1 0 0 0 0 0 +0 0 ${m(i === 2 ? 0 : length)}0 0 ${i === 2 ? -1 : 1} 1 0 0 `)
    else {
      // The round: a blend of the outside and the top, its ball centre on a circle (the spine) at the corner
      const spine = id()
      node(56, surface, `1 0 0 0 0 0 +R${faceSurfaces[0]} ${faceSurfaces[3]} ${spine} ${m(blendRange)}${m(blendRange)}0 0 0 0 0 0 `)
      node(31, spine, `1 0 0 0 0 0 +0 0 ${m(length - round)}0 0 1 1 0 0 ${m(R - round)}`)
    }
  })
  for (const c of circles) {
    node(16, c.edge, `1 0 ?${c.fins[0]} 0 0 ${c.curve} 0 0 0 `)
    node(31, c.curve, `1 0 0 0 0 0 +0 0 ${m(c.z)}0 0 1 1 0 0 ${m(c.radius)}`)
  }

  const header = '**ABCDEFGHIJKLMNOPQRSTUVWXYZ**\n**PARASOLID !"#$%**\n**PART1;\n**END_OF_HEADER***\n'
  const schema = 'SCH_2500176_25001_13006'
  const title = ' : TRANSMIT FILE created by modeller version 2500176'
  const data = `T${title.length}${title}${schema.length} ${schema}0 0 ${out.join('')}1 0 `
  // Real files break their lines anywhere, even inside a number
  return header + data.replace(/.{80}/g, '$&\n')
}
