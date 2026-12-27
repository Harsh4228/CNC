import { useEffect, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { PhotoSection } from '@/components/master/CatalogForm'
import { FormPage } from '@/components/shared/FormPage'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { FormField } from '@/components/shared/FormField'
import { UserAvatar } from '@/components/shared/UserAvatar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { adminApi, accessApi, masterApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { useAuthStore } from '@/stores/auth.store'
import type { User, UserRole, RoleInfo } from '@/types'
import { PasswordInput } from '@/components/auth/PasswordInput'
import { DateInput } from '@/components/ui/date-input'

const NOT_LINKED = '__none'
const mobileOk = (v: string) => /^(\+91|0)?[6-9]\d{9}$/.test(v.replace(/[\s-]/g, ''))

/**
 * Every login belongs to a person (employee). A new login is for a NEW PERSON (their employee record is made with
 * it, as HR → Add Employee does) or for an EXISTING EMPLOYEE HR already added who has no login. The username is the
 * employee ID. Operators get a tablet PIN, everyone else a first password. Editing shows and saves the person's
 * work details as well (name, mobile, department…); HR's private fields stay in HR.
 */
const schemaFor = (editing: boolean) => z.object({
  mode: z.enum(['new', 'existing']),
  email: z.union([z.literal(''), z.string().trim().email('Valid email required')]).optional(),
  // Built-in or custom role (Admin → Roles & Permissions)
  role: z.string().min(1, 'Pick a role'),
  employeeId: z.string().optional(),
  password: z.string().optional(),
  tabletPin: z.string().optional(),
  // The person
  name: z.string().optional(),
  phone: z.string().optional(),
  department: z.string().optional(),
  designation: z.string().optional(),
  shiftId: z.string().optional(),
  dateOfJoining: z.string().optional(),
}).superRefine((d, ctx) => {
  const person = !editing ? d.mode === 'new' : false
  if (person || (editing && d.name !== undefined && d.employeeId && d.employeeId !== NOT_LINKED)) {
    if (!d.name?.trim()) ctx.addIssue({ code: 'custom', path: ['name'], message: 'Name is required' })
    if (!mobileOk(d.phone ?? '')) ctx.addIssue({ code: 'custom', path: ['phone'], message: 'Enter a valid 10-digit mobile number' })
  }
  if (editing) return
  if (d.mode === 'existing' && (!d.employeeId || d.employeeId === NOT_LINKED)) {
    ctx.addIssue({ code: 'custom', path: ['employeeId'], message: 'Pick the employee this login is for' })
  }
  if (d.role === 'OPERATOR') {
    if (!/^\d{4,6}$/.test(d.tabletPin ?? '')) ctx.addIssue({ code: 'custom', path: ['tabletPin'], message: 'Operators sign in with a tablet PIN: 4 to 6 digits' })
  } else if ((d.password ?? '').length < 8) {
    ctx.addIssue({ code: 'custom', path: ['password'], message: 'Min 8 characters' })
  }
})
type FormData = z.infer<ReturnType<typeof schemaFor>>
type ApiError = { response?: { status?: number; data?: { message?: string } } }
interface EmployeeOption { id: string; code: string; name: string; hasLogin?: boolean }
interface ShiftOption { id: string; name: string }
interface PersonDetails {
  id: string; code: string; name: string; phone: string | null; department: string | null; designation: string | null
  shiftId: string | null; shiftName?: string | null; dateOfJoining: string | null; email: string | null; isActive: boolean
}
type FullUser = User & { employee?: PersonDetails | null }

const blank = (v: string | undefined) => (v && v.trim() ? v.trim() : null)

/** New user (/admin/users/new) or edit user (/admin/users/:id/edit). */
export default function UserForm() {
  const { id = '' } = useParams<{ id: string }>()
  const location = useLocation()
  const navigate = useNavigate()
  const qc = useQueryClient()
  // Roles from Admin → Roles & Permissions; only an Admin may give a privileged one (the API checks it too)
  const { isAdmin } = usePermissions()
  const { data: allRoles = [] } = useQuery<RoleInfo[]>({ queryKey: ['access-roles'], queryFn: accessApi.roles })
  const roleChoices = allRoles.filter((r) => isAdmin || !r.privileged)
  const { data: employees = [] } = useQuery({
    queryKey: ['employees-active'],
    queryFn: () => masterApi.getEmployees({ pageSize: 500, isActive: true }),
    select: (d: { items?: EmployeeOption[] }) => d?.items ?? [],
  })
  const { data: shiftsData } = useQuery({ queryKey: ['shifts'], queryFn: masterApi.getShifts })
  const shifts: ShiftOption[] = Array.isArray(shiftsData) ? shiftsData : (shiftsData as { items?: ShiftOption[] } | undefined)?.items ?? []

  // Always the full record (with the person's details); the list row only fills the header while it loads
  const fromState = (location.state as { user?: User } | null)?.user
  const { data: fetched, isLoading, isError, refetch } = useQuery<FullUser>({
    queryKey: ['admin-user', id],
    queryFn: () => adminApi.getUser(id),
    enabled: !!id,
  })
  const editUser: FullUser | null = id ? (fetched ?? fromState ?? null) : null
  const person = fetched?.employee ?? null
  const [photo, setPhoto] = useState<string | null | undefined>(undefined)
  const shownPhoto = photo === undefined ? editUser?.photoUrl ?? null : photo
  const me = useAuthStore((s) => s.user)
  const setMe = useAuthStore((s) => s.setUser)

  const { register, handleSubmit, reset, setValue, watch, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schemaFor(!!id)),
    defaultValues: { mode: 'new', employeeId: NOT_LINKED },
  })
  const mode = watch('mode')
  const employeeId = watch('employeeId')
  const role = watch('role')
  // The employee ID / username a new person gets, shown before saving (the server keeps it while it is free)
  const [codeNo, setCodeNo] = useState(0)
  const nextCode = useQuery({
    queryKey: ['next-user-code', role, codeNo],
    queryFn: () => adminApi.nextUserCode(role),
    enabled: !id && mode === 'new' && !!role,
    staleTime: 0, gcTime: 0, refetchOnWindowFocus: false, retry: false,
  })
  const shiftId = watch('shiftId')

  useEffect(() => {
    if (!fetched) return
    const p = fetched.employee
    reset({
      mode: 'existing', email: p?.email ?? '', role: fetched.role, employeeId: fetched.employeeId || NOT_LINKED,
      ...(p ? {
        name: p.name ?? '', phone: p.phone ?? '', department: p.department ?? '', designation: p.designation ?? '',
        shiftId: p.shiftId ?? '', dateOfJoining: p.dateOfJoining ? String(p.dateOfJoining).slice(0, 10) : '',
      } : {}),
    })
  }, [fetched, reset])

  const saved = (title: string) => {
    qc.invalidateQueries({ queryKey: ['admin-users'] })
    qc.invalidateQueries({ queryKey: ['admin-user', id] })
    qc.invalidateQueries({ queryKey: ['employees-active'] })
    qc.invalidateQueries({ queryKey: ['hr-employees'] })
    toast({ title })
    navigate('/admin/users')
  }
  const onError = (e: ApiError) => {
    toast({ title: 'Not saved', description: e?.response?.data?.message, variant: 'destructive' })
    // The ID shown was taken meanwhile (or another clash): get a fresh one for the next try
    if (e?.response?.status === 409) setCodeNo((n) => n + 1)
  }
  const createMutation = useMutation({
    mutationFn: adminApi.createUser,
    onSuccess: (u: { username?: string | null }) => saved(`Login created — username ${u?.username ?? ''}. ${role === 'OPERATOR' ? 'They sign in on the tablet with their PIN.' : 'They choose their own password at the first sign-in.'}`),
    onError,
  })
  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: unknown }) => adminApi.updateUser(id, data),
    onSuccess: () => saved('User updated'),
    onError,
  })

  const linked = (v?: string) => (v && v !== NOT_LINKED ? v : null)
  const personPayload = (d: FormData) => ({
    name: d.name?.trim() ?? '', phone: d.phone ?? '', department: blank(d.department), designation: blank(d.designation),
    shiftId: blank(d.shiftId), dateOfJoining: blank(d.dateOfJoining),
  })
  // The person's details are saved only for the employee already linked (after a re-link, edit them next time)
  const sameEmployee = !!editUser && linked(employeeId) !== null && linked(employeeId) === (editUser.employeeId ?? null)
  const onSubmit = (d: FormData) => {
    if (editUser) {
      updateMutation.mutate({
        id: editUser.id,
        data: { role: d.role, employeeId: linked(d.employeeId), ...(sameEmployee && person ? { employee: { ...personPayload(d), email: blank(d.email) } } : {}) },
      })
      return
    }
    const secret = d.role === 'OPERATOR' ? { tabletPin: d.tabletPin } : { password: d.password }
    createMutation.mutate(d.mode === 'new'
      ? { newEmployee: { ...personPayload(d), email: blank(d.email) }, employeeCode: nextCode.data?.code, role: d.role, email: d.email || undefined, ...secret }
      : { employeeId: linked(d.employeeId)!, role: d.role, email: d.email || undefined, ...secret })
  }
  // A login for an existing employee: only those who have none yet; editing: those plus the one already linked
  const employeeChoices = employees.filter(e => !e.hasLogin || e.id === editUser?.employeeId)
  const chosen = employees.find(e => e.id === employeeId)

  /** After a photo change: the list, and the top bar when it is your own account */
  const photoChanged = (value: string | null) => {
    setPhoto(value)
    qc.invalidateQueries({ queryKey: ['admin-users'] })
    if (editUser && me && me.id === editUser.id) setMe({ ...me, photoUrl: value })
  }

  if (id && !editUser && isLoading) return <MachineLoader label="Loading user..." />
  if (id && !editUser && isError) {
    return <div className="p-6 text-sm">Could not load the user. <button type="button" className="text-primary underline" onClick={() => refetch()}>Try again</button></div>
  }
  if (id && !editUser) return <div className="p-6 text-sm text-muted-foreground">User not found.</div>

  const name = editUser ? person?.name || editUser.name || editUser.username || editUser.email || 'User' : ''
  const showPerson = editUser ? (sameEmployee && !!person) : mode === 'new'

  return (
    <FormPage
      title={editUser ? `Edit User: ${name}` : 'Create New User'}
      breadcrumbs={[{ label: 'Admin' }, { label: 'Users', href: '/admin/users' }, { label: editUser ? 'Edit' : 'New' }]}
      backTo="/admin/users"
      onSubmit={handleSubmit(onSubmit)}
      saving={createMutation.isPending || updateMutation.isPending}
    >
      <div className="space-y-6">
        {editUser && (
          <div className="flex items-center gap-4 rounded-lg border bg-muted/30 p-4">
            <UserAvatar name={name} photo={shownPhoto} className="h-14 w-14 text-base" />
            <div className="min-w-0">
              <p className="truncate text-lg font-semibold">{name}</p>
              <p className="truncate font-mono text-sm text-muted-foreground">
                Login: {editUser.username ?? editUser.email}{editUser.username && editUser.email ? ` · ${editUser.email}` : ''}
                {person ? ` · Employee ${person.code}${person.isActive ? '' : ' (inactive)'}` : ''}
              </p>
            </div>
          </div>
        )}

        {!editUser && (
          <div role="radiogroup" aria-label="Who is this login for" className="flex flex-wrap gap-2">
            {([['new', 'New person'], ['existing', 'Existing employee (no login yet)']] as const).map(([m, label]) => (
              <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setValue('mode', m, { shouldValidate: false })}
                className={`rounded-md border px-3 py-1.5 text-sm ${mode === m ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-muted'}`}>
                {label}
              </button>
            ))}
          </div>
        )}

        {/* Login */}
        <section className="space-y-3">
          <h3 className="text-sm font-semibold">Login</h3>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {(editUser || mode === 'existing') && (
              <FormField label="Employee" required={!editUser}
                hint={editUser ? 'One login per employee' : chosen ? `Username will be ${chosen.code}` : 'Employees HR added who have no login yet'}
                error={errors.employeeId?.message}>
                <Select value={employeeId || NOT_LINKED} onValueChange={(v) => { if (v) setValue('employeeId', v, { shouldValidate: true }) }}>
                  <SelectTrigger aria-label="Employee"><SelectValue placeholder={editUser ? 'Not linked' : 'Select employee…'} /></SelectTrigger>
                  <SelectContent>
                    {editUser && <SelectItem value={NOT_LINKED}>Not linked</SelectItem>}
                    {employeeChoices.map((e) => <SelectItem key={e.id} value={e.id}>{e.code} · {e.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </FormField>
            )}
            <FormField label="Role" required hint={!editUser && mode === 'new' ? 'The employee ID / username is made from the role' : undefined} error={errors.role?.message}>
              {/* Radix Select reports "" while its options are still loading: ignored, or the saved role would be wiped */}
              <Select value={role || undefined} onValueChange={(v) => { if (v) setValue('role', v as UserRole, { shouldValidate: true }) }}>
                <SelectTrigger aria-label="Role"><SelectValue placeholder="Select role" /></SelectTrigger>
                <SelectContent>
                  {roleChoices.map((r) => <SelectItem key={r.code} value={r.code}>{r.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </FormField>
            {!editUser && mode === 'new' && !!role && (
              <FormField label="Employee ID / username" hint="Made for you from the role, never typed. It is also the sign-in name.">
                <div className="flex gap-2">
                  <Input aria-label="Employee ID / username" readOnly className="font-mono" value={nextCode.isFetching ? 'Making…' : nextCode.data?.code ?? (nextCode.isError ? 'Could not make one — press New ID' : '')} />
                  <Button type="button" variant="outline" onClick={() => setCodeNo((n) => n + 1)} disabled={nextCode.isFetching}>New ID</Button>
                </div>
              </FormField>
            )}
            {!editUser && role === 'OPERATOR' && (
              <FormField label="Tablet PIN" required hint="4 to 6 digits. Operators sign in on the tablet with this; they never use a password." error={errors.tabletPin?.message}>
                <PasswordInput {...register('tabletPin')} noun="PIN" inputMode="numeric" maxLength={6} autoComplete="off" placeholder="e.g. 4821" />
              </FormField>
            )}
            {!editUser && role && role !== 'OPERATOR' && (
              <FormField label="First password" required hint="They choose their own at the first sign-in. Give it to them in person." error={errors.password?.message}>
                <PasswordInput {...register('password')} autoComplete="new-password" placeholder="At least 8 characters" />
              </FormField>
            )}
          </div>
        </section>

        {/* The person */}
        {showPerson ? (
          <section className="space-y-3">
            <h3 className="text-sm font-semibold">Person</h3>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <FormField label="Full Name" required error={errors.name?.message}><Input {...register('name')} /></FormField>
              <FormField label="Mobile No." required error={errors.phone?.message}><Input {...register('phone')} inputMode="tel" placeholder="98765 43210" /></FormField>
              <FormField label="Department"><Input {...register('department')} placeholder="Production" /></FormField>
              <FormField label="Designation"><Input {...register('designation')} placeholder="CNC Operator" /></FormField>
              <FormField label="Shift">
                <Select value={shiftId || NOT_LINKED} onValueChange={(v) => setValue('shiftId', v === NOT_LINKED ? '' : v)}>
                  <SelectTrigger aria-label="Shift"><SelectValue placeholder="No shift" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NOT_LINKED}>No shift</SelectItem>
                    {shifts.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label="Date of Joining"><DateInput {...register('dateOfJoining')} /></FormField>
              <FormField label="Email" hint={editUser ? 'The person’s e-mail (HR record)' : 'Optional: for password reset e-mails. They sign in with the username.'} error={errors.email?.message}>
                <Input {...register('email')} type="email" />
              </FormField>
            </div>
            <p className="text-xs text-muted-foreground">Aadhaar, bank account and salary details are kept in HR → Employees.</p>
          </section>
        ) : !editUser ? (
          <FormField label="Email" hint="Optional: for password reset e-mails. They sign in with the username." error={errors.email?.message}>
            <Input {...register('email')} type="email" />
          </FormField>
        ) : editUser.employeeId && !sameEmployee ? (
          <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">Save to change the linked employee; then open the user again to edit the person&apos;s details.</p>
        ) : !editUser.employeeId ? (
          <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            This login has no employee. Pick the employee above, or add the person in HR → Employees → Add Employee → &quot;For an existing login&quot;.
          </p>
        ) : null}

        {editUser
          ? <PhotoSection
              noun="user"
              description="Optional. Shown in the user list, the top bar and on the tablet login."
              photo={shownPhoto}
              canEdit
              upload={async (file) => photoChanged((await adminApi.uploadUserPhoto(editUser.id, file)).photoUrl)}
              remove={async () => { await adminApi.removeUserPhoto(editUser.id); photoChanged(null) }}
              onChanged={() => undefined}
            />
          : <p className="text-sm text-muted-foreground">You can add an optional photo after creating the user (Edit).</p>}
      </div>
    </FormPage>
  )
}
