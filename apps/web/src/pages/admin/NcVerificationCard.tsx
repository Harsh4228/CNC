// Admin → Settings: how NC programs are verified before the machine (engineering/ncVerification on the server).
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
  const save = useMutation({
    mutationFn: (value: boolean) => adminApi.updateTenantSettings({ nc_sim_second_person: value ? 'true' : 'false' }),
    onSuccess: (_d, value) => {
      qc.invalidateQueries({ queryKey: ['tenant-settings'] })
      toast({ title: value ? 'Second programmer now signs simulations' : 'The programmer may sign their own simulation' })
    },
    onError: (e: unknown) => toast({ title: 'Could not save', description: errorMessage(e), variant: 'destructive' }),
  })
  return (
    <Card>
      <CardHeader>
        <CardTitle>NC program verification</CardTitle>
        <CardDescription>Who may sign that a program passed its simulation before it goes to the machine</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex items-start justify-between gap-4">
          <Label htmlFor="nc-second-person" className="space-y-1 font-normal">
            <span className="block font-medium">A second programmer signs the simulation PASS</span>
            <span className="block text-sm text-muted-foreground">The person who wrote or uploaded the code cannot sign its PASS — another programmer checks the simulation (four-eyes check).</span>
          </Label>
          <Switch id="nc-second-person" checked={on} disabled={!settings || save.isPending} onCheckedChange={(v) => save.mutate(v)} />
        </div>
      </CardContent>
    </Card>
  )
}
