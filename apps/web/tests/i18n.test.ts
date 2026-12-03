import { describe, expect, test } from 'bun:test'
import { DICTIONARIES, hasKey, makeTranslator, translate, type Lang, type MessageKey } from '../src/lib/i18n'
import { en } from '../src/lib/i18n/en'

const keys = Object.keys(en) as MessageKey[]
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('operator tablet languages', () => {
  test.each(['gu', 'hi'] as Lang[])('%s has every English key and no extra ones', (lang) => {
    const dict = DICTIONARIES[lang]
    expect(keys.filter((k) => !(k in dict))).toEqual([])
    expect(Object.keys(dict).filter((k) => !hasKey(k))).toEqual([])
  })

  test.each(['en', 'gu', 'hi'] as Lang[])('%s has no empty text', (lang) => {
    const dict = DICTIONARIES[lang]
    expect(Object.entries(dict).filter(([, v]) => typeof v !== 'string' || !v.trim()).map(([k]) => k)).toEqual([])
  })

  test.each(['gu', 'hi'] as Lang[])('%s keeps the same {placeholders} as English', (lang) => {
    const dict = DICTIONARIES[lang]
    const wrong = keys.filter((k) => placeholders(dict[k] ?? '').join() !== placeholders(en[k]).join())
    expect(wrong).toEqual([])
  })

  test('fills in {vars} and leaves an unknown one as it is', () => {
    expect(translate('en', 'home.taskYours', { task: 'T-12' })).toBe('Task T-12 is yours')
    expect(translate('en', 'home.taskYours')).toBe('Task {task} is yours')
    expect(translate('gu', 'login.step', { step: 2 })).toBe('સ્ટેપ 2 / 4')
  })

  test('falls back to English when a language has no text for a key', () => {
    const gu = DICTIONARIES.gu as Record<string, string>
    const saved = gu['task.pause']
    try {
      delete gu['task.pause']
      expect(translate('gu', 'task.pause')).toBe('Pause')
      gu['task.pause'] = ''
      expect(translate('gu', 'task.pause')).toBe('Pause')
    } finally {
      gu['task.pause'] = saved
    }
  })

  test('plurals pick .one / .other and fill {n}', () => {
    const t = makeTranslator('en')
    expect(t.p('home.cardsReady', 1)).toBe('1 job card ready to start')
    expect(t.p('home.cardsReady', 3)).toBe('3 job cards ready to start')
    expect(makeTranslator('hi').p('task.piecesOk', 5)).toBe('5 पीस OK')
  })
})
