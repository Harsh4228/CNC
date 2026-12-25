import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { KeyRound, Lock, Pencil, Plus, Search, ShieldAlert, Trash2, Users } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { FormField } from '@/components/shared/FormField'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { toast } from '@/components/ui/use-toast'
import { accessApi } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { usePermissions } from '@/hooks/usePermissions'
import { cn } from '@/lib/utils'
import type { PermissionGroup, RoleInfo } from '@/types'
import { diffPermissions, filterPermissionGroups, type PermissionView } from './permissionMatrix'
import { confirmAction } from '@/lib/confirmAction'

const errMsg = (e: any, fallback: string) => e?.response?.data?.message || fallback

/** Permissions that let a role manage users, employees or roles — only an Admin hands these out (mirrors the API). */
const PRIVILEGED_PERMISSIONS = ['admin.users', 'access.manage', 'hr.employees']

/**
 * Admin → Roles & Permissions: built-in and custom roles, and per role what it may see and do.
 * Open to Admin and to roles given "Manage roles & permissions". The API enforces the same rules this page
 * shows: Admin is fixed, nobody edits their own role, and a non-admin only hands out permissions they hold.
 */
export default function RolesPermissions() {
  const qc = useQueryClient()
  const { user } = useAuth()
  const { can, isAdmin } = usePermissions()

  const { data: catalog = [] } = useQuery<PermissionGroup[]>({ queryKey: ['access-catalog'], queryFn: accessApi.catalog, staleTime: Infinity })
  const { data: roles = [], isLoading } = useQuery<RoleInfo[]>({ queryKey: ['access-roles'], queryFn: accessApi.roles })

  const [selectedCode, setSelectedCode] = useState<string | null>(null)
  const selected = roles.find((r) => r.code === selectedCode) ?? roles.find((r) => !r.allPermissions && !r.external) ?? roles[0]

  // Draft of the selected role's permissions (saved with one click)
  const [draft, setDraft] = useState<Set<string>>(new Set())
  const [search, setSearch] = useState('')
  useEffect(() => { setDraft(new Set(selected?.permissions ?? [])) }, [selected?.code, selected?.updatedAt]) // eslint-disable-line react-hooks/exhaustive-deps

  const saved = useMemo(() => new Set(selected?.permissions ?? []), [selected])
  const changes = useMemo(() => diffPermissions(saved, draft), [draft, saved])
  const [view, setView] = useState<PermissionView>('all')

  const [createOpen, setCreateOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)

  // Why the selected role can't be edited by this user (null = editable)
  const lockReason = !selected ? null
    : selected.allPermissions ? 'The Admin role always has every permission.'
    : selected.external ? 'Customer portal logins only see their own orders — they have no staff permissions.'
    : !isAdmin && selected.code === user?.role ? 'You cannot change your own role — ask an Admin.'
    : !isAdmin && selected.privileged ? 'This role can manage users, employees or roles — only an Admin can change it.'
    : null
  /** A non-admin may only give or take permissions they hold themselves, and never the privileged ones */
  const mayToggle = (key: string) => !lockReason && (isAdmin || (can(key) && !PRIVILEGED_PERMISSIONS.includes(key)))

  const saveMutation = useMutation({
    mutationFn: () => accessApi.setPermissions(selected!.code, [...draft]),
    onSuccess: (role) => {
      toast({ title: 'Permissions saved', description: `${role.name}: users with this role get the change right away.` })
      void qc.invalidateQueries({ queryKey: ['access-roles'] })
    },
    onError: (e) => toast({ title: 'Could not save', description: errMsg(e, 'Try again'), variant: 'destructive' }),
  })

  const deleteMutation = useMutation({
    mutationFn: (code: string) => accessApi.deleteRole(code),
    onSuccess: () => {
      toast({ title: 'Role deleted' })
      setSelectedCode(null)
      void qc.invalidateQueries({ queryKey: ['access-roles'] })
    },
    onError: (e) => toast({ title: 'Could not delete', description: errMsg(e, 'Try again'), variant: 'destructive' }),
  })

  const selectRole = async (code: string) => {
    if (code === selected?.code) return
    if (changes.count && !await confirmAction(`Discard ${changes.count} unsaved change(s) to ${selected?.name}?`)) return
    setSelectedCode(code)
    setSearch('')
  }

  const toggle = (key: string, on: boolean) => {
    setDraft((d) => {
      const next = new Set(d)
      if (on) next.add(key); else next.delete(key)
      return next
    })
  }

  const visibleGroups = filterPermissionGroups(catalog, search, view, (k) => !!selected && (selected.allPermissions || draft.has(k)))

  const totalPermissions = catalog.reduce((n, g) => n + g.permissions.length, 0)

  return (
    <div className="space-y-6 pb-24">
      <PageHeader
        title="Roles & Permissions"
        description="Create roles and choose what each one can see and do. Changes apply to everyone with the role straight away."
        breadcrumbs={[{ label: 'Admin' }, { label: 'Roles & Permissions' }]}
        actions={
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="mr-2 h-4 w-4" />New role
          </Button>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[18rem_1fr]">
        {/* ── Roles ── */}
        <Card className="h-fit lg:sticky lg:top-4">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Roles</CardTitle>
            <CardDescription>{roles.length} roles · {totalPermissions} permissions</CardDescription>
          </CardHeader>
          <CardContent className="p-2">
            {isLoading ? (
              <MachineLoader label="Loading roles..." size="sm" />
            ) : (
              <ul className="space-y-1">
                {roles.map((r) => (
                  <li key={r.code}>
                    <button
                      type="button"
                      onClick={() => selectRole(r.code)}
                      className={cn(
                        'flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-accent',
                        selected?.code === r.code && 'bg-accent font-medium',
                      )}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5 truncate">
                          {(r.allPermissions || r.external) && <Lock className="h-3 w-3 shrink-0 text-muted-foreground" />}
                          {r.name}
                        </span>
                        <span className="block font-mono text-xs text-muted-foreground">
                          {r.code} · {r.allPermissions ? 'all' : r.external ? 'portal' : r.permissions.length} permissions
                        </span>
                      </span>
                      <span className="flex items-center gap-1 text-xs text-muted-foreground" title="Users with this role">
                        <Users className="h-3 w-3" />{r.userCount}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        {/* ── Selected role ── */}
        {selected && (
          <div className="space-y-4">
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <CardTitle className="flex flex-wrap items-center gap-2">
                      {selected.name}
                      <Badge variant="outline" className="font-mono">{selected.code}</Badge>
                      {selected.isSystem ? <Badge variant="secondary">Built-in</Badge> : <Badge>Custom</Badge>}
                      {selected.privileged && !selected.allPermissions && (
                        <Badge variant="warning" title="Can manage users, employees or roles">
                          <ShieldAlert className="mr-1 h-3 w-3" />Privileged
                        </Badge>
                      )}
                    </CardTitle>
                    <CardDescription>
                      {selected.description || 'No description.'}
                      {!selected.external && <> · Employee IDs start with <span className="font-mono">{selected.idPrefix}</span></>}
                      {' '}· {selected.userCount} user{selected.userCount === 1 ? '' : 's'}
                    </CardDescription>
                  </div>
                  {!selected.allPermissions && !selected.external && (
                    <div className="flex gap-2">
                      <Button variant="outline" size="sm" disabled={!!lockReason} onClick={() => setEditOpen(true)}>
                        <Pencil className="mr-1 h-3.5 w-3.5" />Edit details
                      </Button>
                      {!selected.isSystem && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="text-destructive"
                          disabled={!!lockReason || selected.userCount > 0 || deleteMutation.isPending}
                          title={selected.userCount > 0 ? 'Give its users another role first' : undefined}
                          onClick={() => {
                            void confirmAction(`Delete the role ${selected.name}? This cannot be undone.`).then((ok) => { if (ok) deleteMutation.mutate(selected.code) })
                          }}
                        >
                          <Trash2 className="mr-1 h-3.5 w-3.5" />Delete
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              </CardHeader>
              {lockReason && (
                <CardContent className="pt-0">
                  <p className="flex items-center gap-2 rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
                    <Lock className="h-4 w-4 shrink-0" />{lockReason}
                  </p>
                </CardContent>
              )}
            </Card>

            {!selected.external && (
              <>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="relative min-w-[14rem] flex-1">
                    <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input className="pl-9" placeholder="Search permissions…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search permissions" />
                  </div>
                  <div className="flex gap-1 rounded-md border p-1" role="group" aria-label="Show permissions">
                    {([['all', 'All'], ['granted', 'Granted only']] as const).map(([k, label]) => (
                      <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)}
                        className={cn('rounded px-3 py-1 text-sm', view === k ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted')}>{label}</button>
                    ))}
                  </div>
                </div>

                <div className="grid gap-4 2xl:grid-cols-2">
                  {visibleGroups.map((g) => {
                    const keys = g.permissions.map((p) => p.key)
                    const held = selected.allPermissions ? keys.length : keys.filter((k) => draft.has(k)).length
                    const toggleable = keys.filter(mayToggle)
                    const allOn = held === keys.length
                    return (
                      <Card key={g.module}>
                        <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
                          <CardTitle className="text-base">{g.label}</CardTitle>
                          <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                            {held}/{keys.length}
                            <Checkbox
                              checked={allOn}
                              disabled={!toggleable.length}
                              onCheckedChange={(v) => toggleable.forEach((k) => toggle(k, v === true))}
                              aria-label={`All ${g.label} permissions`}
                            />
                          </label>
                        </CardHeader>
                        <CardContent className="space-y-1 pt-0">
                          {g.permissions.map((p) => {
                            const on = selected.allPermissions || draft.has(p.key)
                            const changed = on !== (selected.allPermissions || saved.has(p.key))
                            const editable = mayToggle(p.key)
                            return (
                              <label
                                key={p.key}
                                className={cn(
                                  'flex items-start gap-3 rounded-md px-2 py-1.5 text-sm',
                                  editable ? 'cursor-pointer hover:bg-accent' : 'cursor-not-allowed opacity-70',
                                  changed && 'bg-amber-50 dark:bg-amber-950/30',
                                )}
                                title={!editable && !lockReason ? 'You can only give permissions you have yourself' : undefined}
                              >
                                <Checkbox className="mt-0.5" checked={on} disabled={!editable} onCheckedChange={(v) => toggle(p.key, v === true)} />
                                <span className="min-w-0 flex-1">
                                  {p.label}
                                  <span className="block font-mono text-2xs text-muted-foreground">{p.key}</span>
                                </span>
                                {PRIVILEGED_PERMISSIONS.includes(p.key) && (
                                  <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" aria-label="Privileged" />
                                )}
                              </label>
                            )
                          })}
                        </CardContent>
                      </Card>
                    )
                  })}
                  {!visibleGroups.length && <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">{view === 'granted' && !search ? 'This role has no permissions yet. Switch to All and tick what it may do.' : `No permission matches “${search}”.`}</p>}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* Unsaved changes bar */}
      {changes.count > 0 && selected && (
        <div className="fixed inset-x-0 bottom-0 z-20 md:left-[var(--sidebar-w)] border-t bg-background/95 px-6 py-3 shadow-lg backdrop-blur">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3">
            <p className="text-sm">
              <b>{selected.name}</b>: {changes.added.length ? `+${changes.added.length} added` : ''}
              {changes.added.length && changes.removed.length ? ', ' : ''}
              {changes.removed.length ? `−${changes.removed.length} removed` : ''}
            </p>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={() => setDraft(new Set(saved))}>Discard</Button>
              <Button onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending}>
                {saveMutation.isPending ? 'Saving…' : `Save ${changes.count} change${changes.count === 1 ? '' : 's'}`}
              </Button>
            </div>
          </div>
        </div>
      )}

      <CreateRoleDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        roles={roles}
        onCreated={(role) => { setSelectedCode(role.code); void qc.invalidateQueries({ queryKey: ['access-roles'] }) }}
      />
      {selected && (
        <EditRoleDialog
          open={editOpen}
          onOpenChange={setEditOpen}
          role={selected}
          onSaved={() => void qc.invalidateQueries({ queryKey: ['access-roles'] })}
        />
      )}
    </div>
  )
}

/** "Production Planner" → "PRODUCTION_PLANNER" */
const codeFromName = (name: string) => name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^[^A-Z]+/, '').slice(0, 30)
/** "Production Planner" → "PPI" (two initials + I, like OPI / QAI) */
const prefixFromName = (name: string) => {
  const letters = name.trim().toUpperCase().split(/[^A-Z]+/).filter(Boolean)
  const base = letters.length >= 2 ? letters[0][0] + letters[1][0] : (letters[0] ?? '').slice(0, 2)
  return base.length === 2 ? `${base}I` : ''
}

function CreateRoleDialog({ open, onOpenChange, roles, onCreated }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  roles: RoleInfo[]
  onCreated: (role: RoleInfo) => void
}) {
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [codeTouched, setCodeTouched] = useState(false)
  const [prefix, setPrefix] = useState('')
  const [prefixTouched, setPrefixTouched] = useState(false)
  const [description, setDescription] = useState('')
  const [copyFrom, setCopyFrom] = useState('none')

  useEffect(() => {
    if (open) { setName(''); setCode(''); setCodeTouched(false); setPrefix(''); setPrefixTouched(false); setDescription(''); setCopyFrom('none') }
  }, [open])

  const mutation = useMutation({
    mutationFn: () => accessApi.createRole({
      code, name, idPrefix: prefix, description: description || null, copyFrom: copyFrom === 'none' ? null : copyFrom,
    }),
    onSuccess: (role) => {
      toast({ title: 'Role created', description: `${role.name} — now tick what it may do.` })
      onCreated(role)
      onOpenChange(false)
    },
    onError: (e) => toast({ title: 'Could not create the role', description: errMsg(e, 'Try again'), variant: 'destructive' }),
  })

  const prefixTaken = roles.find((r) => r.idPrefix === prefix.toUpperCase())
  const codeTaken = roles.find((r) => r.code === code)
  const valid = name.trim().length >= 2 && /^[A-Z][A-Z0-9_]{1,29}$/.test(code) && /^[A-Z]{3}$/.test(prefix) && !prefixTaken && !codeTaken

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <form onSubmit={(e) => { e.preventDefault(); if (valid) mutation.mutate() }} className="space-y-4">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><KeyRound className="h-5 w-5" />New role</DialogTitle>
            <DialogDescription>For example “Production Planner” or “Sales Executive”. HR can then give it to employees.</DialogDescription>
          </DialogHeader>
          <FormField label="Name" required>
            <Input
              autoFocus
              value={name}
              placeholder="Production Planner"
              onChange={(e) => {
                setName(e.target.value)
                if (!codeTouched) setCode(codeFromName(e.target.value))
                if (!prefixTouched) setPrefix(prefixFromName(e.target.value))
              }}
            />
          </FormField>
          <div className="grid grid-cols-[1fr_7rem] gap-3">
            <FormField label="Code" required error={codeTaken ? 'Already used' : undefined} hint="Fixed once created">
              <Input className="font-mono" value={code} onChange={(e) => { setCodeTouched(true); setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '')) }} />
            </FormField>
            <FormField label="ID prefix" required error={prefixTaken ? `Used by ${prefixTaken.name}` : undefined} hint="3 letters">
              <Input className="font-mono" maxLength={3} value={prefix} onChange={(e) => { setPrefixTouched(true); setPrefix(e.target.value.toUpperCase().replace(/[^A-Z]/g, '')) }} />
            </FormField>
          </div>
          <p className="-mt-2 text-xs text-muted-foreground">
            Employee IDs (= usernames) for this role look like <span className="font-mono">{prefix || 'XXI'}123456</span>.
          </p>
          <FormField label="Description">
            <Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What this role is for" />
          </FormField>
          <FormField label="Start with the permissions of">
            <Select value={copyFrom} onValueChange={setCopyFrom}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Nothing — I'll tick them myself</SelectItem>
                {roles.filter((r) => !r.external).map((r) => (
                  <SelectItem key={r.code} value={r.code}>{r.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={!valid || mutation.isPending}>{mutation.isPending ? 'Creating…' : 'Create role'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function EditRoleDialog({ open, onOpenChange, role, onSaved }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  role: RoleInfo
  onSaved: () => void
}) {
  const [name, setName] = useState(role.name)
  const [description, setDescription] = useState(role.description ?? '')
  useEffect(() => { if (open) { setName(role.name); setDescription(role.description ?? '') } }, [open, role])

  const mutation = useMutation({
    mutationFn: () => accessApi.updateRole(role.code, { name, description: description || null }),
    onSuccess: () => { toast({ title: 'Role updated' }); onSaved(); onOpenChange(false) },
    onError: (e) => toast({ title: 'Could not save', description: errMsg(e, 'Try again'), variant: 'destructive' }),
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <form onSubmit={(e) => { e.preventDefault(); mutation.mutate() }} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Edit {role.name}</DialogTitle>
            <DialogDescription>The code <span className="font-mono">{role.code}</span> and ID prefix <span className="font-mono">{role.idPrefix}</span> stay as they are.</DialogDescription>
          </DialogHeader>
          <FormField label="Name" required>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </FormField>
          <FormField label="Description">
            <Textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
          </FormField>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={name.trim().length < 2 || mutation.isPending}>Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
