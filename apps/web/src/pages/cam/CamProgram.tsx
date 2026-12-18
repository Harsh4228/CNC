/** One program: the code, a copy / download, and saving it to a route step as an NC program draft. */
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation } from '@tanstack/react-query'
import { AlertTriangle, Copy, Download, Info } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { FormField } from '@/components/shared/FormField'
import { engineeringApi, type CamRouteStep } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import type { CamDialect } from '@/lib/camSettings'
import { rankNotes } from '@/lib/camWorkspace'

interface Props {
  code: string
  fileName: string
  controller: CamDialect
  programNo: string
  notes: string[]
  /** Machine steps the program can be saved to; null: saving is not open to this person */
  steps: CamRouteStep[] | null
}

export function CamProgram({ code, fileName, controller, programNo, notes, steps }: Props) {
  const [stepId, setStepId] = useState('')
  const [name, setName] = useState(programNo)
  const [savedId, setSavedId] = useState<string | null>(null)

  const save = useMutation({
    mutationFn: () => engineeringApi.saveNcProgram(stepId, {
      programRef: name.trim(), code, controller: controller === 'HEIDENHAIN_ISO' ? 'HEIDENHAIN' : controller, source: 'MANUAL',
      notes: 'Made by CAM from the 3D model — simulate and prove out before release',
    }),
    onSuccess: (r: { programId: string }) => { setSavedId(r.programId); toast({ title: 'Saved as a draft NC program' }) },
    onError: (e) => toast({ title: 'Could not save', description: apiMessage(e), variant: 'destructive' }),
  })

  const download = () => {
    const url = URL.createObjectURL(new Blob([code.replace(/\n/g, '\r\n')], { type: 'text/plain' }))
    const a = document.createElement('a')
    a.href = url
    a.download = fileName
    a.click()
    URL.revokeObjectURL(url)
  }
  const copy = () => navigator.clipboard.writeText(code)
    .then(() => toast({ title: 'Code copied' }), () => toast({ title: 'Could not copy', variant: 'destructive' }))

  return (
    <div className="space-y-3">
      <Notes notes={notes} />
      <div className="flex justify-end gap-2">
        <Button variant="outline" size="sm" onClick={copy}><Copy className="mr-2 h-4 w-4" />Copy</Button>
        <Button variant="outline" size="sm" onClick={download}><Download className="mr-2 h-4 w-4" />Download</Button>
      </div>
      <pre className="max-h-96 overflow-auto rounded-md border bg-slate-950 p-3 font-mono text-xs text-slate-100">{code}</pre>
      {steps && (steps.length === 0
        ? <p className="text-sm text-muted-foreground">To keep this code as an NC program, first add its setup to the route (Check step, Save to the route).</p>
        : (
          <div className="grid items-end gap-3 rounded-md border p-3 sm:grid-cols-[1fr_1fr_auto]">
            <FormField label="Save to route step">
              <select className="h-10 w-full rounded-md border border-input bg-background px-2 text-sm" value={stepId} onChange={e => { setStepId(e.target.value); setSavedId(null) }}>
                <option value="">Choose a step…</option>
                {steps.map(s => <option key={s.id} value={s.id}>{s.sequence}. {s.operationName ?? 'Step'}{s.machineType ? ` (${s.machineType})` : ''}</option>)}
              </select>
            </FormField>
            <FormField label="Program number"><Input value={name} maxLength={100} onChange={e => { setName(e.target.value); setSavedId(null) }} /></FormField>
            <Button disabled={!stepId || !name.trim() || save.isPending || !!savedId} onClick={() => save.mutate()}>
              {save.isPending ? 'Saving…' : 'Save as NC program'}
            </Button>
          </div>
        ))}
      {savedId && <p className="text-sm">Saved. <Link className="text-primary underline" to={`/engineering/nc-programs/${savedId}`}>Open it</Link> to simulate, prove out and release.</p>}
    </div>
  )
}

/** The notes of a program: those that need action first and open, the rest folded under a count */
function Notes({ notes }: { notes: string[] }) {
  if (!notes.length) return null
  const ranked = rankNotes(notes)
  const problems = ranked.filter(n => n.level === 'problem').length
  return (
    <details open={problems > 0} className={`rounded-md border text-sm ${problems ? 'border-amber-300 bg-amber-50 text-amber-900' : 'bg-muted/30'}`}>
      <summary className="flex min-h-10 cursor-pointer items-center gap-2 px-3 font-medium">
        {problems ? <AlertTriangle className="h-4 w-4" aria-hidden /> : <Info className="h-4 w-4" aria-hidden />}
        {problems ? `${problems} note${problems > 1 ? 's' : ''} need attention` : ''}{problems && ranked.length > problems ? ` · ${ranked.length - problems} more` : ''}
        {!problems && `${ranked.length} note${ranked.length > 1 ? 's' : ''} about this program`}
      </summary>
      <ul className="space-y-1 px-3 pb-3 pl-9">
        {ranked.map((n, i) => <li key={i} className={`list-disc ${n.level === 'problem' ? 'font-medium' : 'opacity-80'}`}>{n.text}</li>)}
      </ul>
    </details>
  )
}
