import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useEffect } from 'react'
import { Save, Building2 } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { toast } from '@/components/ui/use-toast'
import { adminApi } from '@/lib/api'
import { StopReasonsCard } from './StopReasonsCard'
import { OperatorAvatarCard } from './OperatorAvatarCard'

const ALL_MODULES = [
  { key: 'sales', label: 'Sales & CRM' },
  { key: 'engineering', label: 'Engineering' },
  { key: 'procurement', label: 'Procurement' },
  { key: 'stores', label: 'Stores / Inventory' },
  { key: 'production', label: 'Production' },
  { key: 'quality', label: 'Quality' },
  { key: 'toolroom', label: 'Tool Room' },
  { key: 'maintenance', label: 'Maintenance' },
  { key: 'dispatch', label: 'Dispatch' },
  { key: 'finance', label: 'Finance' },
  { key: 'hr', label: 'HR' },
  { key: 'safety', label: 'Safety' },
  { key: 'reports', label: 'Reports' },
  { key: 'portal', label: 'Customer Portal' },
]

const schema = z.object({
  company_name: z.string().min(1, 'Required'),
  currency: z.string().default('INR'),
  date_format: z.string().default('DD MMM YYYY'),
  timezone: z.string().default('Asia/Kolkata'),
  logo_url: z.string().url('Invalid URL').optional().or(z.literal('')),
  gst_number: z.string().optional(),
  address: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().email('Invalid email').optional().or(z.literal('')),
})

type FormData = z.infer<typeof schema>

export default function TenantSettings() {
  const qc = useQueryClient()

  const { data: settings } = useQuery({
    queryKey: ['tenant-settings'],
    queryFn: adminApi.getTenantSettings,
  })

  const { data: modules } = useQuery({
    queryKey: ['module-toggles'],
    queryFn: adminApi.getModuleToggles,
  })

  const { register, handleSubmit, setValue, reset, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
  })

  useEffect(() => {
    if (settings) {
      reset({
        company_name: settings.company_name || '',
        currency: settings.currency || 'INR',
        date_format: settings.date_format || 'DD MMM YYYY',
        timezone: settings.timezone || 'Asia/Kolkata',
        logo_url: settings.logo_url || '',
        gst_number: settings.gst_number || '',
        address: settings.address || '',
        phone: settings.phone || '',
        email: settings.email || '',
      })
    }
  }, [settings, reset])

  const saveMutation = useMutation({
    mutationFn: adminApi.updateTenantSettings,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tenant-settings'] })
      toast({ title: 'Settings saved' })
    },
    onError: (e: any) => toast({ title: 'Error', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  const toggleModuleMutation = useMutation({
    mutationFn: adminApi.updateModuleToggles,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['module-toggles'] })
      toast({ title: 'Module settings updated' })
    },
  })

  const enabledModules: string[] = modules?.enabled || []

  const handleModuleToggle = (moduleKey: string, enabled: boolean) => {
    const updated = enabled
      ? [...enabledModules, moduleKey]
      : enabledModules.filter((m) => m !== moduleKey)
    toggleModuleMutation.mutate({ enabled: updated })
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Tenant Settings"
        description="Configure company profile, modules and system preferences"
        breadcrumbs={[{ label: 'Admin' }, { label: 'Settings' }]}
        actions={
          <Button onClick={handleSubmit((d) => saveMutation.mutate(d))} disabled={saveMutation.isPending}>
            <Save className="mr-2 h-4 w-4" />
            {saveMutation.isPending ? 'Saving...' : 'Save Settings'}
          </Button>
        }
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Building2 className="h-5 w-5" />
              <CardTitle>Company Profile</CardTitle>
            </div>
            <CardDescription>Basic information about your company</CardDescription>
          </CardHeader>
          <CardContent>
            <form className="space-y-4">
              <FormField label="Company Name" required error={errors.company_name?.message}>
                <Input {...register('company_name')} />
              </FormField>
              <FormField label="GST Number" error={errors.gst_number?.message}>
                <Input {...register('gst_number')} placeholder="e.g. 24AAAAA0000A1Z5" />
              </FormField>
              <FormField label="Address" error={errors.address?.message}>
                <Input {...register('address')} />
              </FormField>
              <div className="grid grid-cols-2 gap-3">
                <FormField label="Phone" error={errors.phone?.message}>
                  <Input {...register('phone')} />
                </FormField>
                <FormField label="Email" error={errors.email?.message}>
                  <Input {...register('email')} type="email" />
                </FormField>
              </div>
              <FormField label="Logo URL" error={errors.logo_url?.message}>
                <Input {...register('logo_url')} placeholder="https://..." />
              </FormField>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>System Preferences</CardTitle>
            <CardDescription>Localization and format settings</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <FormField label="Currency">
              <Select onValueChange={(v) => setValue('currency', v)} defaultValue={settings?.currency || 'INR'}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="INR">INR — Indian Rupee (₹)</SelectItem>
                  <SelectItem value="USD">USD — US Dollar ($)</SelectItem>
                  <SelectItem value="EUR">EUR — Euro (€)</SelectItem>
                  <SelectItem value="GBP">GBP — British Pound (£)</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Date Format">
              <Select onValueChange={(v) => setValue('date_format', v)} defaultValue={settings?.date_format || 'DD MMM YYYY'}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="DD MMM YYYY">DD MMM YYYY (01 Jan 2025)</SelectItem>
                  <SelectItem value="DD/MM/YYYY">DD/MM/YYYY</SelectItem>
                  <SelectItem value="MM/DD/YYYY">MM/DD/YYYY</SelectItem>
                  <SelectItem value="YYYY-MM-DD">YYYY-MM-DD (ISO)</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Timezone">
              <Select onValueChange={(v) => setValue('timezone', v)} defaultValue={settings?.timezone || 'Asia/Kolkata'}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="Asia/Kolkata">Asia/Kolkata (IST +5:30)</SelectItem>
                  <SelectItem value="UTC">UTC</SelectItem>
                  <SelectItem value="America/New_York">America/New_York (EST)</SelectItem>
                  <SelectItem value="Europe/London">Europe/London (GMT)</SelectItem>
                  <SelectItem value="Asia/Dubai">Asia/Dubai (GST +4)</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
          </CardContent>
        </Card>
      </div>

      <OperatorAvatarCard />

      <Card>
        <CardHeader>
          <CardTitle>Module Access</CardTitle>
          <CardDescription>Enable or disable modules for your organization</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
            {ALL_MODULES.map((mod) => {
              const isEnabled = enabledModules.includes(mod.key)
              return (
                <div key={mod.key} className="flex items-center justify-between p-3 border rounded-lg">
                  <Label htmlFor={`mod-${mod.key}`} className="text-sm font-medium cursor-pointer">
                    {mod.label}
                  </Label>
                  <Switch
                    id={`mod-${mod.key}`}
                    checked={isEnabled}
                    onCheckedChange={(checked) => handleModuleToggle(mod.key, checked)}
                    disabled={toggleModuleMutation.isPending}
                  />
                </div>
              )
            })}
          </div>
        </CardContent>
      </Card>

      <StopReasonsCard />
    </div>
  )
}
