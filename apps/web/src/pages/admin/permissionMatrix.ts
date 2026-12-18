import type { PermissionGroup } from '@/types'

export type PermissionView = 'all' | 'granted'

/**
 * The permission groups to show: text search (label, key or group name) and, optionally, only the
 * permissions the role holds. Groups left with nothing are dropped.
 */
export function filterPermissionGroups(
  catalog: PermissionGroup[],
  term: string,
  view: PermissionView,
  held: (key: string) => boolean,
): PermissionGroup[] {
  const t = term.trim().toLowerCase()
  return catalog
    .map((g) => ({
      ...g,
      permissions: g.permissions.filter((p) =>
        (!t || p.label.toLowerCase().includes(t) || p.key.toLowerCase().includes(t) || g.label.toLowerCase().includes(t))
        && (view === 'all' || held(p.key))),
    }))
    .filter((g) => g.permissions.length)
}

/** What changed between the saved set and the draft */
export function diffPermissions(saved: Set<string>, draft: Set<string>) {
  const added = [...draft].filter((p) => !saved.has(p))
  const removed = [...saved].filter((p) => !draft.has(p))
  return { added, removed, count: added.length + removed.length }
}
