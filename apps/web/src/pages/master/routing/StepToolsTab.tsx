import { Fragment, useState } from 'react'
import { ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { pocketNumber, pocketPosition } from '@/lib/stepTime'
import { insertCostPerPiece, insertLabel, masterLifePcs, toolCostPerPiece, toolLineCostPerPiece } from '@/lib/toolCost'
import { cn, formatCurrency } from '@/lib/utils'
import { toolLifeState } from '@/lib/toolLife'
import type { CuttingInsert, OperationTool, RoutingOperation, Tool } from '@/types'
import { SearchPicker } from './SearchPicker'
import { useActiveMachines } from '@/components/production/board/pickers'

/** Pockets offered when no machine of the step's type has its "Tool pockets" set */
const MAX_POCKETS = 18
const blank = (v: unknown) => v === null || v === undefined || v === ''

/** Pockets offered on this step: what was chosen, but never fewer than the highest pocket in use. */
export const pocketsOf = (op: Pick<RoutingOperation, 'pocketCount'>, tools: OperationTool[]) =>
  Math.max(Number(op.pocketCount) || 4, ...tools.map((t) => pocketNumber(t.toolPosition) ?? 0))

/** The insert as priced on this step: the price typed on the line, else the master's */
const priced = (line: OperationTool, tool?: Tool, insert?: CuttingInsert) => ({
  tool,
  insert: insert && { ...insert, pricePerInsert: blank(line.insertPrice) ? insert.pricePerInsert : Number(line.insertPrice) } as CuttingInsert,
})

/** The tool's ₹ per piece from its master: price ÷ life, when the life is a piece count (not hours); holder = 0 */
const masterToolPerPiece = (tool?: Tool): number | null => {
  if (!tool) return null
  if (tool.isConsumable === false) return 0
  return toolCostPerPiece(tool.costPerUnit, masterLifePcs(tool), 1)
}

/** The sum shown under a line, so nobody has to trust a number they cannot check. */
const costText = (line: OperationTool, tool?: Tool, insert?: CuttingInsert): string | null => {
  if (!blank(line.costPerPiece)) return `Typed ${formatCurrency(Number(line.costPerPiece))} / pc`
  // Both shown, tool and insert, each with its sum, then the line's total per piece
  const parts: string[] = []
  let total = 0
  let complete = true
  const qty = Math.max(Number(line.quantity) || 1, 1)
  if (tool) {
    if (!blank(line.toolPrice)) {
      // Typed on this setup: the tool's cost per piece, as it is
      const cost = Number(line.toolPrice) * qty
      total += cost
      parts.push(`Tool ${formatCurrency(cost)} / pc (typed for this setup)`)
    } else if (tool.isConsumable !== false) {
      const life = (insert ? null : line.expectedLifePieces) || masterLifePcs(tool)
      const cost = toolCostPerPiece(tool.costPerUnit, life, line.quantity)
      if (cost === null) { complete = false; parts.push(`Tool: type its ₹ / pc here, or give it a price and a life in pieces in the tool master`) }
      else { total += cost; parts.push(`Tool ${formatCurrency(Number(tool.costPerUnit))} ÷ ${Number(life)} pcs life = ${formatCurrency(cost)}`) }
    } else {
      parts.push(`Tool holder ${formatCurrency(0)} (type its ₹ / pc here to charge it)`)
    }
  }
  if (insert) {
    const pcs = line.expectedLifePieces || insert.piecesPerEdge
    const perTool = Math.max(Number(tool?.insertPockets) || 1, 1)
    const cost = insertCostPerPiece(insert.pricePerInsert, insert.cuttingEdges, pcs, line.quantity, perTool)
    if (cost === null) { complete = false; parts.push('Insert: enter the pieces per corner') }
    else { total += cost; parts.push(`Insert ${formatCurrency(Number(insert.pricePerInsert))} ÷ ${insert.cuttingEdges} corner${insert.cuttingEdges === 1 ? '' : 's'} ÷ ${pcs} pcs${perTool > 1 ? ` × ${perTool} inserts` : ''} = ${formatCurrency(cost)}`) }
  }
  if (!parts.length) return null
  return parts.join('  +  ') + (complete && parts.length > 1 ? `  →  ${formatCurrency(total)} / pc` : '')
}

/** ₹ per tool / insert on this step, beside its picker: shows the master price; typing sets this step's own price.
 *  Emptying the box while typing stays empty; leaving it empty goes back to the master price. */
function PriceInput({ label, value, master, what, disabled, editClass, onChange }: {
  label: string; value: unknown; master: unknown; what: 'pc' | 'insert'; disabled: boolean; editClass: string; onChange: (v: string | null) => void
}) {
  const own = !blank(value)
  const shown = own ? String(value) : blank(master) ? '' : String(Number(master))
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <div className="flex shrink-0 items-center gap-1" title={own ? `This setup's price (master ${blank(master) ? 'none' : `₹${Number(master)}`})` : 'From the master — type to change it for this setup'}>
      <span className="whitespace-nowrap text-xs text-muted-foreground">₹ / {what}</span>
      <Input type="number" min="0" step="0.01" aria-label={label} disabled={disabled}
        className={cn(`h-9 w-24 text-sm tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none ${editClass}`, own && 'border-amber-400')}
        value={draft ?? shown}
        placeholder={`per ${what}`}
        onChange={(e) => { setDraft(e.target.value); if (e.target.value !== '') onChange(e.target.value) }}
        onBlur={() => { if (draft === '') onChange(null); setDraft(null) }} />
      {own && !disabled && (
        <button type="button" className="text-xs text-muted-foreground hover:text-foreground" onClick={() => onChange(null)} aria-label="Use the master price again" title={`Use the master price${blank(master) ? '' : ` ₹${Number(master)}`}`}>↺</button>
      )}
    </div>
  )
}

