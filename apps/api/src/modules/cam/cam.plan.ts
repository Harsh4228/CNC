// The machining steps of a routing, made from the item's 3D model: one step per lathe clamping and per VMC side,
// each with its program, the tools the program calls and the time the program takes.
import { generate, itemModelRevision } from './cam.service'
import { defaultGenerateInput } from './cam.defaults'

export interface CamStepTool {
  position: string; existingToolCode: null; existingInsertCode: null; name: string
  toolType: 'TURNING_INSERT' | 'GROOVING' | 'THREADING' | 'BORING_BAR' | 'DRILL' | 'CENTER_DRILL' | 'TAP' | 'END_MILL' | 'FACE_MILL' | 'OTHER'
  specification: null; insertGrade: null; quantity: 1; expectedLifePieces: null; cuttingSpeedMmin: null; feedMmRev: null
}
export interface CamStep {
  kind: 'LATHE' | 'VMC'
  name: string
  program: { ref: string; code: string; controller: 'FANUC' | 'SIEMENS'; minutes: number }
  tools: CamStepTool[]
  notes: string[]
  setupTimeMin: number
}
export interface CamPlan { revId: string; drawingNo: string; unitNote: string; steps: CamStep[]; warnings: string[] }

const tool = (position: string, name: string, toolType: CamStepTool['toolType']): CamStepTool => ({
  position, existingToolCode: null, existingInsertCode: null, name, toolType, specification: null, insertGrade: null,
  quantity: 1, expectedLifePieces: null, cuttingSpeedMmin: null, feedMmRev: null,
})

/** The tools a lathe program calls: each T word, named by the comment block it opens */
export function latheTools(code: string): CamStepTool[] {
  const found = new Map<string, { position: string; titles: string[]; type: CamStepTool['toolType'] }>()
  let title = ''
  for (const raw of code.split('\n')) {
    const line = raw.trim()
    const comment = /^\((.+)\)$/.exec(line)
    if (comment && !/^(STOCK|Z0|Z IS|PI|O\d)/i.test(comment[1])) title = comment[1]
    const t = /^T(\d{4})$/.exec(line)
    if (!t) continue
    const upper = title.toUpperCase()
    const type: CamStepTool['toolType'] = /THREAD/.test(upper) ? 'THREADING' : /GROOVE/.test(upper) ? 'GROOVING' : /BORE/.test(upper) ? 'BORING_BAR' : 'TURNING_INSERT'
    const entry = found.get(`${line}${type}`) ?? { position: line, titles: [], type }
    if (title && !entry.titles.includes(title)) entry.titles.push(title)
    found.set(`${line}${type}`, entry)
  }
  const say = (t: string) => t.toLowerCase().replace(/^./, c => c.toUpperCase())
  return [...found.values()].map(e => tool(e.position, `${e.titles.map(say).join(' / ') || 'Turning tool'} (${e.position})`, e.type))
}

/** The tools a VMC program lists, "T2 DRILL 6.35" → T2, DRILL 6.35 */
export function millTools(list: string[]): CamStepTool[] {
  return list.map((entry) => {
    const [position, ...rest] = entry.split(' ')
    const name = rest.join(' ')
    const type: CamStepTool['toolType'] = /SPOT/.test(name) ? 'CENTER_DRILL' : /TAP/.test(name) ? 'TAP' : /FACE MILL/.test(name) ? 'FACE_MILL' : /END MILL/.test(name) ? 'END_MILL' : /DRILL/.test(name) ? 'DRILL' : 'OTHER'
    return tool(position, name.toLowerCase().replace(/^./, c => c.toUpperCase()), type)
  })
}

/** Setting up and proving the first piece, by kind of clamping: a standard allowance, the engineer adjusts it */
const SETUP_MIN = { LATHE: 30, VMC: 40, ROTARY: 50 }

export async function camPlanForItem(itemId: string): Promise<CamPlan | null> {
  const found = await itemModelRevision(itemId)
  if (!found) return null
  const made = await generate(found.revId, defaultGenerateInput())
  const steps: CamStep[] = []
  made.setups.forEach((s, i) => steps.push({
    kind: 'LATHE', name: `CNC turning – setup ${steps.length + 1} (end ${s.end})`,
    program: { ref: `${found.drawingNo}-T${i + 1}`.slice(0, 100), code: s.code, controller: 'FANUC', minutes: s.minutes },
    tools: latheTools(s.code), notes: s.notes, setupTimeMin: SETUP_MIN.LATHE,
  }))
  for (const d of made.drill) {
    if (!d.holes && !d.tools.length) continue
    const label = d.side === 'R' ? '4th axis (radial holes)' : `side ${d.side}`
    steps.push({
      kind: 'VMC', name: `VMC – setup ${steps.filter(x => x.kind === 'VMC').length + 1} (${label})`,
      program: { ref: `${found.drawingNo}-V${d.side}`.slice(0, 100), code: d.code, controller: 'SIEMENS', minutes: d.minutes },
      tools: millTools(d.tools), notes: d.notes, setupTimeMin: d.side === 'R' ? SETUP_MIN.ROTARY : SETUP_MIN.VMC,
    })
  }
  return { revId: found.revId, drawingNo: found.drawingNo, unitNote: made.part.unitNote, steps, warnings: made.part.warnings }
}
