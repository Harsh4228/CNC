// Admin → Settings: how NC programs are verified before the machine (engineering/ncVerification on the server), and
// whether a work order needs a released program or work instruction on every machining step (engineering/controlDocuments).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { toast } from '@/components/ui/use-toast'
import { adminApi } from '@/lib/api'
import { errorMessage } from '@/lib/platformApi'

export function NcVerificationCard() {
  const qc = useQueryClient()
  const { data: settings } = useQuery<Record<string, string>>({ queryKey: ['tenant-settings'], queryFn: adminApi.getTenantSettings })
  const on = settings?.nc_sim_second_person === 'true'
  const docsOn = settings?.release_needs_control_doc === 'true'
  const save = useMutation({
    mutationFn: ({ key, value }: { key: 'nc_sim_second_person' | 'release_needs_control_doc'; value: boolean }) =>
      adminApi.updateTenantSettings({ [key]: value ? 'true' : 'false' }),
    onSuccess: (_d, { key, value }) => {
      qc.invalidateQueries({ queryKey: ['tenant-settings'] })
      toast({
        title: key === 'nc_sim_second_person'
          ? (value ? 'Second programmer now signs simulations' : 'The programmer may sign their own simulation')
          : (value ? 'Work orders now need a released program or work instruction on every machining step' : 'Work orders can be released without them'),
      })
    },
    onError: (e: unknown) => toast({ title: 'Could not save', description: errorMessage(e), variant: 'destructive' }),
  })
  return (
    <Card>
      <CardHeader>
        <CardTitle>NC programs and work instructions</CardTitle>
        <CardDescription>How a program is verified before the machine, and what a work order needs before release</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-start justify-between gap-4">
          <Label htmlFor="nc-second-person" className="space-y-1 font-normal">
            <span className="block font-medium">A second programmer signs the simulation PASS</span>
            <span className="block text-sm text-muted-foreground">The person who wrote or uploaded the code cannot sign its PASS — another programmer checks the simulation (four-eyes check).</span>
          </Label>
          <Switch id="nc-second-person" checked={on} disabled={!settings || save.isPending} onCheckedChange={(v) => save.mutate({ key: 'nc_sim_second_person', value: v })} />
        </div>
        <div className="flex items-start justify-between gap-4 border-t pt-4">
          <Label htmlFor="release-needs-doc" className="space-y-1 font-normal">
            <span className="block font-medium">Every machining step needs a released program or work instruction</span>
            <span className="block text-sm text-muted-foreground">A work order is not released while a machining step has no released NC program (or one sent for prove-out) and no released work instruction.</span>
          </Label>
          <Switch id="release-needs-doc" checked={docsOn} disabled={!settings || save.isPending} onCheckedChange={(v) => save.mutate({ key: 'release_needs_control_doc', value: v })} />
        </div>
      </CardContent>
    </Card>
  )
}
