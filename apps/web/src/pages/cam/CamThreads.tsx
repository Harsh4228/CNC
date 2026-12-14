/** Which turned diameters are threads. The model does not say, so the person reads it off the drawing. */
import { Input } from '@/components/ui/input'
import type { CamDiameter } from '@/lib/api'
import type { CamSettings, CamThread } from '@/lib/camSettings'

/** A bore is usually modelled at the core size: the thread is then about 1.08 pitches bigger */
const defaultSize = (d: CamDiameter, pitch: number) => d.internal ? Math.round((d.dia + 1.0825 * pitch) * 10) / 10 : d.dia

export function CamThreads({ diameters, settings, onChange }: { diameters: CamDiameter[]; settings: CamSettings; onChange: (s: CamSettings) => void }) {
  const threads = settings.lathe.threads
  const set = (d: CamDiameter, patch: Partial<CamThread> | null) => {
    const same = (t: CamThread) => t.dia === d.dia && t.internal === d.internal
    const rest = threads.filter(t => !same(t))
    const old = threads.find(same) ?? { dia: d.dia, internal: d.internal, pitch: 0, major: 0 }
    onChange({ ...settings, lathe: { ...settings.lathe, threads: patch ? [...rest, { ...old, ...patch }] : rest } })
  }
  // One row per diameter: a size that comes twice cannot be told apart, so it cannot be threaded here
  const rows = diameters.filter((d, i) => diameters.findIndex(o => o.dia === d.dia && o.internal === d.internal) === i)
    .map(d => ({ ...d, places: diameters.filter(o => o.dia === d.dia && o.internal === d.internal).length }))
  return (
    <div className="space-y-2 text-sm">
      <p>Type the pitch on a diameter that is threaded (from the drawing), then press <b>Make code</b> again. Leave it empty for a plain diameter.</p>
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-1">Diameter in the model</th><th>Length</th><th>Pitch (mm)</th><th>Thread size Ø</th></tr></thead>
          <tbody>
            {rows.map(d => {
              const thread = threads.find(t => t.dia === d.dia && t.internal === d.internal)
              return (
                <tr key={`${d.internal}-${d.dia}`} className="border-b">
                  <td className="py-1">{d.internal ? 'Bore' : 'Outside'} Ø{d.dia}</td>
                  <td>{d.places > 1 ? `${d.places} places` : d.length}</td>
                  <td>
                    <Input type="number" inputMode="decimal" step="any" className="h-9 w-24" aria-label={`Pitch on Ø${d.dia}`} defaultValue={thread?.pitch} disabled={d.places > 1}
                      onChange={e => { const pitch = Number(e.target.value); set(d, pitch > 0 ? { pitch, major: defaultSize(d, pitch) } : null) }} />
                  </td>
                  <td>
                    {thread && (
                      <Input key={thread.pitch} type="number" inputMode="decimal" step="any" className="h-9 w-28" aria-label={`Thread size on Ø${d.dia}`} defaultValue={thread.major}
                        onChange={e => { const major = Number(e.target.value); if (major > 0) set(d, { major }) }} />
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
