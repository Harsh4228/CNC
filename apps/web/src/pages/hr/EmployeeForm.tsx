import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Eye, EyeOff, Copy } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { hrApi, masterApi } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import type { Employee, RoleOption } from '@/types'

/** Only an Admin may create / change Admin and HR accounts (the API enforces the same). */

const mobile = z.string().trim().min(1, 'Mobile number is required')
  .refine(v => /^(\+91|0)?[6-9]\d{9}$/.test(v.replace(/[\s-]/g, '')), 'Enter a valid 10-digit mobile number')

const baseSchema = z.object({
  name: z.string().trim().min(1, 'Name is required'),
  phone: mobile,
  role: z.string().min(1, 'Pick a role'),
  password: z.string(),
  department: z.string().optional(),
  designation: z.string().optional(),
  shiftId: z.string().optional(),
  dateOfJoining: z.string().optional(),
  email: z.string().trim().email('Invalid email').or(z.literal('')).optional(),
  aadharNo: z.string().trim().regex(/^(\d{4} ?\d{4} ?\d{4})?$/, 'Aadhaar must be 12 digits').optional(),
  bankAccount: z.string().optional(),
  ifsc: z.string().trim().toUpperCase().regex(/^([A-Z]{4}0[A-Z0-9]{6})?$/, 'Invalid IFSC').optional(),
})
// New employee: the initial password is required; editing never touches the password (use "Set new password")
const createSchema = baseSchema.refine(d => d.password.length >= 8, { message: 'At least 8 characters', path: ['password'] })

export type EmployeeFormData = z.infer<typeof baseSchema>

const blank: EmployeeFormData = {
  name: '', phone: '', role: '', password: '', department: '', designation: '', shiftId: '',
  dateOfJoining: '', email: '', aadharNo: '', bankAccount: '', ifsc: '',
}

/** Roles for the dropdown — static list from the API for now (GET /hr/roles). */
export function useRoleOptions() {
  const { data = [] } = useQuery<RoleOption[]>({ queryKey: ['hr-roles'], queryFn: hrApi.getRoles, staleTime: Infinity })
  return data
}

