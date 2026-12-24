import { MachineRatesPanel } from './MachineRatesPanel'
import { useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Plus, Tags } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { usePermissions } from '@/hooks/usePermissions'
import { masterApi } from '@/lib/api'
import { CostHeadsPanel, type CostHeadsPanelHandle } from './CostHeadsPanel'
import type { Machine } from '@/types'
import { PasswordConfirmDialog } from '@/components/shared/PasswordConfirmDialog'
import { toast } from '@/components/ui/use-toast'
import { MasterImportButton } from '@/components/shared/MasterImportDialog'
import { MachineTypesDialog } from './MachineTypesDialog'
import { MachineCards } from './MachineCards'

type Tab = 'machines' | 'rates' | 'cost-heads'

export default function Machines() {
  const navigate = useNavigate()
  const { canAccess, can } = usePermissions()
  const qc = useQueryClient()
  /** The machine whose Delete was chosen (password asked first) */
  const [deleting, setDeleting] = useState<Machine | null>(null)
  const [searchParams, setSearchParams] = useSearchParams()
  const costHeadsRef = useRef<CostHeadsPanelHandle>(null)
  const [typesOpen, setTypesOpen] = useState(false)

  // Cost heads are cost data: the tab is only offered to cost roles (backend enforces the same)
  const showCostHeads = canAccess('master/cost-heads')
  const asked = searchParams.get('tab')
  const tab: Tab = showCostHeads && (asked === 'cost-heads' || asked === 'rates') ? asked : 'machines'
  const setTab = (next: string) => setSearchParams(next === 'machines' ? {} : { tab: next }, { replace: true })

  const removeMachine = async (m: Machine, password: string) => {
    const r = await masterApi.deleteMachine(m.id, password)
    void qc.invalidateQueries({ queryKey: ['machines'] })
    toast(r.deleted
      ? { title: `${m.code} deleted` }
      : { title: `${m.code} deactivated`, description: 'It has production or maintenance history, so it was kept (inactive) to keep those records right.' })
  }

  const machinesTable = <MachineCards canDelete={can('machines.delete')} onDelete={setDeleting} />

  const headerAction = tab === 'rates' ? undefined : tab === 'cost-heads'
    ? <Button onClick={() => costHeadsRef.current?.openCreate()}><Plus className="mr-2 h-4 w-4" />New shop cost</Button>
    : <div className="flex flex-wrap gap-2">
        {can('machines.edit') && <Button variant="outline" onClick={() => setTypesOpen(true)}><Tags className="mr-2 h-4 w-4" />Machine types</Button>}
        <MasterImportButton master="machines" />
        <Button onClick={() => navigate('/master/machines/new')}><Plus className="mr-2 h-4 w-4" />New Machine</Button>
      </div>

  return (
    <div>
      <PageHeader
        title="Machines"
        description="Your machines, what each costs per hour, and the shop costs shared across them."
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Machines' }]}
        actions={headerAction}
      />
      {showCostHeads ? (
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList>
            <TabsTrigger value="machines">Machines</TabsTrigger>
            <TabsTrigger value="rates">Hourly rates</TabsTrigger>
            <TabsTrigger value="cost-heads">Shop costs</TabsTrigger>
          </TabsList>
          <TabsContent value="machines">{machinesTable}</TabsContent>
          <TabsContent value="rates"><MachineRatesPanel /></TabsContent>
          <TabsContent value="cost-heads"><CostHeadsPanel ref={costHeadsRef} /></TabsContent>
        </Tabs>
      ) : machinesTable}

      <MachineTypesDialog open={typesOpen} onOpenChange={setTypesOpen} />
      <PasswordConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => { if (!o) setDeleting(null) }}
        title={`Delete ${deleting?.code ?? 'machine'}?`}
        description={<>
          <b>{deleting?.name}</b> is removed with its cost lines. If it already has production or maintenance history it
          is <b>deactivated</b> instead, so those records stay correct.
        </>}
        onConfirm={async (password) => { if (deleting) await removeMachine(deleting, password) }}
      />
    </div>
  )
}
