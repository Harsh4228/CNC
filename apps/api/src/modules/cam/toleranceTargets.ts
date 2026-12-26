// What the lathe code aims at for each diameter of the model: the middle of the drawing's tolerance, else of the one the
// model's PMI gives (STEP AP242, stepPmi.ts). Pure: cam.service.ts reads the drawing and the model.
import { rAt, round3, type PartFeatures } from './features'
import { diaKey, type Targets } from './lathe'
import { pmiTargets, type StepPmi } from './stepPmi'

/** The model's true diameters: straight pieces of the profile, outside and bore */
export function straightDias(part: PartFeatures) {
  return [false, true].flatMap(bore => [...new Set((bore ? part.inner : part.outer)
    .filter(p => !p.seg.arc && Math.abs(rAt(p.seg, p.z1) - rAt(p.seg, p.z2)) < 0.001)
    .map(p => round3(2 * rAt(p.seg, p.z1))))].map(dia => ({ dia, bore })))
}

export type Matched = { dia: number; aim: number; balloonNo: string | null; name: string; bore: boolean; from: 'DRAWING' | 'MODEL' }

/**
 * What the lathe code aims at for each diameter: the drawing's tolerance, else the tolerance the model's PMI gives (STEP
 * AP242). Where both give one and they differ, the drawing's is used and the difference is said.
 */
export function toleranceTargets(part: PartFeatures, drawing: { matched: Matched[]; drawing: string } | null, pmi: StepPmi | null) {
  const dias = straightDias(part)
  const fromModel = pmi ? pmiTargets(pmi, dias) : []
  const notes: string[] = []
  const matched: Matched[] = [...(drawing?.matched ?? [])]
  for (const t of fromModel) {
    const d = matched.find(m => m.dia === t.dia && m.bore === t.bore)
    if (!d) { matched.push({ dia: t.dia, aim: t.aim, balloonNo: null, name: t.name, bore: t.bore, from: 'MODEL' }); continue }
    if (Math.abs(d.aim - t.aim) > 0.001) {
      notes.push(`${t.bore ? 'Bore' : 'Outside'} Ø${t.dia}: the drawing${d.balloonNo ? ` (balloon ${d.balloonNo})` : ''} aims at Ø${d.aim}, the model's PMI ${t.name.replace(' (model PMI)', '')} at Ø${t.aim}. The drawing's is used: check which is right.`)
    }
  }
  if (!drawing && !matched.length) return null
  const targets: Targets = { outer: new Map(), inner: new Map() }
  for (const m of matched) (m.bore ? targets.inner : targets.outer).set(diaKey(m.dia), m.aim)
  const unmatched = dias.filter(x => !matched.some(m => m.dia === x.dia && m.bore === x.bore))
  const source = [drawing?.drawing, fromModel.length ? "the model's PMI" : null].filter(Boolean).join(' and ')
  return { targets, matched, unmatched, drawing: source, notes }
}

