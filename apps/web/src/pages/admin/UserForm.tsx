import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { PhotoSection } from '@/components/master/CatalogForm'
import { FormPage } from '@/components/shared/FormPage'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { FormField } from '@/components/shared/FormField'
import { UserAvatar } from '@/components/shared/UserAvatar'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { adminApi, accessApi, masterApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { useAuthStore } from '@/stores/auth.store'
import type { User, UserRole, RoleInfo } from '@/types'
import { PasswordInput } from '@/components/auth/PasswordInput'

const NOT_LINKED = '__none'
/**
 * A new login is always for an employee (HR adds people; the username is their employee ID). Operators get a tablet
 * PIN, everyone else a first password. Editing keeps the login as it is, so only creating asks for them.
 */
const schemaFor = (editing: boolean) => z.object({
  email: z.union([z.literal(''), z.string().trim().email('Valid email required')]).optional(),
  // Built-in or custom role (Admin → Roles & Permissions)
  role: z.string().min(1, 'Pick a role'),
  employeeId: editing ? z.string().optional() : z.string().refine(v => !!v && v !== NOT_LINKED, 'Pick the employee this login is for'),
  password: z.string().optional(),
  tabletPin: z.string().optional(),
}).superRefine((d, ctx) => {
  if (editing) return
  if (d.role === 'OPERATOR') {
    if (!/^\d{4,6}$/.test(d.tabletPin ?? '')) ctx.addIssue({ code: 'custom', path: ['tabletPin'], message: 'Operators sign in with a tablet PIN: 4 to 6 digits' })
  } else if ((d.password ?? '').length < 8) {
    ctx.addIssue({ code: 'custom', path: ['password'], message: 'Min 8 characters' })
  }
})
type FormData = z.infer<ReturnType<typeof schemaFor>>
type ApiError = { response?: { data?: { message?: string } } }
interface EmployeeOption { id: string; code: string; name: string; hasLogin?: boolean }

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

  // The row is passed from the list; otherwise (reload / direct link) it is fetched
  const fromState = (location.state as { user?: User } | null)?.user
  const { data: fetched, isLoading } = useQuery<User>({
    queryKey: ['admin-user', id],
    queryFn: () => adminApi.getUser(id),
    enabled: !!id && !fromState,
  })
  const editUser: User | null = id ? (fromState ?? fetched ?? null) : null
  const [photo, setPhoto] = useState<string | null | undefined>(undefined)
  const shownPhoto = photo === undefined ? editUser?.photoUrl ?? null : photo
  const me = useAuthStore((s) => s.user)
  const setMe = useAuthStore((s) => s.setUser)

  const { register, handleSubmit, reset, setValue, watch, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schemaFor(!!id)),
    defaultValues: { employeeId: NOT_LINKED },
  })
  const employeeId = watch('employeeId')
  const role = watch('role')

  useEffect(() => {
    if (!editUser) return
    reset({ email: editUser.email ?? '', role: editUser.role, employeeId: editUser.employeeId || NOT_LINKED })
  }, [editUser, reset])

  const saved = (title: string) => {
    qc.invalidateQueries({ queryKey: ['admin-users'] })
    toast({ title })
    navigate('/admin/users')
  }
  const onError = (e: ApiError) => toast({ title: 'Not saved', description: e?.response?.data?.message, variant: 'destructive' })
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
  const onSubmit = (d: FormData) => editUser
    ? updateMutation.mutate({ id: editUser.id, data: { role: d.role, employeeId: linked(d.employeeId) } })
    : createMutation.mutate({
      employeeId: linked(d.employeeId)!, role: d.role, email: d.email || undefined,
      ...(d.role === 'OPERATOR' ? { tabletPin: d.tabletPin } : { password: d.password }),
    })
  // New login: only employees who have none yet; editing: those plus the one already linked
  const employeeChoices = employees.filter(e => !e.hasLogin || e.id === editUser?.employeeId)
  const chosen = employees.find(e => e.id === employeeId)

  /** After a photo change: the list, and the top bar when it is your own account */
  const photoChanged = (value: string | null) => {
    setPhoto(value)
    qc.invalidateQueries({ queryKey: ['admin-users'] })
    if (editUser && me && me.id === editUser.id) setMe({ ...me, photoUrl: value })
  }

  if (id && !fromState && isLoading) return <MachineLoader label="Loading user..." />
  if (id && !editUser) return <div className="p-6 text-sm text-muted-foreground">User not found.</div>

  const name = editUser ? editUser.name || editUser.username || editUser.email || 'User' : ''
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
              </p>
            </div>
          </div>
        )}

        {!editUser && (
          <p className="rounded-md border bg-muted/30 p-3 text-sm text-muted-foreground">
            A login is always for an employee. Not in the list? Add the person in{' '}
            <Link to="/hr/employees/new" className="font-medium text-primary underline-offset-2 hover:underline">HR → Employees</Link>{' '}
            — that also creates their login.
          </p>
        )}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FormField label="Employee" required={!editUser}
            hint={editUser ? 'One login per employee' : chosen ? `Username will be ${chosen.code}` : 'Only employees without a login are listed'}
            error={errors.employeeId?.message}>
            <Select value={employeeId || NOT_LINKED} onValueChange={(v) => { if (v) setValue('employeeId', v, { shouldValidate: true }) }}>
              <SelectTrigger aria-label="Employee"><SelectValue placeholder={editUser ? 'Not linked' : 'Select employee…'} /></SelectTrigger>
              <SelectContent>
                {editUser && <SelectItem value={NOT_LINKED}>Not linked</SelectItem>}
                {employeeChoices.map((e) => <SelectItem key={e.id} value={e.id}>{e.code} · {e.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Role" required error={errors.role?.message}>
            {/* Radix Select reports "" while its options are still loading: ignored, or the saved role would be wiped */}
            <Select value={role || undefined} onValueChange={(v) => { if (v) setValue('role', v as UserRole, { shouldValidate: true }) }}>
              <SelectTrigger aria-label="Role"><SelectValue placeholder="Select role" /></SelectTrigger>
              <SelectContent>
                {roleChoices.map((r) => <SelectItem key={r.code} value={r.code}>{r.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </FormField>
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
          {!editUser && (
            <FormField label="Email" hint="Optional: for password reset e-mails. They sign in with the username." error={errors.email?.message}>
              <Input {...register('email')} type="email" />
            </FormField>
          )}
        </div>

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
