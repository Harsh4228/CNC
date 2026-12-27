import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useEffect, useRef, useState } from 'react'
import { Building2, Upload, X, HardDrive, FileText, Globe2, LayoutGrid, Tablet, SlidersHorizontal, MessageCircle } from 'lucide-react'
import { LogoCropper } from '@/components/shared/LogoCropper'
import { PageHeader } from '@/components/shared/PageHeader'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Label } from '@/components/ui/label'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { toast } from '@/components/ui/use-toast'
import { adminApi } from '@/lib/api'
import { formatBytes } from '@/lib/utils'
import { SettingsLayout, SettingsGroup, StickySaveBar, type SettingsSectionDef } from './SettingsLayout'
import { WhatsAppCard } from './WhatsAppCard'
import { CompanyRulesCard } from './CompanyRulesCard'
import { CountersCard } from './CountersCard'
import { MachineConnectionCard } from './MachineConnectionCard'
import { useAuth } from '@/hooks/useAuth'
import { OperatorAvatarCard } from './OperatorAvatarCard'
import { NcVerificationCard } from './NcVerificationCard'
import { trimLogo } from '@/lib/trimImage'
import { apiMessage } from '@/lib/errors'

const ALL_MODULES = [
  { key: 'sales', label: 'Sales & CRM' },
  { key: 'engineering', label: 'Engineering' },
  { key: 'ballooning', label: 'Ballooning' },
  { key: 'tags', label: 'Tags (lot and batch tags)' },
  { key: 'cam', label: 'CAM (code from 3D models)' },
  { key: 'procurement', label: 'Purchase' },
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

const SECTIONS: SettingsSectionDef[] = [
  { key: 'profile', label: 'Company profile', hint: 'Name, GST, address, contact', icon: Building2 },
  { key: 'documents', label: 'Logos & documents', hint: 'Logos and tax codes printed on documents', icon: FileText },
  { key: 'preferences', label: 'Language & format', hint: 'Currency, date format, timezone', icon: Globe2 },
  { key: 'modules', label: 'Modules', hint: 'Switch parts of the software on or off', icon: LayoutGrid },
  { key: 'operator', label: 'Operator tablet', hint: 'Avatars, NC check', icon: Tablet },
  { key: 'rules', label: 'Numbering & rules', hint: 'Document numbers, salary, attendance, invoicing', icon: SlidersHorizontal },
  { key: 'whatsapp', label: 'WhatsApp', hint: 'Messages to customers and staff', icon: MessageCircle },
  { key: 'storage', label: 'Storage & machines', hint: 'Space used, machine connection', icon: HardDrive },
]
/** Sections whose fields are saved together by the bottom Save bar */
const FORM_SECTIONS = ['profile', 'documents', 'preferences']

const schema = z.object({
  company_name: z.string().min(1, 'Required'),
  currency: z.string().default('INR'),
  date_format: z.string().default('DD MMM YYYY'),
  timezone: z.string().default('Asia/Kolkata'),
  logo_url: z.string().optional(),
  print_logo_url: z.string().optional(),
  gst_number: z.string().optional(),
  address: z.string().optional(),
  city: z.string().optional(),
  pincode: z.string().regex(/^([1-9]\d{5})?$/, 'PIN code is 6 digits').optional(),
  default_hsn: z.string().regex(/^(\d{4,8})?$/, 'HSN is 4 to 8 digits').optional(),
  job_work_sac: z.string().regex(/^(\d{4,8})?$/, 'SAC is 4 to 8 digits').optional(),
  phone: z.string().optional(),
  email: z.string().email('Invalid email').optional().or(z.literal('')),
})

type FormData = z.infer<typeof schema>

export default function TenantSettings() {
  const qc = useQueryClient()
  const { user } = useAuth()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [logoPreview, setLogoPreview] = useState<string>('')
  const [cropSrc, setCropSrc] = useState<string | null>(null)
  const [section, setSection] = useState('profile')

  const { data: settings, isLoading: settingsLoading } = useQuery({
    queryKey: ['tenant-settings'],
    queryFn: adminApi.getTenantSettings,
  })
  // Storage the company uses (sent with the settings; set by the plan, not editable here)
  const storage = settings as { storageUsedBytes?: number; storageLimitGb?: number | null } | undefined

  const { data: modules, isLoading: modulesLoading } = useQuery({
    queryKey: ['module-toggles'],
    queryFn: adminApi.getModuleToggles,
  })

  const isLoading = settingsLoading || modulesLoading

  const { register, handleSubmit, setValue, reset, watch, formState: { errors, isDirty } } = useForm<FormData>({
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
        print_logo_url: settings.print_logo_url || '',
        gst_number: settings.gst_number || '',
        address: settings.address || '',
        city: settings.city || '',
        pincode: settings.pincode || '',
        default_hsn: settings.default_hsn || '',
        job_work_sac: settings.job_work_sac || '',
        phone: settings.phone || '',
        email: settings.email || '',
      })
      if (settings.logo_url) setLogoPreview(settings.logo_url)
    }
  }, [settings, reset])

  // Document logo: printed on challans, POs, receipts… — white margins trimmed, no square crop (it is wide)
  const printLogoInput = useRef<HTMLInputElement>(null)
  const printLogo = watch('print_logo_url')
  const handlePrintLogoFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const reader = new FileReader()
    reader.onload = async (ev) => {
      try {
        const trimmed = await trimLogo(ev.target?.result as string)
        setValue('print_logo_url', trimmed, { shouldDirty: true })
      } catch {
        toast({ title: 'Could not read that image', description: 'Use a PNG, JPG or SVG file.', variant: 'destructive' })
      }
    }
    reader.readAsDataURL(file)
  }

  const handleLogoFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = (ev) => setCropSrc(ev.target?.result as string)
    reader.readAsDataURL(file)
    // reset so the same file can be re-selected after clearing
    e.target.value = ''
  }

  const handleCropConfirm = (dataUrl: string) => {
    setLogoPreview(dataUrl)
    setValue('logo_url', dataUrl, { shouldDirty: true })
    setCropSrc(null)
  }

  const clearLogo = () => {
    setLogoPreview('')
    setValue('logo_url', '', { shouldDirty: true })
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const saveMutation = useMutation({
    mutationFn: adminApi.updateTenantSettings,
    onSuccess: () => {
      // New name / logo: sign-in pages, sidebar and prints pick them up now
      void qc.invalidateQueries({ queryKey: ['brand'] })
      qc.invalidateQueries({ queryKey: ['tenant-settings'] })
      toast({ title: 'Settings saved' })
    },
    onError: (e: unknown) => toast({ title: 'Error', description: apiMessage(e), variant: 'destructive' }),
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

  if (isLoading) return <MachineLoader label="Loading settings..." />

  const showBar = FORM_SECTIONS.includes(section)
  const discard = () => {
    if (!settings) return
    reset(); setLogoPreview(settings.logo_url || '')
  }

  return (
    <>
    <div className="space-y-4">
      <PageHeader
        title="Company settings"
        description="Your company details, modules and rules"
        breadcrumbs={[{ label: 'Admin' }, { label: 'Settings' }]}
      />

      <SettingsLayout sections={SECTIONS} active={section} onChange={setSection}>
        {section === 'profile' && (
          <SettingsGroup title="Company profile" hint="Printed on invoices, e-invoices and e-way bills.">
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Company name" required error={errors.company_name?.message}>
                <Input {...register('company_name')} />
              </FormField>
              <FormField label="GST number" error={errors.gst_number?.message}>
                <Input {...register('gst_number')} placeholder="e.g. 24AAAAA0000A1Z5" />
              </FormField>
              <div className="sm:col-span-2">
                <FormField label="Address" error={errors.address?.message}>
                  <Input {...register('address')} />
                </FormField>
              </div>
              <FormField label="City / town" error={errors.city?.message} hint="Printed on e-invoices and e-way bills">
                <Input {...register('city')} placeholder="Ahmedabad" />
              </FormField>
              <FormField label="PIN code" error={errors.pincode?.message}>
                <Input {...register('pincode')} inputMode="numeric" maxLength={6} placeholder="382445" />
              </FormField>
              <FormField label="Phone" error={errors.phone?.message}>
                <Input {...register('phone')} />
              </FormField>
              <FormField label="Email" error={errors.email?.message}>
                <Input {...register('email')} type="email" />
              </FormField>
            </div>
          </SettingsGroup>
        )}

        {section === 'documents' && (
          <>
            <SettingsGroup title="Logos" hint="The company logo shows in the sidebar and on sign-in. The document logo is printed on paperwork.">
              <div className="grid gap-5 md:grid-cols-2">
                <div className="space-y-1.5">
                <label className="text-sm font-medium">Company Logo</label>
                <input type="hidden" {...register('logo_url')} />
                <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleLogoFile} />
                {logoPreview ? (
                  <div className="flex items-center gap-3 p-3 border rounded-lg bg-muted/40">
                    <img src={logoPreview} alt="logo" className="h-12 w-12 rounded-md object-contain border bg-white p-1" />
                    <div className="flex-1 text-sm text-muted-foreground">Logo uploaded</div>
                    <button type="button" onClick={clearLogo} className="text-muted-foreground hover:text-destructive">
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-border py-6 text-sm text-muted-foreground hover:border-primary hover:text-primary transition-colors"
                  >
                    <Upload className="h-4 w-4" />
                    Click to upload logo (PNG, SVG, JPG)
                  </button>
                )}
                {errors.logo_url && <p className="text-xs text-destructive">{errors.logo_url.message}</p>}
              </div>
                <div className="space-y-1.5">
                <label className="text-sm font-medium">Document logo</label>
                <p className="text-xs text-muted-foreground">Printed on challans, purchase orders, goods receipts and other documents. White margins are cut away when you upload. Blank = the company logo.</p>
                <input type="hidden" {...register('print_logo_url')} />
                <input ref={printLogoInput} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="hidden" onChange={handlePrintLogoFile} />
                {printLogo ? (
                  <div className="flex items-center gap-3 rounded-lg border bg-muted/40 p-3">
                    <img src={printLogo} alt="Document logo" className="h-14 max-w-[220px] rounded-md border bg-white object-contain p-1" />
                    <button type="button" className="text-sm text-primary hover:underline" onClick={() => printLogoInput.current?.click()}>Change</button>
                    <button type="button" onClick={() => setValue('print_logo_url', '', { shouldDirty: true })} className="ml-auto text-muted-foreground hover:text-destructive" aria-label="Remove the document logo">
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <button type="button" onClick={() => printLogoInput.current?.click()}
                    className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-border py-6 text-sm text-muted-foreground transition-colors hover:border-primary hover:text-primary">
                    <Upload className="h-4 w-4" />Upload document logo (PNG, JPG, SVG)
                  </button>
                )}
              </div>
              </div>
            </SettingsGroup>
            <SettingsGroup title="Tax codes" hint="Printed on every tax invoice line. An older item with its own code keeps it.">
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField label="HSN for your parts" hint="Invoices of in-house items" error={errors.default_hsn?.message}>
                  <Input {...register('default_hsn')} inputMode="numeric" maxLength={8} className="font-mono" placeholder="e.g. 8483" />
                </FormField>
                <FormField label="SAC for job work" hint="Invoices of job-work items" error={errors.job_work_sac?.message}>
                  <Input {...register('job_work_sac')} inputMode="numeric" maxLength={8} className="font-mono" placeholder="e.g. 998898" />
                </FormField>
              </div>
            </SettingsGroup>
          </>
        )}

        {section === 'preferences' && (
          <SettingsGroup title="Language & format" hint="How money, dates and times are shown.">
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Currency">
              <Select onValueChange={(v) => setValue('currency', v, { shouldDirty: true })} defaultValue={settings?.currency || 'INR'}>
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
              <Select onValueChange={(v) => setValue('date_format', v, { shouldDirty: true })} defaultValue={settings?.date_format || 'DD MMM YYYY'}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="DD MMM YYYY">DD MMM YYYY (01 Jan 2025)</SelectItem>
                  <SelectItem value="DD/MM/YYYY">DD/MM/YYYY</SelectItem>
                  <SelectItem value="MM/DD/YYYY">MM/DD/YYYY</SelectItem>
                  <SelectItem value="YYYY-MM-DD">YYYY-MM-DD (ISO)</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Timezone" hint="Every day, shift and month in reports, attendance and salary starts on this clock">
              <Select onValueChange={(v) => setValue('timezone', v, { shouldDirty: true })} defaultValue={settings?.timezone || 'Asia/Kolkata'}>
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
            </div>
          </SettingsGroup>
        )}

        {section === 'modules' && (
          <SettingsGroup title="Modules" hint="Switch parts of the software on or off for your company. Changes apply at once.">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {ALL_MODULES.map((mod) => {
                const isEnabled = enabledModules.includes(mod.key)
                return (
                  <div key={mod.key} className="flex items-center justify-between gap-3 rounded-lg border p-3">
                    <Label htmlFor={`mod-${mod.key}`} className="min-w-0 cursor-pointer break-words text-sm font-medium">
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
          </SettingsGroup>
        )}

        {section === 'operator' && (
          <>
            <OperatorAvatarCard />
            <NcVerificationCard />
          </>
        )}

        {section === 'rules' && (
          <>
            <CompanyRulesCard />
            <CountersCard />
          </>
        )}

        {section === 'whatsapp' && <WhatsAppCard />}

        {section === 'storage' && (
          <>
            {storage?.storageUsedBytes != null && (() => {
        const usedBytes = storage.storageUsedBytes
        const limitGb = storage.storageLimitGb ?? null
        const usedGb = usedBytes / (1024 * 1024 * 1024)
        const pct = limitGb ? Math.min(100, (usedGb / limitGb) * 100) : null
        // A sliver stays visible once anything is stored, however small next to the limit
        const barPct = pct == null ? null : usedBytes > 0 ? Math.max(pct, 1) : 0
        const color = pct == null ? '' : pct >= 95 ? 'bg-destructive' : pct >= 80 ? 'bg-amber-500' : 'bg-emerald-500'
        return (
          <SettingsGroup title="Storage" hint="Space your company uses. The plan sets the limit.">
            <div className="space-y-2">
              <p className="text-sm text-muted-foreground">
                {limitGb && pct != null
                  ? <><span className="font-semibold text-foreground">{formatBytes(usedBytes)}</span> used of {limitGb} GB ({pct < 0.1 && usedBytes > 0 ? '<0.1' : pct.toFixed(1)}%)</>
                  : <><span className="font-semibold text-foreground">{formatBytes(usedBytes)}</span> used</>}
              </p>
              {barPct != null && (
                <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-muted">
                  <div className={`h-full rounded-full transition-all ${color}`} style={{ width: `${barPct}%` }} />
                </div>
              )}
            </div>
          </SettingsGroup>
        )
      })()}
            {user?.company?.modules.includes('machine_connect') && <MachineConnectionCard />}
          </>
        )}

        {showBar && (
          <StickySaveBar dirty={isDirty} saving={saveMutation.isPending} onSave={handleSubmit((d) => saveMutation.mutate(d))} onDiscard={discard} label="Save settings" />
        )}
      </SettingsLayout>
    </div>

    {cropSrc && (
      <LogoCropper
        src={cropSrc}
        onConfirm={handleCropConfirm}
        onCancel={() => setCropSrc(null)}
      />
    )}
    </>
  )
}
