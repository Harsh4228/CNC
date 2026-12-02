// Admin → Operator panel: what the operator's tablet offers — the work timer buttons (Setup, Load, Cycle…) and the
// machine pause / stop reasons. The tablet's job screen shows exactly these.
import { PageHeader } from '@/components/shared/PageHeader'
import { StopReasonsCard } from './StopReasonsCard'
import { WorkTimersCard } from './WorkTimersCard'

export default function OperatorPanelSettings() {
  return (
    <div className="space-y-6">
      <PageHeader title="Operator panel" description="The work timers and the machine pause / stop reasons the operator's tablet shows"
        breadcrumbs={[{ label: 'Admin' }, { label: 'Operator panel' }]} />
      <WorkTimersCard />
      <StopReasonsCard />
    </div>
  )
}
