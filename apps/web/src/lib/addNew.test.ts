// The small "+" beside pickers: every target must be a real page, behind the permission the page itself needs.
import { test, expect } from 'bun:test'
import fs from 'fs'
import path from 'path'
import { ADD_TARGETS } from '../components/shared/addNewTargets'

// All route files: the router and the company app's screen list
const router = ['index.tsx', 'appRoutes.tsx'].map((f) => fs.readFileSync(path.join(import.meta.dir, '../router', f), 'utf8')).join('\n')
const permissions = fs.readFileSync(path.join(import.meta.dir, '../hooks/usePermissions.ts'), 'utf8')

test('every "+" target is a route that exists', () => {
  for (const [entity, t] of Object.entries(ADD_TARGETS)) {
    const route = t.to.replace(/^\//, '')
    expect(router.includes(`path: '${route}'`), `${entity}: no route "${route}"`).toBe(true)
  }
})

test('every "+" target is protected by the module the "+" checks', () => {
  for (const [entity, t] of Object.entries(ADD_TARGETS)) {
    const route = t.to.replace(/^\//, '')
    const at = router.indexOf(`path: '${route}'`)
    const chunk = router.slice(at, at + 260)
    expect(chunk.includes(`module="${t.module}"`), `${entity}: route ${route} is not protected by module ${t.module}`).toBe(true)
  }
})

test('every module the "+" checks has an edit permission, so a viewer never sees it', () => {
  for (const [entity, t] of Object.entries(ADD_TARGETS)) {
    const edit = permissions.slice(permissions.indexOf('const EDIT'))
    expect(edit.includes(`'${t.module}'`) || edit.includes(`${t.module}:`), `${entity}: module ${t.module} has no EDIT permission`).toBe(true)
  }
})

test('labels are short lower-case words (they read "Add new vendor")', () => {
  for (const t of Object.values(ADD_TARGETS)) expect(t.label).toMatch(/^[a-z ]+$/)
})
