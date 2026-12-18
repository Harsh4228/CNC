// Maps a builder example of the reference collection onto the lathe options' M-code boxes (live tool, C axis, part catcher).
// Only codes the published list actually gave are mapped: an empty result field means "not found", never a guess.
import type { CamBuilderExample } from './api'
import type { CamLive, CamPartOff } from './camSettings'

export interface PresetPatch { live: Partial<CamLive>; partOff: Partial<CamPartOff>; filled: { label: string; code: string }[] }

export function presetPatch(ex: CamBuilderExample): PresetPatch {
  const c = ex.codes
  const live: Partial<CamLive> = {}
  const partOff: Partial<CamPartOff> = {}
  const filled: PresetPatch['filled'] = []
  const set = <T extends object>(target: T, key: keyof T, label: string, code: string | undefined) => {
    if (!code) return
    ;(target as Record<string, unknown>)[key as string] = code
    filled.push({ label, code })
  }
  set(live, 'spindleOn', 'Live tool on', c.liveOn)
  set(live, 'spindleOff', 'Live tool stop', c.liveOff)
  set(live, 'driveOn', 'Engage live tool / C axis', c.driveOn)
  set(live, 'driveOff', 'Release live tool / C axis', c.driveOff)
  set(live, 'cClamp', 'C axis clamp', c.cClamp)
  set(live, 'cUnclamp', 'C axis release', c.cUnclamp)
  set(partOff, 'catcherOut', 'Part catcher out', c.catcherOut)
  set(partOff, 'catcherIn', 'Part catcher back', c.catcherIn)
  return { live, partOff, filled }
}
