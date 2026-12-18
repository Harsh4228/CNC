/**
 * Puts the NC code into a DRAFT version of the programmer workflow, so the code stays with the setup plan it was
 * made for. Three ways, as shops work today:
 *   - CAM file: the program posted from NX / Mastercam / Fusion… (the usual way for 3D and multi-axis work)
 *   - AI: code written from the approved setup plan; features marked "Needs CAM" come as placeholder blocks
 *   - Editor: typed or pasted by the programmer
 * New code replaces the version's earlier code and voids its simulation (the server enforces both).
 */
import { useEffect, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, FileUp, PenLine, Sparkles } from 'lucide-react'
import { AiProgress } from '@/components/shared/AiProgress'
import { FormField } from '@/components/shared/FormField'
import { isNoModel } from '@/components/engineering/NeedsModelBox'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsTrigger } from '@/components/ui/tabs'
import { ScrollTabs } from './ScrollTabs'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi, runAiJob } from '@/lib/api'
import { errorMessage } from '@/lib/platformApi'

/** What the AI job returns (services/ai.service.ts NcCodeResult) — the parts shown here */
interface NcCodeDraft {
  code: string
  warnings: string[]
  setupNotes: string[]
}

/**
 * Fanuc controls save programs without an extension ("O1729", "PI 1729 1ST SETUP"): a small text file with no
 * extension that holds G-code goes up as "<name>.nc" (the server only takes NC extensions). Anything else as it is.
 */
export async function asNcFile(f: File): Promise<File> {
  if (/\.[a-z0-9]{1,5}$/i.test(f.name) || f.size > 5 * 1024 * 1024) return f
  const text = await f.text()
  if (!/^\s*%|\bO\d{3,5}\b|\b[GM]\d{1,3}\b/m.test(text)) return f
  return new File([text], `${f.name.trim().replace(/\s+/g, '_')}.nc`, { type: 'text/plain' })
}

