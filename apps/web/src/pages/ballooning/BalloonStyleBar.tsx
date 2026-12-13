/**
 * Colour and size of the balloons: of all of them, or only the one picked. Kept with the other changes until Save,
 * and the ballooned drawing downloads the way it looks.
 */
import { useState } from 'react'
import { Minus, Plus } from 'lucide-react'
import { BALLOON_COLOR, BALLOON_COLORS, BALLOON_SIZE, BALLOON_SIZES, commonStyle, type BalloonStyle } from '@/lib/ballooning'

export function BalloonStyleBar({ rows, picked, onApply }: {
  rows: (BalloonStyle & { key: string })[]
  picked: (BalloonStyle & { key: string; balloonNo: string | null }) | null
  /** key = null: every balloon */
  onApply: (key: string | null, style: BalloonStyle) => void
}) {
  const [onlyPicked, setOnlyPicked] = useState(false)
  const one = onlyPicked ? picked : null
  const now = one ? { balloonColor: one.balloonColor ?? BALLOON_COLOR, balloonSize: one.balloonSize ?? BALLOON_SIZE } : commonStyle(rows)
  // "Only this one" with nothing picked must not change every balloon
  const off = onlyPicked && !picked
  const apply = (style: BalloonStyle) => onApply(one?.key ?? null, style)
  const resize = (by: number) => apply({ balloonSize: Math.min(BALLOON_SIZES.max, Math.max(BALLOON_SIZES.min, now.balloonSize + by)) })
  const scope = (only: boolean, label: string) => (
    <button type="button" aria-pressed={onlyPicked === only} onClick={() => setOnlyPicked(only)}
      className={`rounded px-2 py-0.5 ${onlyPicked === only ? 'bg-primary text-primary-foreground' : 'hover:bg-accent'}`}>{label}</button>
  )

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border px-3 py-1.5 text-xs">
      <div className="flex items-center gap-1">
        <span className="text-muted-foreground">Balloon style for</span>
        {scope(false, 'All')}
        {scope(true, picked ? `Only no. ${picked.balloonNo ?? '—'}` : 'Only one')}
      </div>
      {off ? <span className="text-muted-foreground">Click a balloon or a row first.</span> : (
        <>
          <div className="flex items-center gap-1">
            <span className="text-muted-foreground">Size</span>
            <button type="button" aria-label="Smaller balloons" disabled={now.balloonSize <= BALLOON_SIZES.min} onClick={() => resize(-BALLOON_SIZES.step)}
              className="rounded border p-1 hover:bg-accent disabled:opacity-40"><Minus className="h-3 w-3" /></button>
            <span className="w-10 text-center tabular-nums">{now.balloonSize}%</span>
            <button type="button" aria-label="Bigger balloons" disabled={now.balloonSize >= BALLOON_SIZES.max} onClick={() => resize(BALLOON_SIZES.step)}
              className="rounded border p-1 hover:bg-accent disabled:opacity-40"><Plus className="h-3 w-3" /></button>
          </div>
          <div className="flex items-center gap-1">
            <span className="text-muted-foreground">Colour</span>
            {BALLOON_COLORS.map(c => (
              <button key={c.value} type="button" title={c.name} aria-label={c.name} aria-pressed={now.balloonColor === c.value}
                onClick={() => apply({ balloonColor: c.value })} style={{ backgroundColor: c.value }}
                className={`h-5 w-5 rounded-full ${now.balloonColor === c.value ? 'ring-2 ring-ring ring-offset-1' : ''}`} />
            ))}
            <input type="color" title="Any other colour" aria-label="Any other colour" value={now.balloonColor}
              onChange={e => apply({ balloonColor: e.target.value })} className="h-6 w-8 cursor-pointer rounded border bg-background p-0.5" />
          </div>
        </>
      )}
    </div>
  )
}
