/** Code step: every program that was made, as tabs (code first, notes folded with the problems on top). */
import { useState, type ReactNode } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { CamRouteStep } from '@/lib/api'
import type { CamDialect } from '@/lib/camSettings'
import { isMillTab } from '@/lib/camMachine'
import { CamProgram } from './CamProgram'
import { MachinePanel, ProbingPanel } from './CodeMachine'
import { MachineSimPanel } from './MachineSimPanel'
import { Hint } from './CamUi'
import { ProbeRoutinePanel } from './ProbeRoutine'
import { SetupsPanel } from './CodeSetups'

export interface ProgramTab {
  id: string
  label: string
  /** One line above the code: time, tools, size */
  info: ReactNode
  code: string
  notes: string[]
  fileName: string
  programNo: string
  controller: CamDialect
  /** A picture of the tool path, shown in the Check step */
  picture?: ReactNode
}

export function CodeStep({ programs, value, onValue, stale, steps }: { programs: ProgramTab[]; value: string; onValue: (id: string) => void; stale: boolean; steps: CamRouteStep[] | null }) {
  // Code with the shop's probing lines put in: kept for the program text it was made from only
  const [probed, setProbed] = useState<Record<string, { from: string; code: string }>>({})
  if (!programs.length) return <Hint>No code yet. Press <b>Make code</b> at the top for the automatic programs, or build a list under <b>Operations</b> and press its Make code button.</Hint>
  const shown = (p: ProgramTab) => (probed[p.id]?.from === p.code ? probed[p.id].code : p.code)
  const current = programs.some(p => p.id === value) ? value : programs[0].id
  return (
    <div className="min-w-0 space-y-3">
      <Alert variant="destructive"><AlertDescription>Machine-made code. Check it on the control&apos;s graphics, then dry run with the tool raised before cutting metal.</AlertDescription></Alert>
      {stale && <Alert><AlertDescription>Settings changed. Press <b>Make code</b> again; below is the earlier code.</AlertDescription></Alert>}
      <Tabs value={current} onValueChange={onValue}>
        <TabsList className="h-auto flex-wrap justify-start">
          {programs.map(p => <TabsTrigger key={p.id} value={p.id}>{p.label}</TabsTrigger>)}
        </TabsList>
        {programs.map(p => (
          <TabsContent key={p.id} value={p.id} className="space-y-3">
            <p className="text-sm">{p.info}</p>
            {isMillTab(p.id) && (
              <>
                <ProbingPanel code={shown(p)} control={p.controller} onInsert={code => setProbed({ ...probed, [p.id]: { from: p.code, code } })} />
                <ProbeRoutinePanel code={shown(p)} control={p.controller} onInsert={code => setProbed({ ...probed, [p.id]: { from: p.code, code } })} />
                <MachinePanel label={p.label} code={shown(p)} />
                <MachineSimPanel label={p.label} code={shown(p)} />
              </>
            )}
            <CamProgram key={shown(p)} code={shown(p)} notes={p.notes} steps={steps} controller={p.controller} fileName={p.fileName} programNo={p.programNo} />
          </TabsContent>
        ))}
      </Tabs>
      {isMillTab(current) && (
        <SetupsPanel programs={programs.filter(p => isMillTab(p.id)).map(p => ({ id: p.id, label: p.label, code: shown(p) }))} dialect={programs.find(p => p.id === current)!.controller} fileName={programs.find(p => p.id === current)!.fileName} />
      )}
    </div>
  )
}