export function StepToolsTab({ op, tools, allTools, allInserts, showCost, readOnly, editClass, updateOp, setTools }: {
  op: RoutingOperation
  tools: OperationTool[]
  allTools: Tool[]
  allInserts: CuttingInsert[]
  showCost: boolean
  readOnly: boolean
  editClass: string
  updateOp: (field: string, value: unknown) => void
  setTools: (next: OperationTool[]) => void
}) {
  const [openRow, setOpenRow] = useState<number | null>(null)
  const count = pocketsOf(op, tools)
  const highestUsed = Math.max(0, ...tools.map((t) => pocketNumber(t.toolPosition) ?? 0))
  // Up to the most pockets a machine that runs this step has (Machines → Tool pockets), else 18; never below the highest in use
  const { data: machineRows = [] } = useActiveMachines()
  const fitting = machineRows.filter((m) => !op.machineType || op.machineType === 'OTHER' || m.machineType === op.machineType)
  const machinePockets = Math.max(0, ...fitting.map((m) => Number(m.toolMagazineCapacity) || 0))
  const maxPockets = machinePockets || MAX_POCKETS
  const countOptions = Array.from({ length: Math.max(maxPockets, count) }, (_, n) => n + 1)
    .filter((n) => n >= Math.max(1, highestUsed))
    .map((n) => ({ value: String(n), label: `${n} pocket${n === 1 ? '' : 's'}` }))
  const used = new Set(tools.map((t) => pocketNumber(t.toolPosition)).filter((n): n is number => n !== null))

  const update = (i: number, change: Partial<OperationTool>) => setTools(tools.map((t, j) => (j === i ? { ...t, ...change } : t)))

  const addPocket = () => {
    let pocket = 1
    while (used.has(pocket)) pocket++
    // Every pocket taken: the machine has one more than was chosen
    if (pocket > count) updateOp('pocketCount', pocket)
    // Pieces per corner start at 1
    setTools([...tools, { toolId: '', quantity: 1, toolPosition: pocketPosition(pocket), expectedLifePieces: 1 }])
  }

  const toolOptions = allTools
    .filter((t) => t.isActive !== false || tools.some((l) => l.toolId === t.id))
    .map((t) => ({ value: t.id, label: [t.code, t.name !== t.code ? t.name : null, t.size].filter(Boolean).join(' · '), sub: [t.toolType, t.make].filter(Boolean).join(' · ') }))
  const activeInserts = allInserts.filter((i) => i.isActive !== false || tools.some((l) => l.insertId === i.id))
  /** The inserts a tool takes (ticked on the tool) */
  const insertsFitting = (toolId?: string | null) => {
    const ids = toolId ? allTools.find((t) => t.id === toolId)?.insertIds ?? [] : []
    return activeInserts.filter((i) => ids.includes(i.id))
  }
  /** The insert picker of a line: inserts that fit its tool first ("fits this tool"), then all the others */
  const insertOptionsFor = (toolId?: string | null) => {
    const fit = new Set(insertsFitting(toolId).map((i) => i.id))
    return [...activeInserts].sort((a, b) => Number(fit.has(b.id)) - Number(fit.has(a.id)) || insertLabel(a).localeCompare(insertLabel(b)))
      .map((i) => ({
        value: i.id, label: insertLabel(i), tone: fit.has(i.id) ? 'good' as const : undefined,
        sub: [fit.has(i.id) ? '✓ fits this tool' : null, i.material, i.make, `${i.cuttingEdges} corner${i.cuttingEdges === 1 ? '' : 's'}`, i.code].filter(Boolean).join(' · '),
      }))
  }

  const total = tools.reduce((sum, line) => {
    if (!blank(line.costPerPiece)) return sum + Number(line.costPerPiece)
    const p = priced(line, allTools.find((t) => t.id === line.toolId), line.insertId ? allInserts.find((i) => i.id === line.insertId) : undefined)
    return sum + (toolLineCostPerPiece({ quantity: line.quantity, stepLife: line.expectedLifePieces, tool: p.tool, insert: line.insertId ? p.insert : null, toolPerPiece: line.toolPrice }) ?? 0)
  }, 0)

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Pockets on the machine</span>
          <div className="w-40">
            <SearchPicker
              ariaLabel="Pockets on the machine"
              value={String(count)}
              options={countOptions}
              placeholder="Pockets"
              emptyText="1 to 18"
              disabled={readOnly}
              onChange={(v) => { if (v) updateOp('pocketCount', Number(v)) }}
            />
          </div>
          <span className="text-xs text-muted-foreground">
            {machinePockets
              ? `${op.machineType && op.machineType !== 'OTHER' ? `${op.machineType.replace(/_/g, ' ')} machines` : 'Machines'} have up to ${machinePockets} pockets`
              : 'Set "Tool pockets" on the machines to limit this'}
            {highestUsed > 1 ? ` · pocket ${highestUsed} in use` : ''}
          </span>
        </div>
        {!readOnly && <Button type="button" size="sm" variant="outline" onClick={addPocket}><Plus className="mr-1 h-4 w-4" />Add pocket</Button>}
      </div>

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full min-w-[60rem] text-sm">
          <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="w-24 px-2 py-2 font-medium">Pocket</th>
              <th className="px-2 py-2 font-medium">Tool</th>
              <th className="px-2 py-2 font-medium">Insert</th>
              <th className="w-28 px-2 py-2 font-medium" title="With an insert: pieces one corner makes on this part. Without: parts one tool makes (blank = tool master).">Pcs / corner</th>
              {showCost && <th className="w-28 px-2 py-2 font-medium" title="Blank = worked out from the tool and insert. Type to set it yourself.">₹ / pc</th>}
              <th className="w-20 px-2 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y">
            {tools.map((line, i) => {
              const masterTool = allTools.find((t) => t.id === line.toolId)
              const masterInsert = line.insertId ? allInserts.find((x) => x.id === line.insertId) : undefined
              const { tool, insert } = priced(line, masterTool, masterInsert)
              const pocket = pocketNumber(line.toolPosition)
              const oddPosition = !blank(line.toolPosition) && pocket === null
              const needsEdgeLife = !!line.insertId && !line.expectedLifePieces && !insert?.piecesPerEdge && blank(line.costPerPiece)
              const auto = toolLineCostPerPiece({ quantity: line.quantity, stepLife: line.expectedLifePieces, tool, insert: line.insertId ? insert : null, toolPerPiece: line.toolPrice })
              const text = showCost ? costText(line, tool, insert) : null
              const hasOldText = !line.insertId && !blank(line.insertGrade)
              const open = openRow === i
              return (
                <Fragment key={i}>
                  <tr className="align-top">
                    <td className="px-2 py-2">
                      <SearchPicker
                        ariaLabel={`Pocket of line ${i + 1}`}
                        value={oddPosition ? line.toolPosition! : pocket !== null ? String(pocket) : ''}
                        options={[
                          ...(oddPosition ? [{ value: line.toolPosition!, label: line.toolPosition! }] : []),
                          // Free pockets, and this line's own
                          ...Array.from({ length: count }, (_, n) => n + 1)
                            .filter((n) => !used.has(n) || n === pocket)
                            .map((n) => ({ value: String(n), label: `Pocket ${n}` })),
                        ]}
                        placeholder="—"
                        clearLabel="No pocket"
                        emptyText="Every pocket is used"
                        disabled={readOnly}
                        className={`h-9 text-sm ${editClass}`}
                        onChange={(v) => update(i, { toolPosition: !v ? undefined : /^\d+$/.test(v) ? pocketPosition(Number(v)) : v })}
                      />
                    </td>
                    <td className="px-2 py-2">
                      <div className="flex items-center gap-2"><div className="min-w-0 flex-1">
                      <SearchPicker
                        ariaLabel={`Tool of line ${i + 1}`}
                        value={line.toolId}
                        options={toolOptions}
                        createEntity="tool"
                        placeholder="Pick a tool"
                        emptyText="No tool matches"
                        disabled={readOnly}
                        invalid={!line.toolId && !!line.insertId}
                        className={editClass}
                        // A tool with exactly one fitting insert brings it along (when the line has none yet)
                        onChange={(v) => {
                          const fit = insertsFitting(v)
                          update(i, !line.insertId && fit.length === 1
                            ? { toolId: v, toolPrice: null, insertId: fit[0].id, insertGrade: undefined, insertPrice: null, expectedLifePieces: line.expectedLifePieces || 1 }
                            : { toolId: v, toolPrice: null })
                        }}
                      />
                      </div>
                      {showCost && line.toolId && (
                        <PriceInput label={`Tool cost per piece of line ${i + 1}`} value={line.toolPrice} master={masterToolPerPiece(masterTool)} what="pc"
                          disabled={readOnly} editClass={editClass} onChange={(v) => update(i, { toolPrice: v })} />
                      )}
                      </div>
                      {!line.insertId && toolLifeState(line.camLifeMin, line.camUsedMin)?.level !== undefined && toolLifeState(line.camLifeMin, line.camUsedMin)!.level !== 'ok' && (<p className={cn('mt-1 break-words text-xs', toolLifeState(line.camLifeMin, line.camUsedMin)!.level === 'over' ? 'text-red-700' : 'text-amber-700')}>{toolLifeState(line.camLifeMin, line.camUsedMin)!.text}</p>)}
                    </td>
                    <td className="px-2 py-2">
                      <div className="flex items-center gap-2"><div className="min-w-0 flex-1">
                      <SearchPicker
                        ariaLabel={`Insert of line ${i + 1}`}
                        value={line.insertId}
                        options={insertOptionsFor(line.toolId)}
                        createEntity="insert"
                        placeholder="No insert"
                        clearLabel="No insert"
                        emptyText="No insert matches"
                        disabled={readOnly}
                        className={editClass}
                        // The picked insert replaces any old free text
                        // Pieces per corner start at 1 (the insert master's figure when it has one) — change it on the line
                        onChange={(v) => update(i, v
                          ? { insertId: v, insertGrade: undefined, insertPrice: null, expectedLifePieces: line.expectedLifePieces || 1 }
                          : { insertId: null, insertPrice: null })}
                      />
                      </div>
                      {showCost && line.insertId && (
                        <PriceInput label={`Insert price of line ${i + 1}`} value={line.insertPrice} master={masterInsert?.pricePerInsert} what="insert"
                          disabled={readOnly} editClass={editClass} onChange={(v) => update(i, { insertPrice: v })} />
                      )}
                      </div>
                      {hasOldText && <p className="mt-1 text-xs text-muted-foreground">Was typed as: {line.insertGrade}</p>}
                    </td>
                    <td className="px-2 py-2">
                      <Input
                        type="number"
                        min="1"
                        step="1"
                        aria-label={`Pieces per edge of line ${i + 1}`}
                        className={cn(`h-9 text-sm min-w-[5.5rem] [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none ${editClass}`, needsEdgeLife && 'border-destructive')}
                        value={line.expectedLifePieces ?? ''}
                        disabled={readOnly}
                        placeholder={line.insertId ? '1' : tool?.totalLife ? String(Number(tool.totalLife)) : '—'}
                        onChange={(e) => update(i, { expectedLifePieces: e.target.value as unknown as number })}
                      />
                    </td>
                    {showCost && (
                      <td className="px-2 py-2">
                        <Input
                          type="number"
                          min="0"
                          step="0.01"
                          aria-label={`Rupees per piece of line ${i + 1}`}
                          className={`h-9 text-sm min-w-[5.5rem] [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none ${editClass}`}
                          value={line.costPerPiece ?? ''}
                          disabled={readOnly}
                          placeholder={auto !== null ? auto.toFixed(2) : '—'}
                          onChange={(e) => update(i, { costPerPiece: e.target.value })}
                        />
                      </td>
                    )}
                    <td className="whitespace-nowrap px-2 py-2 text-right">
                      <Button type="button" variant="ghost" size="icon" className="h-9 w-8" aria-expanded={open} aria-label={`More details of line ${i + 1}`} onClick={() => setOpenRow(open ? null : i)}>
                        {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                      </Button>
                      {!readOnly && (
                        <Button type="button" variant="ghost" size="icon" className="h-9 w-8 text-destructive" aria-label={`Remove line ${i + 1}`} onClick={() => { setOpenRow(null); setTools(tools.filter((_, j) => j !== i)) }}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      )}
                    </td>
                  </tr>
                  {(text || needsEdgeLife) && (
                    <tr>
                      <td colSpan={showCost ? 6 : 5} className={cn('border-t-0 px-3 pb-2 pt-0 text-xs', needsEdgeLife ? 'text-destructive' : 'text-muted-foreground')}>
                        {needsEdgeLife ? 'Enter the pieces per edge: the insert cannot be costed without it.' : text}
                      </td>
                    </tr>
                  )}
                  {open && (
                    <tr className="bg-muted/20">
                      <td colSpan={showCost ? 6 : 5} className="px-3 py-3">
                        <div className="grid max-w-2xl grid-cols-2 gap-3 md:grid-cols-4">
                          <label className="space-y-1 text-xs text-muted-foreground">Tools used
                            <Input className={`h-8 text-sm ${editClass}`} type="number" min="1" value={line.quantity ?? 1} disabled={readOnly} onChange={(e) => update(i, { quantity: e.target.value as unknown as number })} />
                          </label>
                          <label className="space-y-1 text-xs text-muted-foreground">Speed (m/min)
                            <Input className={`h-8 text-sm ${editClass}`} type="number" value={line.cuttingSpeedMmin ?? ''} disabled={readOnly} onChange={(e) => update(i, { cuttingSpeedMmin: e.target.value })} />
                          </label>
                          <label className="space-y-1 text-xs text-muted-foreground">Feed (mm/rev)
                            <Input className={`h-8 text-sm ${editClass}`} type="number" step="0.001" value={line.feedMmRev ?? ''} disabled={readOnly} onChange={(e) => update(i, { feedMmRev: e.target.value })} />
                          </label>
                          {!line.insertId && (
                            <label className="space-y-1 text-xs text-muted-foreground">Insert note (not costed)
                              <Input className={`h-8 text-sm ${editClass}`} value={line.insertGrade ?? ''} disabled={readOnly} onChange={(e) => update(i, { insertGrade: e.target.value })} />
                            </label>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
        {tools.length === 0 && (
          <p className="py-6 text-center text-sm text-muted-foreground">
            {readOnly ? 'No tools on this operation.' : <>No tools yet. Press <b>Add pocket</b> to add one.</>}
          </p>
        )}
        {showCost && tools.length > 0 && (
          <p className="border-t bg-muted/30 px-3 py-2 text-right text-sm">Tooling for this operation: <b>{formatCurrency(total)}</b> / pc</p>
        )}
      </div>
    </div>
  )
}
