import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { Eye, EyeOff } from 'lucide-react'
import { FormPage } from '@/components/shared/FormPage'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { hrApi, masterApi } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import type { Employee } from '@/types'
import {
  CredentialsModal, useRoleOptions, cleanEmployeePayload, baseSchema, createSchema, blankEmployee, usesPin, type EmployeeFormData, type Credentials,
} from './EmployeeForm'

/** Add employee (/hr/employees/new) or edit employee (/hr/employees/:id/edit). */
export default function EmployeeFormPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { user } = useAuth()
  const roles = useRoleOptions()
  const [showPassword, setShowPassword] = useState(false)
  const [credentials, setCredentials] = useState<Credentials | null>(null)

  const { data: editing, isLoading } = useQuery<Employee>({
    queryKey: ['hr-employee', id],
    queryFn: () => hrApi.getEmployee(id!),
    enabled: !!id,
  })
  const { data: shiftsData } = useQuery({ queryKey: ['shifts'], queryFn: masterApi.getShifts })
  const shifts: { id: string; name: string }[] = Array.isArray(shiftsData) ? shiftsData : (shiftsData as any)?.items ?? []

  // Admin, and roles that can manage users / employees / roles: only an Admin gives them or edits their accounts
  const isPrivilegedRole = (role?: string | null) => role === 'ADMIN' || !!roles.find((r) => r.role === role)?.privileged

  const { register, handleSubmit, reset, control, watch, formState: { errors } } = useForm<EmployeeFormData>({
    resolver: zodResolver(id ? baseSchema : createSchema),
    defaultValues: blankEmployee,
  })

  useEffect(() => {
    if (!editing) return
    reset({
      ...blankEmployee,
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
  }, [editing, reset])

  const mutation = useMutation({
    mutationFn: (d: EmployeeFormData) => {
      if (!id) return hrApi.createEmployee(cleanEmployeePayload(d, { withPassword: true }))
      const payload = cleanEmployeePayload(d, { withPassword: false })
      // Only send the role when it changes (changing an Admin / HR role is Admin-only)
      if (!editing?.login || payload.role === editing.login.role) delete payload.role
      return hrApi.updateEmployee(id, payload)
    },
    onSuccess: (emp: Employee, d) => {
      qc.invalidateQueries({ queryKey: ['hr-employees'] })
      qc.invalidateQueries({ queryKey: ['employees'] })
      if (!id) setCredentials(usesPin(d.role)
        ? { name: emp.name, username: emp.login?.username ?? emp.code, password: d.tabletPin, pin: true }
        : { name: emp.name, username: emp.login?.username ?? emp.code, password: d.password })
      else {
        qc.invalidateQueries({ queryKey: ['hr-employee', id] })
        toast({ title: 'Employee updated' })
        navigate(`/hr/employees/${id}`)
      }
    },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  const selectedRole = roles.find((r) => r.role === watch('role'))
  // A non-admin can't pick Admin / HR, and can't change the role of an Admin / HR account
  const isAdmin = user?.role === 'ADMIN'
  const roleLocked = !!id && !!editing && (!editing.login || (!isAdmin && isPrivilegedRole(editing.login.role)))
  const roleChoices = roles.filter((r) => isAdmin || !r.privileged)

  if (id && isLoading) return <MachineLoader label="Loading employee..." />
  if (id && !editing) return <div className="p-6 text-sm text-muted-foreground">Employee not found.</div>

  return (
    <>
      <FormPage
        title={editing ? `Edit Employee — ${editing.code}` : 'Add Employee'}
        description={editing ? undefined : 'The employee ID is generated from the role and is also the login username. Operators sign in on the tablet with a PIN; everyone else with a password they change at first login.'}
        breadcrumbs={[{ label: 'HR' }, { label: 'Employees', href: '/hr/employees' }, { label: editing ? 'Edit' : 'New' }]}
        backTo={editing ? `/hr/employees/${id}` : '/hr/employees'}
        onSubmit={handleSubmit((d) => mutation.mutate(d))}
        saving={mutation.isPending}
        submitLabel={editing ? 'Save' : 'Create Employee & Login'}
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FormField label="Full Name" required error={errors.name?.message}><Input {...register('name')} /></FormField>
          <FormField label="Mobile No." required error={errors.phone?.message}><Input {...register('phone')} inputMode="tel" placeholder="98765 43210" /></FormField>

          <FormField label="Role" required={!editing || !!editing.login} error={errors.role?.message}>
            <Controller name="role" control={control} render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange} disabled={roleLocked}>
                <SelectTrigger><SelectValue placeholder={editing && !editing.login ? 'No login yet' : 'Select role…'} /></SelectTrigger>
                <SelectContent>
                  {roleChoices.map((r) => <SelectItem key={r.role} value={r.role}>{r.label} <span className="ml-1 font-mono text-xs text-muted-foreground">{r.prefix}…</span></SelectItem>)}
                </SelectContent>
              </Select>
            )} />
            {!editing && selectedRole && (
              <p className="mt-1 text-xs text-muted-foreground">Employee ID / username: <span className="font-mono">{selectedRole.prefix}</span> + 6 random digits</p>
            )}
          </FormField>

          {!editing && usesPin(watch('role')) ? (
            <FormField label="Tablet PIN" required hint="4 to 6 digits. Operators sign in on the tablet with this; they never use a password." error={errors.tabletPin?.message}>
              <Input {...register('tabletPin')} type={showPassword ? 'text' : 'password'} inputMode="numeric" maxLength={6} autoComplete="new-password" placeholder="e.g. 4821" />
            </FormField>
          ) : !editing ? (
            <FormField label="Initial Password" required error={errors.password?.message}>
              <div className="relative">
                <Input {...register('password')} type={showPassword ? 'text' : 'password'} autoComplete="new-password" placeholder="Min 8 characters" className="pr-10" />
                <button type="button" className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  onClick={() => setShowPassword((v) => !v)}>
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </FormField>
          ) : <div />}

          <FormField label="Department" error={errors.department?.message}><Input {...register('department')} placeholder="Production" /></FormField>
          <FormField label="Designation" error={errors.designation?.message}><Input {...register('designation')} placeholder="CNC Operator" /></FormField>
          <FormField label="Shift" error={errors.shiftId?.message}>
            <Controller name="shiftId" control={control} render={({ field }) => (
              <Select value={field.value || 'none'} onValueChange={(v) => field.onChange(v === 'none' ? '' : v)}>
                <SelectTrigger><SelectValue placeholder="Select shift…" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No shift</SelectItem>
                  {shifts.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                </SelectContent>
              </Select>
            )} />
          </FormField>
          <FormField label="Date of Joining" error={errors.dateOfJoining?.message}><Input {...register('dateOfJoining')} type="date" /></FormField>
          <FormField label="Email" error={errors.email?.message}><Input {...register('email')} type="email" placeholder="Optional" /></FormField>
          <FormField label="Aadhaar No." error={errors.aadharNo?.message}><Input {...register('aadharNo')} placeholder="1234 5678 9012" /></FormField>
          <FormField label="Bank Account" error={errors.bankAccount?.message}><Input {...register('bankAccount')} /></FormField>
          <FormField label="IFSC" error={errors.ifsc?.message}><Input {...register('ifsc')} placeholder="SBIN0001234" /></FormField>
        </div>
      </FormPage>
      {/* Shown once after adding an employee; closing it returns to the list */}
      <CredentialsModal credentials={credentials} onClose={() => { setCredentials(null); navigate('/hr/employees') }} />
    </>
  )
}
