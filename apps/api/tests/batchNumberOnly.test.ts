// Run: bun test   (from apps/api) — a batch has one number, its batch number; the old WO- counter is retired (no database)
import { describe, expect, test } from 'bun:test'
import * as fs from 'fs'
import * as path from 'path'
import { PgDialect } from 'drizzle-orm/pg-core'
import type { SQL } from 'drizzle-orm'
import { NUMBERED_DOCUMENTS, numberingSchema } from '../src/services/companySettings'
import { DEFAULT_SEQUENCES, RETIRED_SEQUENCES } from '../src/utils/sequenceDefaults'
import { isRetiredCounter } from '../src/modules/admin/counters'
import { SOURCES } from '../src/modules/search/search.service'

const FORMAT = { prefix: 'QT', year: 'YY', separator: '-', padLength: 5, resetEachYear: false }

describe('the work order counter is retired', () => {
  test('no sequence and no Document numbers row gives out WO- numbers', () => {
    for (const key of RETIRED_SEQUENCES) {
      expect(DEFAULT_SEQUENCES).not.toHaveProperty(key)
      expect(NUMBERED_DOCUMENTS).not.toHaveProperty(key)
    }
  })

  test('its counters are not listed, whatever the year; batch counters are', () => {
    expect(isRetiredCounter('WORK_ORDER')).toBe(true)
    expect(isRetiredCounter('WORK_ORDER@2026')).toBe(true)
    expect(isRetiredCounter('BATCH:PI1729')).toBe(false)
    expect(isRetiredCounter('JOB_CARD')).toBe(false)
  })

  test('a settings screen opened before the update can still save: the old entry is dropped, the others kept', () => {
    const saved = numberingSchema.parse({ WORK_ORDER: { ...FORMAT, prefix: 'WO' }, QUOTATION: FORMAT })
    expect(saved).not.toHaveProperty('WORK_ORDER')
    expect(saved).toMatchObject({ QUOTATION: { prefix: 'QT' } })
  })

  test('an unknown document is still refused', () => {
    expect(numberingSchema.safeParse({ NOT_A_DOCUMENT: FORMAT }).success).toBe(false)
  })
})

describe('search', () => {
  const text = (query: SQL) => new PgDialect().sqlToQuery(query).sql
  test('a batch is found once: pieces are listed on their own only when their number is another one', () => {
    const lots = SOURCES.find(s => s.kind === 'Lot')
    expect(lots).toBeDefined()
    expect(text(lots!.query('%x%', 5))).toContain('l.lot_no is distinct from w.wo_no')
  })
})

test('no code gives a batch a WO- number', () => {
  const root = path.join(import.meta.dir, '../src')
  const files = fs.readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.ts'))
  const offenders = files.filter(f => /generateNumber\(\s*'WORK_ORDER'/.test(fs.readFileSync(path.join(root, f), 'utf8')))
  expect(offenders).toEqual([])
})
