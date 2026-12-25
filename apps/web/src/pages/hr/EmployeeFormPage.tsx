import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { FormPage } from '@/components/shared/FormPage'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { hrApi, masterApi } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import type { Employee } from '@/types'
import { PasswordInput } from '@/components/auth/PasswordInput'
import { SearchPicker } from '@/components/production/board/pickers'
import {
  CredentialsModal, useRoleOptions, cleanEmployeePayload, baseSchema, createSchema, fromLoginSchema, blankEmployee, usesPin, type EmployeeFormData, type Credentials,
} from './EmployeeForm'
import { apiMessage } from '@/lib/errors'
import { DateInput } from '@/components/ui/date-input'

/** Add employee (/hr/employees/new) or edit employee (/hr/employees/:id/edit). */
export default function EmployeeFormPage() {
  const { id = '' } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { user } = useAuth()
  const roles = useRoleOptions()
  const [credentials, setCredentials] = useState<Credentials | null>(null)
  // New employee: a brand-new person (with a new login), or the person behind a login made in Admin → User Management
  const [mode, setMode] = useState<'new' | 'login'>('new')
  const [loginId, setLoginId] = useState('')
  const modeRef = useRef(mode)
  modeRef.current = mode
  const { data: freeLogins = [] } = useQuery({ queryKey: ['hr-logins-without-employee'], queryFn: hrApi.getLoginsWithoutEmployee, enabled: !id })
  const chosenLogin = freeLogins.find((l) => l.id === loginId)

  const { data: editing, isLoading } = useQuery<Employee>({
    queryKey: ['hr-employee', id],
    queryFn: () => hrApi.getEmployee(id),
    enabled: !!id,
  })
  const { data: shiftsData } = useQuery({ queryKey: ['shifts'], queryFn: masterApi.getShifts })
  const shifts: { id: string; name: string; startTime?: string; endTime?: string }[] = Array.isArray(shiftsData) ? shiftsData : (shiftsData as any)?.items ?? []

  // Admin, and roles that can manage users / employees / roles: only an Admin gives them or edits their accounts
  const isPrivilegedRole = (role?: string | null) => role === 'ADMIN' || !!roles.find((r) => r.role === role)?.privileged

  const { register, handleSubmit, reset, control, watch, setValue, formState: { errors } } = useForm<EmployeeFormData>({
    // From an existing login: no password (the login has one); an operator still needs a tablet PIN
    resolver: (values, ctx, opts) => zodResolver(id ? baseSchema : modeRef.current === 'login' ? fromLoginSchema : createSchema)(values, ctx, opts),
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
      biometricId: editing.biometricId ?? '',
    })
  }, [editing, reset])

  const mutation = useMutation({
    mutationFn: (d: EmployeeFormData) => {
      if (!id && mode === 'login') {
        if (!chosenLogin) throw new Error('Pick the login this employee is for')
        const { role: _role, ...fields } = cleanEmployeePayload(d, { withPassword: false })
        return hrApi.createEmployeeFromLogin({ ...fields, userId: chosenLogin.id, ...(usesPin(chosenLogin.role) ? { tabletPin: d.tabletPin } : {}) })
      }
      if (!id) return hrApi.createEmployee(cleanEmployeePayload(d, { withPassword: true }))
      const payload = cleanEmployeePayload(d, { withPassword: false })
      // Only send the role when it changes (changing an Admin / HR role is Admin-only)
      if (!editing?.login || payload.role === editing.login.role) delete payload.role
      return hrApi.updateEmployee(id, payload)
    },
    onSuccess: (emp: Employee, d) => {
      qc.invalidateQueries({ queryKey: ['hr-employees'] })
      qc.invalidateQueries({ queryKey: ['employees'] })
      if (!id && mode === 'login') {
        qc.invalidateQueries({ queryKey: ['hr-logins-without-employee'] })
        qc.invalidateQueries({ queryKey: ['admin-users'] })
        toast({ title: `${emp.name} added — ${emp.code}`, description: 'Linked to the existing login; it keeps its password.' })
        navigate(`/hr/employees/${emp.id}`)
      } else if (!id) setCredentials(usesPin(d.role)
        ? { name: emp.name, username: emp.login?.username ?? emp.code, password: d.tabletPin, pin: true }
        : { name: emp.name, username: emp.login?.username ?? emp.code, password: d.password })
      else {
        qc.invalidateQueries({ queryKey: ['hr-employee', id] })
        toast({ title: 'Employee updated' })
        navigate(`/hr/employees/${id}`)
      }
    },
    onError: (error: unknown) => toast({ title: 'Error', description: apiMessage(error), variant: 'destructive' }),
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
        submitLabel={editing ? 'Save' : mode === 'login' ? 'Create Employee' : 'Create Employee & Login'}
      >
        {!editing && freeLogins.length > 0 && (
          <div className="mb-4 space-y-3 rounded-lg border bg-muted/30 p-3">
            <div role="radiogroup" aria-label="Who is this employee" className="flex flex-wrap gap-2">
              {([['new', 'New person (new login)'], ['login', `For an existing login (${freeLogins.length} without employee)`]] as const).map(([m, label]) => (
                <button key={m} type="button" role="radio" aria-checked={mode === m}
                  onClick={() => { setMode(m); if (m === 'new') setLoginId('') }}
                  className={`rounded-md border px-3 py-1.5 text-sm ${mode === m ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-muted'}`}>
                  {label}
                </button>
              ))}
            </div>
            {mode === 'login' && (
              <FormField label="Login made in Admin → User Management" required hint="The person's details are added to it; the login keeps its password">
                <Select value={loginId || undefined} onValueChange={(v) => { setLoginId(v); const l = freeLogins.find((x) => x.id === v); if (l) setValue('role', l.role, { shouldValidate: true }) }}>
                  <SelectTrigger aria-label="Login"><SelectValue placeholder="Select login…" /></SelectTrigger>
                  <SelectContent>
                    {freeLogins.map((l) => <SelectItem key={l.id} value={l.id}>{l.username ?? l.email} · {l.role}</SelectItem>)}
                  </SelectContent>
                </Select>
              </FormField>
            )}
          </div>
        )}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FormField label="Full Name" required error={errors.name?.message}><Input {...register('name')} /></FormField>
          <FormField label="Mobile No." required error={errors.phone?.message}><Input {...register('phone')} inputMode="tel" placeholder="98765 43210" /></FormField>

          <FormField label="Role" required={!editing || !!editing.login} error={errors.role?.message}>
            <Controller name="role" control={control} render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange} disabled={roleLocked || mode === 'login'}>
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

          {!editing && mode === 'login' ? (usesPin(watch('role')) ? (
            <FormField label="Tablet PIN" required hint="4 to 6 digits. Operators sign in on the tablet with this; they never use a password." error={errors.tabletPin?.message}>
              <PasswordInput {...register('tabletPin')} noun="PIN" inputMode="numeric" maxLength={6} autoComplete="off" placeholder="e.g. 4821" />
            </FormField>
          ) : <div />) : !editing && usesPin(watch('role')) ? (
            <FormField label="Tablet PIN" required hint="4 to 6 digits. Operators sign in on the tablet with this; they never use a password." error={errors.tabletPin?.message}>
              <PasswordInput {...register('tabletPin')} noun="PIN" inputMode="numeric" maxLength={6} autoComplete="off" placeholder="e.g. 4821" />
            </FormField>
          ) : !editing ? (
            <FormField label="Initial Password" required error={errors.password?.message}>
              <PasswordInput {...register('password')} autoComplete="new-password" placeholder="At least 8 characters" />
            </FormField>
          ) : <div />}

          <FormField label="Department" error={errors.department?.message}><Input {...register('department')} placeholder="Production" /></FormField>
          <FormField label="Designation" error={errors.designation?.message}><Input {...register('designation')} placeholder="CNC Operator" /></FormField>
          <FormField label="Shift" error={errors.shiftId?.message}>
            <Controller name="shiftId" control={control} render={({ field }) => (
              <SearchPicker value={field.value || ''} onChange={field.onChange} createEntity="shift" addButtonSize="default"
                placeholder="Select shift…" clearLabel="No shift" emptyText="No shift matches" className="h-9"
                options={shifts.map((s) => ({ value: s.id, label: s.name, sub: s.startTime && s.endTime ? `${String(s.startTime).slice(0, 5)}–${String(s.endTime).slice(0, 5)}` : undefined }))} />
            )} />
          </FormField>
          <FormField label="Date of Joining" error={errors.dateOfJoining?.message}><DateInput {...register('dateOfJoining')} /></FormField>
          <FormField label="Email" error={errors.email?.message}><Input {...register('email')} type="email" placeholder="Optional" /></FormField>
          <FormField label="Aadhaar No." error={errors.aadharNo?.message}><Input {...register('aadharNo')} placeholder="1234 5678 9012" /></FormField>
          <FormField label="Bank Account" error={errors.bankAccount?.message}><Input {...register('bankAccount')} /></FormField>
          <FormField label="IFSC" error={errors.ifsc?.message}><Input {...register('ifsc')} placeholder="SBIN0001234" /></FormField>
          <FormField label="Biometric ID" error={errors.biometricId?.message} hint="The number on the attendance machine, if not the employee ID"><Input {...register('biometricId')} maxLength={30} /></FormField>
        </div>
      </FormPage>
      {/* Shown once after adding an employee; closing it returns to the list */}
      <CredentialsModal credentials={credentials} onClose={() => { setCredentials(null); navigate('/hr/employees') }} />
    </>
  )
}
