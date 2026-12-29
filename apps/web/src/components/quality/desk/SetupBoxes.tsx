import { PieceBoxes, BoxLegend, type Box, type PieceMenuEntry } from './PieceBoxes'
import { SETUP_LEGEND } from './types'
import type { DeskPiece, Setup } from './types'

/**
 * A batch setup by setup (job card by job card): under each setup, every piece as a box coloured by what happened to it
 * at that setup. Click a box to open the piece at that setup; while selecting, ticking boxes picks the pieces of ONE setup
 * to change together.
 */
export function SetupBoxes({ setups, pieces, selecting, selected, onOpen, onToggle, showAhead, menu }: {
  setups: Setup[]; pieces: DeskPiece[]; selecting: boolean
  /** Also show a piece under setups it has not reached yet */
  showAhead: boolean
  /** The setup being picked in, and the ticked pieces of it */
  selected: { setupId: string; ids: Set<string> } | null
  onOpen: (piece: DeskPiece, setup: Setup) => void; onToggle: (piece: DeskPiece, setup: Setup) => void
  /** The right-click menu of a piece at a setup */
  menu?: (piece: DeskPiece, setup: Setup) => PieceMenuEntry[]
}) {
  const byId = new Map(pieces.map((p) => [p.id, p]))
  // A piece is at the first setup it has not finished; it is shown there and under the setups it already went through
  const reach = new Map(pieces.map((p) => {
    const i = setups.findIndex((s) => p.cells[s.id] && p.cells[s.id].status !== 'OK')
    return [p.id, i < 0 ? setups.length - 1 : i] as const
  }))
  return (
    <div className="space-y-4">
      {setups.map((s) => {
        const idx = setups.indexOf(s)
        const here = pieces.filter((p) => p.cells[s.id] && (showAhead || (reach.get(p.id) ?? 0) >= idx))
        const ahead = pieces.filter((p) => p.cells[s.id]).length - here.length
        const boxes: Box[] = here.map((p) => {
          const c = p.cells[s.id]
          return {
            id: p.id, label: p.pieceNo, tone: c.status, flag: c.opNg + c.qcNg > 0,
            sub: c.qcNg ? `QC ${c.qcNg} NG` : c.opNg ? `Op ${c.opNg} NG` : c.edits ? 'edited' : '',
            title: `${p.serialNo} · ${c.status}${c.edits ? ' · a reading was corrected' : ''}`,
          }
        })
        const mine = selected?.setupId === s.id ? selected.ids : new Set<string>()
        return (
          <section key={s.id} className="space-y-2 rounded-lg border p-4" aria-label={`Setup ${s.sequence} ${s.name}`}>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h3 className="text-sm font-semibold">{s.sequence} · {s.name}{s.isExternal ? ' (outside)' : ''}</h3>
              <span className="flex flex-wrap gap-x-3 text-xs tabular-nums text-muted-foreground">
                <span>{s.counts.ok}/{pieces.length} OK</span>
                {s.counts.inProcess > 0 && <span>{s.counts.inProcess} working</span>}
                {s.counts.queued > 0 && <span>{s.counts.queued} waiting</span>}
                {s.counts.rework > 0 && <span className="font-semibold text-foreground">{s.counts.rework} rework</span>}
                {s.counts.rejected > 0 && <span className="font-semibold text-destructive">{s.counts.rejected} rejected</span>}
                {s.counts.atVendor > 0 && <span>{s.counts.atVendor} at vendor</span>}
              </span>
              {ahead > 0 && <span className="text-xs text-muted-foreground">{ahead} not here yet</span>}
              {selecting && mine.size > 0 && <span className="ml-auto text-xs font-medium">{mine.size} ticked here</span>}
            </div>
            {boxes.length
              ? <PieceBoxes
                items={boxes} selecting={selecting} selected={mine} size="sm"
                onOpen={(id) => { const p = byId.get(id); if (p) onOpen(p, s) }}
                onToggle={(id) => { const p = byId.get(id); if (p) onToggle(p, s) }}
                menu={menu ? (id) => { const p = byId.get(id); return p ? menu(p, s) : [] } : undefined}
              />
              : <p className="text-sm text-muted-foreground">No pieces at this setup</p>}
          </section>
        )
      })}
      <BoxLegend items={SETUP_LEGEND} />
    </div>
  )
}