/** Add / edit employee. Adding generates the employee ID (= login username) from the role. */
export function EmployeeFormModal({ open, onOpenChange, editing, onSubmit, isPending }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  editing: Employee | null
  onSubmit: (data: EmployeeFormData) => void
  isPending?: boolean
}) {
  const { user } = useAuth()
  const roles = useRoleOptions()
  // Admin, and roles that can manage users / employees / roles: only an Admin gives them or edits their accounts
  const isPrivilegedRole = (role?: string | null) => role === 'ADMIN' || !!roles.find((r) => r.role === role)?.privileged
  const [showPassword, setShowPassword] = useState(false)
  const { data: shiftsData } = useQuery({ queryKey: ['shifts'], queryFn: masterApi.getShifts, enabled: open })
  const shifts: { id: string; name: string }[] = Array.isArray(shiftsData) ? shiftsData : (shiftsData as any)?.items ?? []

  const { register, handleSubmit, reset, control, watch, formState: { errors } } = useForm<EmployeeFormData>({
    resolver: zodResolver(editing ? baseSchema : createSchema),
    defaultValues: blank,
  })

  useEffect(() => {
    if (!open) return
    setShowPassword(false)
    if (!editing) { reset(blank); return }
    reset({
      ...blank,
      name: editing.name ?? '',
      phone: editing.phone ?? '',
      role: editing.login?.role ?? '',
      department: editing.department ?? '',
      designation: editing.designation ?? '',
      shiftId: editing.shiftId ?? '',
      dateOfJoining: editing.dateOfJoining ? String(editing.dateOfJoining).slice(0, 10) : '',
      email: editing.email ?? '',
      aadharNo: editing.aadharNo ?? '',
      bankAccount: editing.bankAccount ?? '',
      ifsc: editing.ifsc ?? '',
    })
  }, [open, editing, reset])

  const selectedRole = roles.find(r => r.role === watch('role'))
  // A non-admin can't pick Admin / HR, and can't change the role of an Admin / HR account
  const isAdmin = user?.role === 'ADMIN'
  const roleLocked = !!editing && (!editing.login || (!isAdmin && isPrivilegedRole(editing.login.role)))
  const roleChoices = roles.filter(r => isAdmin || !r.privileged)

  return (
    <Modal open={open} onOpenChange={onOpenChange} title={editing ? `Edit Employee — ${editing.code}` : 'Add Employee'} size="lg"
      description={editing ? undefined : 'The employee ID is generated from the role and is also the login username. The employee must change the initial password at first login.'}
      footer={<>
        <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
        <Button onClick={handleSubmit(onSubmit)} disabled={isPending}>{isPending ? 'Saving…' : editing ? 'Save' : 'Create Employee & Login'}</Button>
      </>}>
      <form className="grid grid-cols-2 gap-4">
        <FormField label="Full Name" required error={errors.name?.message}><Input {...register('name')} /></FormField>
        <FormField label="Mobile No." required error={errors.phone?.message}><Input {...register('phone')} inputMode="tel" placeholder="98765 43210" /></FormField>

        <FormField label="Role" required={!editing || !!editing.login} error={errors.role?.message}>
          <Controller name="role" control={control} render={({ field }) => (
            <Select value={field.value} onValueChange={field.onChange} disabled={roleLocked}>
              <SelectTrigger><SelectValue placeholder={editing && !editing.login ? 'No login yet' : 'Select role…'} /></SelectTrigger>
              <SelectContent>
                {roleChoices.map(r => <SelectItem key={r.role} value={r.role}>{r.label} <span className="ml-1 font-mono text-xs text-muted-foreground">{r.prefix}…</span></SelectItem>)}
              </SelectContent>
            </Select>
          )} />
          {!editing && selectedRole && (
            <p className="mt-1 text-xs text-muted-foreground">Employee ID / username: <span className="font-mono">{selectedRole.prefix}</span> + 6 random digits</p>
          )}
        </FormField>

        {!editing ? (
          <FormField label="Initial Password" required error={errors.password?.message}>
            <div className="relative">
              <Input {...register('password')} type={showPassword ? 'text' : 'password'} autoComplete="new-password" placeholder="Min 8 characters" className="pr-10" />
              <button type="button" className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                onClick={() => setShowPassword(v => !v)}>
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </FormField>
        ) : <div />}

        <FormField label="Department" error={errors.department?.message}><Input {...register('department')} placeholder="Production" /></FormField>
        <FormField label="Designation" error={errors.designation?.message}><Input {...register('designation')} placeholder="CNC Operator" /></FormField>
        <FormField label="Shift" error={errors.shiftId?.message}>
          <Controller name="shiftId" control={control} render={({ field }) => (
            <Select value={field.value || 'none'} onValueChange={v => field.onChange(v === 'none' ? '' : v)}>
              <SelectTrigger><SelectValue placeholder="Select shift…" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No shift</SelectItem>
                {shifts.map(s => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
              </SelectContent>
            </Select>
          )} />
        </FormField>
        <FormField label="Date of Joining" error={errors.dateOfJoining?.message}><Input {...register('dateOfJoining')} type="date" /></FormField>
        <FormField label="Email" error={errors.email?.message}><Input {...register('email')} type="email" placeholder="Optional" /></FormField>
        <FormField label="Aadhaar No." error={errors.aadharNo?.message}><Input {...register('aadharNo')} placeholder="1234 5678 9012" /></FormField>
        <FormField label="Bank Account" error={errors.bankAccount?.message}><Input {...register('bankAccount')} /></FormField>
        <FormField label="IFSC" error={errors.ifsc?.message}><Input {...register('ifsc')} placeholder="SBIN0001234" /></FormField>
      </form>
    </Modal>
  )
}

/** Shown once after creating an employee / login or setting a new password, so HR can hand the details over. */
export function CredentialsModal({ credentials, onClose }: {
  credentials: { name: string; username: string; password: string } | null
  onClose: () => void
}) {
  const copy = () => {
    if (!credentials) return
    navigator.clipboard?.writeText(`Username: ${credentials.username}\nPassword: ${credentials.password}`)
      .then(() => toast({ title: 'Copied' }))
      .catch(() => toast({ title: 'Copy failed — note the details down', variant: 'destructive' }))
  }
  return (
    <Modal open={!!credentials} onOpenChange={(v) => { if (!v) onClose() }} title="Login details" size="sm"
      description="Give these to the employee. They must set their own password at first login. The password is not shown again."
      footer={<>
        <Button variant="outline" onClick={copy}><Copy className="mr-2 h-4 w-4" />Copy</Button>
        <Button onClick={onClose}>Done</Button>
      </>}>
      {credentials && (
        <div className="space-y-3 rounded-md border bg-muted/40 p-4 text-sm">
          <div className="flex justify-between"><span className="text-muted-foreground">Employee</span><span className="font-medium">{credentials.name}</span></div>
          <div className="flex justify-between"><span className="text-muted-foreground">Username</span><span className="font-mono text-base font-bold">{credentials.username}</span></div>
          <div className="flex justify-between"><span className="text-muted-foreground">Initial password</span><span className="font-mono text-base">{credentials.password}</span></div>
        </div>
      )}
    </Modal>
  )
}

/** Blank strings → omitted, so optional fields are left empty (the API validates the rest). */
export const cleanEmployeePayload = (d: EmployeeFormData, { withPassword }: { withPassword: boolean }) => {
  const { password, role, ...fields } = d
  const payload: Record<string, unknown> = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v === '' ? null : v]))
  if (role) payload.role = role
  if (withPassword) payload.password = password
  return payload
}
