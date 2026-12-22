/**
 * The CAD modeller: a feature tree on the left, the 3D view in the middle, the chosen feature's fields on the right.
 * The geometry kernel runs in a Web Worker (lib/cad). Save keeps the tree on the server; Make STEP turns the solid into
 * a model revision that the CAM workspace reads like any uploaded model.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ArrowDown, ArrowUp, CheckCircle2, Eye, EyeOff, FileOutput, FileText, Flag, Plus, Redo2, Save, Trash2, Undo2 } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { FormField } from '@/components/shared/FormField'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { PageHeader } from '@/components/shared/PageHeader'
import { usePermissions } from '@/hooks/usePermissions'
import { cadApi, camApi } from '@/lib/api'
import { type CadDoc, type Feature, type FeatureType, FEATURE_LABEL, builtCount, docProblems, holeDia } from '@/lib/cad/cadDoc'
import { resolveDoc } from '@/lib/cad/cadParams'
import { FIELDS, REPEATABLE, newFeature } from '@/lib/cad/cadFields'
import { type CadResult, useCadKernel } from '@/lib/cad/useCadKernel'
import { apiMessage } from '@/lib/errors'
import { CadView } from './CadView'
import { FeatureForm } from './CadFeatureForm'
import { CadParams } from './CadParams'
import { CadProperties, loadMaterial, saveMaterial, type MaterialChoice } from './CadProperties'
import { CadDrawingDialog } from './CadDrawingDialog'

const GROUPS: { label: string; types: FeatureType[] }[] = [
  { label: 'Sketch features', types: ['EXTRUDE', 'REVOLVE', 'SWEEP', 'LOFT'] },
  { label: 'Shapes', types: ['BOX', 'CYLINDER', 'SPHERE'] },
  { label: 'Details', types: ['HOLE', 'FILLET', 'CHAMFER', 'SHELL'] },
  { label: 'Repeat and move', types: ['PATTERN_LINEAR', 'PATTERN_CIRCULAR', 'MIRROR', 'TRANSLATE', 'ROTATE', 'SCALE'] },
]

const modeText = (m: 'ADD' | 'CUT' | 'INTERSECT') => m === 'CUT' ? 'cut' : m === 'INTERSECT' ? 'overlap' : 'add'

const summary = (f: Feature): string => {
  switch (f.type) {
    case 'EXTRUDE': return `${f.profile.outer.kind.toLowerCase()} · ${f.depth} mm · ${modeText(f.mode)}`
    case 'REVOLVE': return `${f.angle}° about ${f.axis} · ${modeText(f.mode)}`
    case 'HOLE': return `${f.thread ? `${f.thread} tapped, drill Ø${holeDia(f)}` : `Ø${f.dia}`} at ${f.x}, ${f.y}${f.depth === null ? ' · through' : ` · ${f.depth} deep`}`
    case 'FILLET': return `R${f.radius} · ${f.edges.toLowerCase()}`
    case 'CHAMFER': return `${f.distance} mm · ${f.edges.toLowerCase()}`
    case 'BOX': return `${f.w} × ${f.l} × ${f.h}`
    case 'CYLINDER': return `Ø${f.r * 2} × ${f.h}`
    case 'SPHERE': return `Ø${f.r * 2}`
    case 'PATTERN_LINEAR': case 'PATTERN_CIRCULAR': return `× ${f.count}`
    default: return ''
  }
}

export default function CadModeller() {
  const { id = '' } = useParams()
  const { data, isLoading, error } = useQuery({ queryKey: ['cad-model', id], queryFn: () => cadApi.get(id) })
  if (isLoading) return <LoadingSpinner />
  if (error || !data) return <Alert variant="destructive"><AlertDescription>{apiMessage(error)}</AlertDescription></Alert>
  return <Editor key={data.id} model={data} />
}

function Editor({ model }: { model: Awaited<ReturnType<typeof cadApi.get>> }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const perms = usePermissions()
  const canUse = perms.can('cam.use')
  const kernel = useCadKernel()

  const [name, setName] = useState(model.name)
  const [doc, setDoc] = useState<CadDoc>(() => resolveDoc(model.doc).doc)
  const [selected, setSelected] = useState<string | null>(model.doc.features.at(-1)?.id ?? null)
  const [past, setPast] = useState<CadDoc[]>([])
  const [future, setFuture] = useState<CadDoc[]>([])
  const [savedJson, setSavedJson] = useState(() => JSON.stringify({ name: model.name, doc: model.doc }))
  const [result, setResult] = useState<CadResult | null>(null)
  const [building, setBuilding] = useState(false)
  const [removing, setRemoving] = useState<string | null>(null)
  const [stepRevId, setStepRevId] = useState(model.stepRevisionId)
  const [material, setMaterial] = useState<MaterialChoice>(() => loadMaterial(model.id))
  const [drawingOpen, setDrawingOpen] = useState(false)

  const dirty = JSON.stringify({ name, doc }) !== savedJson
  const problems = useMemo(() => {
    const r = resolveDoc(doc)
    return new Map([...docProblems(r.doc), ...r.problems].map(p => [p.id, p.message]))
  }, [doc])
  // Features after the stop marker wait: they are neither built nor an error
  const built = builtCount(doc)
  const partial = built < doc.features.length

  // Rebuild a moment after the last change; a newer change makes an older answer stale
  const stamp = useRef(0)
  useEffect(() => {
    const mine = ++stamp.current
    setBuilding(true)
    const t = setTimeout(() => {
      void kernel.build(doc).then(r => { if (mine === stamp.current) { setResult(r); setBuilding(false) } })
    }, 350)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc])

  const change = useCallback((next: CadDoc) => {
    setPast(p => [...p.slice(-49), doc])
    setFuture([])
    // the numbers of expressions follow the parameters, so the saved tree always agrees with them
    setDoc(resolveDoc(next).doc)
  }, [doc])
  const undo = () => { const p = past.at(-1); if (p) { setFuture(f => [doc, ...f]); setPast(past.slice(0, -1)); setDoc(p) } }
  const redo = () => { const f = future[0]; if (f) { setPast(p => [...p, doc]); setFuture(future.slice(1)); setDoc(f) } }

  const add = (type: FeatureType) => {
    const f = newFeature(type, doc)
    // With a stop marker the new feature goes right after it, and the marker moves onto it
    if (doc.rollbackTo) {
      const at = builtCount(doc)
      change({ ...doc, features: [...doc.features.slice(0, at), f, ...doc.features.slice(at)], rollbackTo: f.id })
    } else change({ ...doc, features: [...doc.features, f] })
    setSelected(f.id)
  }
  // The stop marker: build only up to this feature (click it again to build everything)
  const toggleStop = (fid: string) => change({ ...doc, rollbackTo: doc.rollbackTo === fid ? undefined : fid })
  const update = (f: Feature) => change({ ...doc, features: doc.features.map(x => x.id === f.id ? f : x) })
  const move = (i: number, d: -1 | 1) => {
    const list = [...doc.features]
    const j = i + d
    if (j < 0 || j >= list.length) return
    ;[list[i], list[j]] = [list[j], list[i]]
    change({ ...doc, features: list })
  }
  const remove = (fid: string) => {
    const at = doc.features.findIndex(f => f.id === fid)
    // the marker was on it: it moves to the feature before it
    const rollbackTo = doc.rollbackTo === fid ? doc.features[at - 1]?.id : doc.rollbackTo
    change({ ...doc, features: doc.features.filter(f => f.id !== fid), rollbackTo })
    if (selected === fid) setSelected(null)
  }

  const save = useMutation({
    mutationFn: () => cadApi.save(model.id, { name: name.trim(), itemId: model.itemId, doc }),
    onSuccess: () => {
      setSavedJson(JSON.stringify({ name, doc }))
      qc.invalidateQueries({ queryKey: ['cad-models'] })
      qc.invalidateQueries({ queryKey: ['cad-model', model.id] })
      toast({ title: 'Part saved' })
    },
    onError: (e) => toast({ title: 'Could not save', description: apiMessage(e), variant: 'destructive' }),
  })

  const makeStep = useMutation({
    mutationFn: async () => {
      if (dirty) await cadApi.save(model.id, { name: name.trim(), itemId: model.itemId, doc })
      const blob = await kernel.makeStep()
      const fd = new FormData()
      // A first STEP is "<name>-3D"; a later one is a new model number with the time, so nothing is overwritten
      const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(2, 12)
      const drawingNo = stepRevId ? `${name.trim()}-3D-${stamp}` : `${name.trim()}-3D`
      fd.append('drawingNo', drawingNo.slice(0, 100))
      fd.append('title', `Made in the CAD modeller from "${name.trim()}"`.slice(0, 300))
      if (model.itemId) fd.append('itemId', model.itemId)
      fd.append('file', new File([blob], `${name.trim().replace(/[^\w.-]+/g, '_') || 'part'}.step`, { type: 'application/step' }))
      const drawing = await camApi.upload(fd)
      const revId = drawing.revisions[0].id as string
      await cadApi.stepMade(model.id, revId)
      return revId
    },
    onSuccess: (revId) => {
      setStepRevId(revId)
      setSavedJson(JSON.stringify({ name, doc }))
      qc.invalidateQueries({ queryKey: ['cam-models'] })
      qc.invalidateQueries({ queryKey: ['cad-models'] })
      toast({ title: 'STEP model made', description: 'Opening it in the CAM workspace.' })
      navigate(`/cam/${revId}`)
    },
    onError: (e) => toast({ title: 'Could not make the STEP model', description: apiMessage(e), variant: 'destructive' }),
  })

  const current = doc.features.find(f => f.id === selected) ?? null
  const status = (fid: string) => {
    if (doc.features.findIndex(f => f.id === fid) >= built) return null
    const bad = problems.get(fid) ?? result?.features.find(f => f.id === fid && !f.ok)?.message
    return bad ?? null
  }
  const failed = doc.features.filter(f => status(f.id) && !f.suppressed).length
  const earlier = current ? doc.features.slice(0, doc.features.indexOf(current)).filter(f => REPEATABLE.includes(f.type)) : []

  return (
    <div>
      <PageHeader
        title={name || 'CAD part'}
        backHref="/cam/cad"
        description={result?.bounds ? `${(result.volume / 1000).toFixed(2)} cm³ · ${(result.bounds.max[0] - result.bounds.min[0]).toFixed(1)} × ${(result.bounds.max[1] - result.bounds.min[1]).toFixed(1)} × ${(result.bounds.max[2] - result.bounds.min[2]).toFixed(1)} mm` : 'No solid yet'}
        actions={canUse && (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="icon" aria-label="Undo" onClick={undo} disabled={!past.length}><Undo2 className="h-4 w-4" /></Button>
            <Button variant="outline" size="icon" aria-label="Redo" onClick={redo} disabled={!future.length}><Redo2 className="h-4 w-4" /></Button>
            <Button variant="outline" onClick={() => setDrawingOpen(true)} disabled={!result?.mesh || building} title={result?.mesh ? 'Front, top and side views on a drawing sheet' : 'Build a solid first'}><FileText className="mr-2 h-4 w-4" />2D drawing</Button>
            <Button variant="outline" onClick={() => save.mutate()} disabled={!dirty || !name.trim() || save.isPending}><Save className="mr-2 h-4 w-4" />{save.isPending ? 'Saving…' : dirty ? 'Save' : 'Saved'}</Button>
            <Button onClick={() => makeStep.mutate()} disabled={!result?.mesh || failed > 0 || partial || makeStep.isPending || !name.trim()}
              title={partial ? 'The part is built only up to the stop marker: clear the marker first' : failed ? 'Fix the features marked in red first' : undefined}>
              <FileOutput className="mr-2 h-4 w-4" />{makeStep.isPending ? 'Making…' : 'Make STEP for CAM'}
            </Button>
          </div>
        )}
      />
      {kernel.failed && <Alert variant="destructive" className="mb-3"><AlertDescription>{kernel.failed}</AlertDescription></Alert>}

      <div className="grid gap-3 lg:grid-cols-[280px_minmax(0,1fr)_320px]">
        {/* The feature tree */}
        <div className="space-y-3">
          <FormField label="Part name"><Input value={name} maxLength={200} disabled={!canUse} onChange={e => setName(e.target.value)} /></FormField>
          {canUse && (
            <FormField label="Add a feature">
              <select className="h-9 w-full rounded-md border bg-background px-2 text-sm" value="" onChange={e => { if (e.target.value) add(e.target.value as FeatureType) }}>
                <option value="">Choose…</option>
                {GROUPS.map(g => (
                  <optgroup key={g.label} label={g.label}>
                    {g.types.map(t => <option key={t} value={t}>{FEATURE_LABEL[t]}</option>)}
                  </optgroup>
                ))}
              </select>
            </FormField>
          )}
          <ol className="divide-y rounded-md border">
            {doc.features.length === 0 && <li className="p-3 text-sm text-muted-foreground"><Plus className="mr-1 inline h-4 w-4" />Start with a Block, an Extrude or a Revolve.</li>}
            {doc.features.map((f, i) => {
              const bad = status(f.id)
              return (
                <li key={f.id} className={`flex items-center gap-1 px-2 py-1.5 ${f.id === selected ? 'bg-muted' : ''} ${i >= built ? 'opacity-50' : ''}`}>
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setSelected(f.id)}>
                    <span className="flex items-center gap-1.5 text-sm font-medium">
                      {bad && !f.suppressed ? <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-destructive" /> : <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />}
                      <span className={`truncate ${f.suppressed ? 'text-muted-foreground line-through' : ''}`}>{i + 1}. {f.name || FEATURE_LABEL[f.type]}</span>
                    </span>
                    <span className="block truncate pl-5 text-xs text-muted-foreground">{bad && !f.suppressed ? bad : summary(f)}</span>
                  </button>
                  {canUse && (
                    <span className="flex shrink-0">
                      <Button variant="ghost" size="icon" className="h-7 w-7" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="h-3.5 w-3.5" /></Button>
                      <Button variant="ghost" size="icon" className="h-7 w-7" aria-label="Move down" disabled={i === doc.features.length - 1} onClick={() => move(i, 1)}><ArrowDown className="h-3.5 w-3.5" /></Button>
                      <Button variant="ghost" size="icon" className={`h-7 w-7 ${doc.rollbackTo === f.id ? 'text-amber-600' : ''}`} aria-pressed={doc.rollbackTo === f.id}
                        aria-label={doc.rollbackTo === f.id ? 'Clear the stop marker' : 'Build only up to here'} title={doc.rollbackTo === f.id ? 'Stop marker here — click to build everything' : 'Build only up to here'} onClick={() => toggleStop(f.id)}>
                        <Flag className={`h-3.5 w-3.5 ${doc.rollbackTo === f.id ? 'fill-amber-500' : ''}`} />
                      </Button>
                      <Button variant="ghost" size="icon" className="h-7 w-7" aria-label={f.suppressed ? 'Show feature' : 'Hide feature'} onClick={() => update({ ...f, suppressed: !f.suppressed } as Feature)}>
                        {f.suppressed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </Button>
                      <Button variant="ghost" size="icon" className="h-7 w-7" aria-label="Remove feature" onClick={() => setRemoving(f.id)}><Trash2 className="h-3.5 w-3.5" /></Button>
                    </span>
                  )}
                </li>
              )
            })}
          </ol>
          {partial && <p className="rounded-md border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs text-amber-900">Built only up to feature {built}. The ones after it wait, unchanged.</p>}
          <CadParams doc={doc} readOnly={!canUse} onChange={params => change({ ...doc, params: params.length ? params : undefined })} />
          <CadProperties props={result?.props ?? null} material={material} readOnly={!canUse} onMaterial={m => { setMaterial(m); saveMaterial(model.id, m) }} />
        </div>

        {/* The view */}
        <div className="relative min-h-[420px]">
          {(kernel.loading || building) && <div className="pointer-events-none absolute right-2 top-2 z-10 rounded bg-background/80 px-2 py-1 text-xs text-muted-foreground">{kernel.loading ? 'Loading the 3D engine…' : 'Building…'}</div>}
          <CadView result={result} />
        </div>

        {/* The chosen feature */}
        <div className="space-y-3">
          {current ? (
            <>
              <h3 className="text-sm font-semibold">{FEATURE_LABEL[current.type]}</h3>
              <FormField label="Name (optional)"><Input value={current.name ?? ''} maxLength={100} disabled={!canUse} onChange={e => update({ ...current, name: e.target.value || undefined } as Feature)} /></FormField>
              <FeatureForm feature={current} fields={FIELDS[current.type]} earlier={earlier} readOnly={!canUse} onChange={update} />
              {status(current.id) && !current.suppressed && <Alert variant="destructive"><AlertDescription>{status(current.id)}</AlertDescription></Alert>}
            </>
          ) : <p className="text-sm text-muted-foreground">Choose a feature in the list to edit it.</p>}
        </div>
      </div>

      <CadDrawingDialog open={drawingOpen} onOpenChange={setDrawingOpen} partName={name} material={material.name.startsWith('Other') ? `${material.density} g/cm³` : material.name}
        weightKg={result?.props ? result.props.volume * material.density * 1e-6 : null} getViews={kernel.views} itemId={perms.can('items.edit') ? model.itemId : null} />
      <ConfirmDialog
        open={removing !== null} onOpenChange={o => { if (!o) setRemoving(null) }}
        title="Remove this feature?" description="Features after it that depend on it will show an error. You can undo this."
        confirmLabel="Remove" onConfirm={() => { if (removing) remove(removing); setRemoving(null) }}
      />
    </div>
  )
}
