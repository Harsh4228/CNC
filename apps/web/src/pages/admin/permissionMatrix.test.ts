import { describe, expect, test } from 'bun:test'
import { diffPermissions, filterPermissionGroups } from './permissionMatrix'
import type { PermissionGroup } from '@/types'

const catalog = [
  { module: 'sales', label: 'Sales', permissions: [{ key: 'sales.view', label: 'See quotations' }, { key: 'sales.edit', label: 'Edit quotations' }] },
  { module: 'hr', label: 'HR', permissions: [{ key: 'hr.view', label: 'See employees' }] },
] as unknown as PermissionGroup[]

describe('filterPermissionGroups', () => {
  test('no filter keeps everything', () => {
    expect(filterPermissionGroups(catalog, '', 'all', () => false)).toHaveLength(2)
  })
  test('search matches label, key and group name', () => {
    expect(filterPermissionGroups(catalog, 'edit', 'all', () => false)[0].permissions).toHaveLength(1)
    expect(filterPermissionGroups(catalog, 'hr.', 'all', () => false)[0].module).toBe('hr')
    expect(filterPermissionGroups(catalog, 'sales', 'all', () => false)[0].permissions).toHaveLength(2)
  })
  test('granted only drops groups with nothing held', () => {
    const r = filterPermissionGroups(catalog, '', 'granted', (k) => k === 'hr.view')
    expect(r.map((g) => g.module)).toEqual(['hr'])
  })
})

describe('diffPermissions', () => {
  test('counts added and removed', () => {
    const d = diffPermissions(new Set(['a', 'b']), new Set(['b', 'c']))
    expect(d.added).toEqual(['c'])
    expect(d.removed).toEqual(['a'])
    expect(d.count).toBe(2)
  })
})
