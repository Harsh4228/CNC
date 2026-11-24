// "Add new …" from pickers (/new): command parsing, code numbering, and that every kind is wired to a real page.
// Run from apps/web:  bun test tests/quickCreate.test.ts
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'fs'
import path from 'path'
import { parseNewCommand } from '@/components/shared/quickCreate/newCommand'
import { QUICK_ENTITIES, nextCode } from '@/components/shared/quickCreate/entities'

describe('/new command', () => {
  test('"/new" alone, with a name, any case, extra spaces', () => {
    expect(parseNewCommand('/new')).toEqual({ isCommand: true, name: '' })
    expect(parseNewCommand('  /NEW   Acme Castings ')).toEqual({ isCommand: true, name: 'Acme Castings' })
    expect(parseNewCommand('/new VM Industries')).toEqual({ isCommand: true, name: 'VM Industries' })
  })
  test('anything else is a normal search', () => {
    expect(parseNewCommand('/newton')).toEqual({ isCommand: false, name: '/newton' })
    expect(parseNewCommand('new vendor')).toEqual({ isCommand: false, name: 'new vendor' })
    expect(parseNewCommand('')).toEqual({ isCommand: false, name: '' })
  })
})

describe('next code', () => {
  test('continues the highest number with its padding', () => {
    expect(nextCode('CUST-', ['CUST-01', 'CUST-02', 'OTHER-9'])).toBe('CUST-03')
    expect(nextCode('VEND-', ['VEND-009', 'vend-010'])).toBe('VEND-011')
    expect(nextCode('VEND-', [])).toBe('VEND-01')
    expect(nextCode('CUST-', [null, undefined, 'CUST-X'])).toBe('CUST-01')
  })
})

describe('every kind that can be added from a picker', () => {
  // All route files: the router and the company app's screen list
  const router = ['index.tsx', 'appRoutes.tsx'].map((f) => readFileSync(path.join(import.meta.dir, '../src/router', f), 'utf8')).join('\n')
  for (const e of Object.values(QUICK_ENTITIES)) {
    test(`${e.key}: name field, permission, full form page, refresh keys`, () => {
      expect(e.fields.find((f) => f.name === e.nameField)?.required).toBe(true)
      expect(e.permission).toMatch(/^[a-z]+\.[a-z]+$/)
      // The "Full form" link goes to a page that exists
      const last = e.fullFormPath.replace(/^\//, '')
      expect(router.includes(`'${last}'`) || router.includes(`'${last.split('/').slice(1).join('/')}'`) || router.includes(`'/${last}'`)).toBe(true)
      expect(e.queryStems.length).toBeGreaterThan(0)
      // Defaults only name real fields
      for (const k of Object.keys(e.defaults ?? {})) expect(e.fields.some((f) => f.name === k)).toBe(true)
    })
  }
})

// Rule (CONSTITUTION 9.1): a data-entry field over master data offers "Add new" through the shared pickers —
// no new plain dropdown wrapped in the old "+" link.
describe('no plain dropdown with a "+" link', () => {
  const files: string[] = []
  const walk = (d: string) => { for (const f of readdirSync(d)) { const p = path.join(d, f); if (statSync(p).isDirectory()) walk(p); else if (p.endsWith('.tsx')) files.push(p) } }
  walk(path.join(import.meta.dir, '../src/pages'))
  test('WithAdd is only used where no quick form exists (sales order) or around a picker', () => {
    const offenders = files.flatMap((f) => {
      const s = readFileSync(f, 'utf8')
      return [...s.matchAll(/<WithAdd entity="(\w+)"[^>]*>\s*<Select\b/g)].map((m) => `${path.basename(f)} (${m[1]})`)
    })
    expect(offenders).toEqual([])
  })
})
