/** One program: the code, a copy / download, and saving it to a route step as an NC program draft. */
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation } from '@tanstack/react-query'
import { Copy, Download } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { FormField } from '@/components/shared/FormField'
import { engineeringApi, type CamRouteStep } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import type { CamDialect } from '@/lib/camSettings'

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
      {notes.length > 0 && (
        <ul className="list-disc space-y-1 rounded-md border border-amber-300 bg-amber-50 py-2 pl-7 pr-3 text-sm text-amber-900">
          {notes.map((n, i) => <li key={i}>{n}</li>)}
        </ul>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="outline" size="sm" onClick={copy}><Copy className="mr-2 h-4 w-4" />Copy</Button>
        <Button variant="outline" size="sm" onClick={download}><Download className="mr-2 h-4 w-4" />Download</Button>
      </div>
      <pre className="max-h-96 overflow-auto rounded-md border bg-slate-950 p-3 font-mono text-xs text-slate-100">{code}</pre>
      {steps && (steps.length === 0
        ? <p className="text-sm text-muted-foreground">To keep this code as an NC program, first add its setup to the route (Route tab).</p>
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