export function NcCodeSource({ programId, versionId, routingOperationId, programNo, controller, hasCode, hasPlan, planApproved, currentCode, onNeedsModel }: {
  programId: string
  versionId: string
  routingOperationId: string | null
  programNo: string
  controller: string | null
  /** The version already has code: the new code replaces it */
  hasCode: boolean
  hasPlan: boolean
  planApproved: boolean
  /** The version's code now: the editor opens with it, so an error is fixed in place */
  currentCode?: string
  /** The code cannot be made: the item has no 3D model */
  onNeedsModel?: () => void
}) {
  const qc = useQueryClient()
  const [tab, setTab] = useState(hasCode ? 'manual' : hasPlan ? 'ai' : 'file')
  const [file, setFile] = useState<File | null>(null)
  const [aiDraft, setAiDraft] = useState<NcCodeDraft | null>(null)
  const [aiCode, setAiCode] = useState('')
  const [manualCode, setManualCode] = useState('')
  const [elapsed, setElapsed] = useState(0)
  // The editor holds the current code until the programmer changes it (and again after each save)
  const [edited, setEdited] = useState(false)
  useEffect(() => { if (!edited) setManualCode(currentCode ?? '') }, [currentCode, edited])
  const changed = manualCode.trim() !== (currentCode ?? '').trim()

  const done = (message: string) => {
    qc.invalidateQueries({ queryKey: ['nc-version-detail'] })
    qc.invalidateQueries({ queryKey: ['gcode-file', versionId] })
    qc.invalidateQueries({ queryKey: ['nc-programs'] })
    toast({ title: message, description: 'Fill any CAM placeholders, download the program and simulate it in your software.' })
    setFile(null)
    setAiDraft(null)
    setAiCode('')
    setEdited(false)
  }
  const failed = (title: string) => (e: unknown) => toast({ title, description: errorMessage(e), variant: 'destructive' })

  const upload = useMutation({
    mutationFn: async () => {
      const fd = new FormData()
      fd.append('file', await asNcFile(file!))
      return engineeringApi.uploadVersionFile(programId, versionId, fd)
    },
    onSuccess: () => done('CAM file attached'),
    onError: failed('Upload failed'),
  })

  const generate = useMutation({
    mutationFn: () => {
      if (!routingOperationId) throw new Error('This program is not linked to a routing step.')
      setElapsed(0)
      return runAiJob<NcCodeDraft>(
        () => engineeringApi.generateNcCode(routingOperationId, { ncVersionId: versionId, controller, programRef: programNo }),
        setElapsed,
      )
    },
    onSuccess: (r) => { setAiDraft(r); setAiCode(r.code) },
    onError: (e: unknown) => {
      if (onNeedsModel && isNoModel(errorMessage(e))) onNeedsModel()
      else failed('Code generation failed')(e)
    },
  })

  const save = useMutation({
    mutationFn: ({ code, source }: { code: string; source: 'AI' | 'MANUAL' }) =>
      engineeringApi.saveVersionCode(programId, versionId, { code, source }),
    onSuccess: () => done('Code saved in this version'),
    onError: failed('Save failed'),
  })

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm">{hasCode ? 'Change the code of this version' : 'Put the code in this version'}</CardTitle>
        {hasCode && (
          <p className="text-xs text-muted-foreground">Edit it here, or replace it with a new CAM file or AI code. Any change clears the simulation result: simulate it again.</p>
        )}
      </CardHeader>
      <CardContent>
        <Tabs value={tab} onValueChange={setTab}>
          <ScrollTabs secondary className="mb-3">
            <TabsTrigger value="file"><FileUp className="mr-1 h-3.5 w-3.5" />CAM file</TabsTrigger>
            {hasPlan && <TabsTrigger value="ai"><Sparkles className="mr-1 h-3.5 w-3.5" />From setup plan (AI)</TabsTrigger>}
            <TabsTrigger value="manual"><PenLine className="mr-1 h-3.5 w-3.5" />{hasCode ? 'Edit code' : 'Write / paste'}</TabsTrigger>
          </ScrollTabs>

          <TabsContent value="file" className="space-y-3">
            <FormField label="Posted NC file" hint="The program your CAM software (NX, Mastercam, Fusion 360…) posted for this machine">
              <Input type="file" onChange={e => setFile(e.target.files?.[0] ?? null)} />
            </FormField>
            <div className="flex justify-end">
              <Button size="sm" disabled={!file || upload.isPending} onClick={() => upload.mutate()}>
                <FileUp className="mr-1 h-3.5 w-3.5" />{upload.isPending ? 'Uploading…' : 'Attach file'}
              </Button>
            </div>
          </TabsContent>

          {hasPlan && (
            <TabsContent value="ai" className="space-y-3">
              {!planApproved && (
                <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  Approve the setup plan first (Setup Plan tab) — the code is written from it.
                </p>
              )}
              {generate.isPending && <AiProgress label="Writing the program from the setup plan…" elapsedSec={elapsed} />}
              {!aiDraft && !generate.isPending && (
                <div className="space-y-2 text-sm text-muted-foreground">
                  <p>The AI programs the features marked “AI generated” and leaves a marked block for each “Needs CAM” feature, to fill with code from your CAM software.</p>
                  <Button size="sm" disabled={!planApproved} onClick={() => generate.mutate()} className="bg-purple-600 text-white hover:bg-purple-700">
                    <Sparkles className="mr-1 h-3.5 w-3.5" />Generate code
                  </Button>
                </div>
              )}
              {aiDraft && (
                <>
                  {aiDraft.warnings.length > 0 && (
                    <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 space-y-1">
                      <p className="flex items-center gap-1 font-semibold"><AlertTriangle className="h-3.5 w-3.5" />Check before saving</p>
                      {aiDraft.warnings.map((w, i) => <p key={i}>• {w}</p>)}
                    </div>
                  )}
                  <FormField label="Generated program (unverified — edit as needed)">
                    <Textarea value={aiCode} onChange={e => setAiCode(e.target.value)} rows={16} spellCheck={false} className="font-mono text-xs" />
                  </FormField>
                  <div className="flex justify-end gap-2">
                    <Button variant="outline" size="sm" onClick={() => { setAiDraft(null); setAiCode('') }}>Discard</Button>
                    <Button size="sm" disabled={!aiCode.trim() || save.isPending} onClick={() => save.mutate({ code: aiCode, source: 'AI' })}>
                      {save.isPending ? 'Saving…' : 'Save in this version'}
                    </Button>
                  </div>
                </>
              )}
            </TabsContent>
          )}

          <TabsContent value="manual" className="space-y-3">
            <FormField label="Program" hint={hasCode ? 'The current code of this version — correct it and save' : 'Type or paste the full program'}>
              <Textarea value={manualCode} onChange={e => { setEdited(true); setManualCode(e.target.value) }} rows={18} spellCheck={false}
                placeholder={'%\nO1000 (PART OP10)\nG21 G90 G17 G40 G80\n…\nM30\n%'} className="font-mono text-xs" />
            </FormField>
            <div className="flex items-center justify-end gap-2">
              {hasCode && edited && changed && (
                <Button variant="outline" size="sm" onClick={() => setEdited(false)}>Undo my changes</Button>
              )}
              <Button size="sm" disabled={!manualCode.trim() || !changed || save.isPending} onClick={() => save.mutate({ code: manualCode, source: 'MANUAL' })}>
                {save.isPending ? 'Saving…' : hasCode ? 'Save changes' : 'Save in this version'}
              </Button>
            </div>
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  )
}
