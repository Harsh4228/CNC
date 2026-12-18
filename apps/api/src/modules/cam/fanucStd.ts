// "Fanuc standard (from public sources)" program style for Fanuc MILLING programs.
// It changes only layout and safety lines of the finished text (never a cutting move) and every change is one rule in
// reference/fanucMill.ts with its source. It is OFF by default (style FANUC_STD must be chosen) and writing it twice gives the same text.
import { z } from 'zod'

export const fanucStdSchema = z.object({
  returnWord: z.enum(['G28', 'G30']),
  endReturn: z.enum(['Z', 'Z_THEN_XY']),
  cancelG49: z.boolean(),
  keepStopBeforeEnd: z.boolean(),
})
export type FanucStdOptions = z.infer<typeof fanucStdSchema>

export const DEFAULT_FANUC_STD: FanucStdOptions = { returnWord: 'G28', endReturn: 'Z_THEN_XY', cancelG49: true, keepStopBeforeEnd: false }

/** Rule ids (reference/fanucMill.ts) of the lines this style wrote in one program: every written line has a recorded source */
export interface FanucStdResult { code: string; rules: string[] }

export function applyFanucStandard(code: string, options?: Partial<FanucStdOptions>): FanucStdResult {
  const o: FanucStdOptions = { ...DEFAULT_FANUC_STD, ...options }
  const eol = code.includes('\r\n') ? '\r\n' : '\n'
  const lines = code.split(/\r?\n/)
  // Only Fanuc milling text (opens with a percent sign) is touched
  if (lines.find(l => l.trim() !== '')?.trim() !== '%') return { code, rules: [] }
  const used = new Set<string>()
  const out: string[] = []
  const word = (n: 'Z' | 'XY') => o.returnWord === 'G30' ? `G91 G30 P2 ${n === 'Z' ? 'Z0.' : 'X0. Y0.'}` : `G91 G28 ${n === 'Z' ? 'Z0.' : 'X0. Y0.'}`
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    if (l === 'G21 G17 G40 G49 G80 G90 G94') { out.push('G17 G21 G40 G49 G80 G90 G94'); used.add('safe-start'); continue }
    // Position line (and the speed line after it)
    const pos = /^(G\d{2}) G00 (X\S+ Y\S+)$/.exec(l)
    if (pos && /^T\d+ M06$/.test(out[out.length - 1] ?? '') ) {
      const sp = /^S(\d+) M03$/.exec(lines[i + 1] ?? '')
      out.push(`G90 ${pos[1]} G00 ${pos[2]}${sp ? ` S${sp[1]} M03` : ''}`)
      if (sp) i++
      used.add('position-line')
      continue
    }
    const g43 = /^G43 Z(\S+) H(\d+) M08$/.exec(l)
    if (g43) { out.push(`G43 H${g43[2]} Z${g43[1]} M08`); used.add('length-offset'); continue }
    if (/^G91 G28 Z0\.$/.test(l) && lines[i - 1]?.trim() === 'M05') {
      const last = lines[i + 1] === 'G90' && lines[i + 2] === 'M01' && lines[i + 3] === 'M30'
      if (o.cancelG49 && out[out.length - 1] !== 'G49') { out.push('G49'); used.add('cancel-g49') }
      out.push(word('Z')); used.add('return-g28-g30')
      if (last) {
        if (o.endReturn === 'Z_THEN_XY') { out.push(word('XY')); used.add('return-xy') }
        out.push('G90')
        if (o.keepStopBeforeEnd) out.push('M01')
        else used.add('no-stop-before-end')
        i += 2
      }
      continue
    }
    out.push(l)
  }
  return { code: out.join(eol), rules: [...used] }
}
