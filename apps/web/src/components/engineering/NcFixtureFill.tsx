// Fill the simulator's chuck, jaw, vice and holder sizes from a fixture of the CAM fixture library.
// Sizes the fixture does not have stay the assumption already on screen, and the notes say which.
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { camFixtureApi, type CamFixture } from '@/lib/api'
import { taperSpec } from '@/lib/holderTaper'
import { fixtureToSettings, holderToToolDims } from '@/lib/fixturePresets'
import type { FixtureSettings, ToolDims } from '@/lib/ncSimStock'
import type { ToolSettings } from './NcStockPanel'

interface Props {
  /** Lathe or 4th axis: chuck and soft jaws. Milling: vice. */
  lathelike: boolean
  fixtures: FixtureSettings
  onFixtures: (f: FixtureSettings) => void
  tool?: ToolSettings
  onTool?: (t: ToolSettings) => void
  partThicknessMm?: number
}

export default function NcFixtureFill({ lathelike, fixtures, onFixtures, tool, onTool, partThicknessMm }: Props) {
  const [notes, setNotes] = useState<string[]>([])
  const list = useQuery({ queryKey: ['cam-fixtures', 'sim'], queryFn: () => camFixtureApi.list(), staleTime: 60_000 })
  const kinds: string[] = lathelike ? ['CHUCK', 'SOFT_JAWS'] : ['VICE']
  const fixturesOf = (list.data ?? []).filter((x: CamFixture) => kinds.includes(x.kind))
  const holders = (list.data ?? []).filter((x: CamFixture) => x.kind === 'HOLDER')

  const pickFixture = (id: string) => {
    const fx = fixturesOf.find((x: CamFixture) => x.id === id)
    if (!fx) return
    const r = fixtureToSettings(fx, fixtures, partThicknessMm)
    onFixtures({ ...r.value, on: true })
    setNotes(r.notes)
  }
  const pickHolder = (id: string) => {
    const fx = holders.find((x: CamFixture) => x.id === id)
    if (!fx || !tool || !onTool) return
    const base = { holderDia: tool.holderDia, holderLen: tool.holderLen } as unknown as ToolDims
    const r = holderToToolDims(fx, base)
    const v = r.value as unknown as { holderDia: number; holderLen: number }
    const spec = taperSpec(fx.taper)
    onTool({ ...tool, holderDia: v.holderDia, holderLen: v.holderLen, holderTaper: spec ? (fx.taper ?? undefined) : undefined })
    setNotes(spec ? [...r.notes, `Drawn with a ${spec.family === 'ISO' ? 'DIN 69871' : spec.family}${spec.size} flange and taper above the holder. The flange thickness is a drawing aid; the clearance check uses the holder body only.`] : r.notes)
  }
  const sel = 'mt-1 h-8 w-full rounded-md border bg-background px-2 text-xs'
  return (
    <div className="space-y-1">
      <label className="block text-xs">
        <span>{lathelike ? 'Chuck or soft jaws from the library' : 'Vice from the library'}</span>
        <select aria-label="Fixture from the library" className={sel} value="" disabled={list.isLoading} onChange={e => pickFixture(e.target.value)}>
          <option value="">{list.isLoading ? 'Loading…' : fixturesOf.length ? 'Pick one to fill the sizes' : 'None in the library yet'}</option>
          {fixturesOf.map((x: CamFixture) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
      </label>
      {!lathelike && tool && onTool && (
        <label className="block text-xs">
          <span>Tool holder from the library</span>
          <select aria-label="Holder from the library" className={sel} value="" disabled={list.isLoading} onChange={e => pickHolder(e.target.value)}>
            <option value="">{holders.length ? 'Pick one to fill the holder' : 'No holders in the library yet'}</option>
            {holders.map((x: CamFixture) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </label>
      )}
      {list.isError && <p className="text-xs text-red-700">The fixture library could not be loaded. Type the sizes below.</p>}
      {notes.length > 0 && <ul className="list-disc pl-4 text-[11px] text-muted-foreground">{notes.map(n => <li key={n} className="break-words">{n}</li>)}</ul>}
    </div>
  )
}
