/**
 * Assembly files: which body is the part, and which are fixtures (vice, clamps, plates). The file lists its bodies with their
 * names, sizes and boxes; one is chosen as the part (the largest solid until a person chooses), the others can be ticked as
 * fixtures. The choice is saved with the drawing revision (the file is never changed). Fixtures are drawn in amber and
 * checked against the part in the clearance notes. A model with one body shows nothing here.
 */
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { toast } from '@/components/ui/use-toast'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { usePermissions } from '@/hooks/usePermissions'
import { camApi, type CamAssembly, type CamAssemblyChoice } from '@/lib/api'
import { sameChoice } from '@/lib/camAssembly'
import { apiMessage } from '@/lib/errors'
import { Panel } from './CamUi'

const mm = (v: number) => `${Math.round(v * 100) / 100}`

function Row({ o, depth, isPart, isFixture, canEdit, onPart, onFixture }: {
  o: CamAssembly['occurrences'][number]; depth: number; isPart: boolean; isFixture: boolean; canEdit: boolean
  onPart: () => void; onFixture: () => void
}) {
  return (
    <li className="grid min-w-0 grid-cols-[auto_auto_minmax(0,1fr)] items-start gap-x-3 gap-y-0.5 border-b py-2 last:border-b-0" style={{ paddingLeft: `${Math.min(depth, 5) * 12}px` }}>
      <input type="radio" name="assembly-part" aria-label={`${o.name}: the part`} className="mt-1 h-4 w-4" checked={isPart} disabled={!canEdit} onChange={onPart} />
      <Checkbox aria-label={`${o.name}: a fixture`} className="mt-1" checked={isFixture} disabled={!canEdit || isPart} onCheckedChange={onFixture} />
      <div className="min-w-0">
        <p className="flex min-w-0 flex-wrap items-center gap-x-2 text-sm font-medium"><span className="truncate" title={o.name}>{o.name || 'Unnamed body'}</span>
          {isPart && <Badge variant="default">Part</Badge>}{isFixture && <Badge variant="secondary">Fixture</Badge>}
          {o.kind === 'SURFACE' && <Badge variant="outline">Surface body</Badge>}
        </p>
        <p className="break-words text-xs tabular-nums text-muted-foreground">{mm(o.size[0])} × {mm(o.size[1])} × {mm(o.size[2])} mm · {o.faces} faces</p>
        <p className="break-words text-xs tabular-nums text-muted-foreground">from X{mm(o.min[0])} Y{mm(o.min[1])} Z{mm(o.min[2])} to X{mm(o.max[0])} Y{mm(o.max[1])} Z{mm(o.max[2])}</p>
      </div>
    </li>
  )
}

export function AssemblyPanel({ revId }: { revId: string }) {
  const { can } = usePermissions()
  const qc = useQueryClient()
  const query = useQuery({ queryKey: ['cam-assembly', revId], queryFn: () => camApi.assembly(revId) })
  const [choice, setChoice] = useState<CamAssemblyChoice | null>(null)
  const info = query.data
  const asm = info?.assembly ?? null
  // The saved choice (or what the file chose by itself) is the starting point; saving again refreshes it
  useEffect(() => { if (asm) setChoice({ occurrence: info?.saved?.occurrence ?? asm.chosen, fixtures: asm.fixtures }) }, [info, asm])
  const save = useMutation({
    mutationFn: (c: CamAssemblyChoice) => camApi.saveAssembly(revId, c),
    onSuccess: (d) => {
      qc.setQueryData(['cam-assembly', revId], d)
      // Everything read from the part is read again: the 3D view, the hole lists, the edits, the model summary
      void qc.invalidateQueries({ predicate: q => q.queryKey.includes(revId) && q.queryKey[0] !== 'cam-assembly' })
      toast({ title: 'Part choice saved' })
    },
    onError: e => toast({ title: 'Could not save the part choice', description: apiMessage(e), variant: 'destructive' }),
  })

  if (query.isLoading) return <Panel title="Part and fixtures"><LoadingSpinner /></Panel>
  if (query.error || !info) {
    return (
      <Panel title="Part and fixtures">
        <Alert variant="destructive"><AlertDescription className="flex items-center justify-between gap-2">{apiMessage(query.error)}<Button size="sm" variant="outline" onClick={() => { void query.refetch() }}>Retry</Button></AlertDescription></Alert>
      </Panel>
    )
  }
  // One body (or IGES / Parasolid): nothing to choose
  if (!asm || !choice) return null

  const canEdit = can('cam.use')
  const current: CamAssemblyChoice = { occurrence: asm.chosen, fixtures: asm.fixtures }
  const changed = !sameChoice(choice, current)
  const depthOf = (path: string[]) => Math.max(0, path.length - 1)
  const partId = choice.occurrence ?? asm.chosen
  const setPart = (id: string) => setChoice({ occurrence: id, fixtures: choice.fixtures.filter(f => f !== id) })
  const toggle = (id: string) => setChoice({ ...choice, fixtures: choice.fixtures.includes(id) ? choice.fixtures.filter(f => f !== id) : [...choice.fixtures, id] })
  const partName = asm.occurrences.find(o => o.id === asm.chosen)?.name

  return (
    <Panel title="Part and fixtures" help="This file holds several bodies (an assembly). Choose the one body that is the part; tick the bodies that only hold it (vice, clamps, plates). The file is not changed; the choice is saved with this revision.">
      <p className="mb-2 text-sm text-muted-foreground">
        {asm.occurrences.length} bodies. Code is made for <b>{partName ?? 'the part'}</b>{info.saved?.occurrence ? '' : ' (the largest body, until you choose)'}
        {asm.fixtures.length > 0 && <>; {asm.fixtures.length} fixture body(ies) are drawn in amber and kept clear of the part.</>}
      </p>
      <ul className="max-h-72 overflow-y-auto rounded-md border px-3" aria-label="Bodies of the assembly">
        {asm.occurrences.map(o => (
          <Row key={o.id} o={o} depth={depthOf(o.path)} isPart={partId === o.id} isFixture={choice.fixtures.includes(o.id)} canEdit={canEdit} onPart={() => setPart(o.id)} onFixture={() => toggle(o.id)} />
        ))}
      </ul>
      <p className="mt-2 text-xs text-muted-foreground">Column 1: the part. Column 2: a fixture.</p>
      {canEdit && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" className="whitespace-nowrap" disabled={!changed || save.isPending} onClick={() => save.mutate(choice)}>{save.isPending ? 'Saving…' : 'Save part and fixtures'}</Button>
          {changed && <Button size="sm" variant="ghost" className="whitespace-nowrap" onClick={() => setChoice(current)}>Undo</Button>}
        </div>
      )}
    </Panel>
  )
}
