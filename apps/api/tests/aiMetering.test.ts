import { describe, expect, test } from 'bun:test'
import { DEFAULT_AI_PRICES, billedUsd, monthRange, priceOfModel, providerCostUsd, round } from '@/services/aiMetering'

const opus55 = DEFAULT_AI_PRICES.find(p => p.model === 'claude-opus-5-5')!

describe('AI metering: cost', () => {
  test('tokens × the model price per million (published Opus 5.5: $4 in, $20 out)', () => {
    // 40,000 in + 4,000 out = 0.16 + 0.08
    expect(providerCostUsd(opus55, { inputTokens: 40_000, outputTokens: 4_000 })).toBeCloseTo(0.24, 6)
  })
  test('cache reads and writes are priced apart from plain input', () => {
    const c = providerCostUsd(opus55, { inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000, cacheWriteTokens: 1_000_000 })
    expect(c).toBeCloseTo(opus55.cacheReadPerMtok + opus55.cacheWritePerMtok, 6)
    expect(opus55.cacheReadPerMtok).toBe(0.2)
  })
  test('no tokens, no cost', () => {
    expect(providerCostUsd(opus55, { inputTokens: 0, outputTokens: 0 })).toBe(0)
  })
})

describe('AI metering: what the company pays', () => {
  test('by default clients pay exactly the provider cost (adjustments 0)', () => {
    expect(billedUsd(0.24, 0, 0)).toBeCloseTo(0.24, 9)
  })
  test('the model adjustment and the company adjustment multiply', () => {
    expect(billedUsd(1, 20, 0)).toBeCloseTo(1.2, 9)
    expect(billedUsd(1, 20, 10)).toBeCloseTo(1.32, 9)
  })
  test('a discount lowers the bill (and the margin goes negative)', () => {
    expect(billedUsd(1, 0, -25)).toBeCloseTo(0.75, 9)
  })
  test('margin = billed − cost', () => {
    const cost = 2, billed = billedUsd(cost, 30, 0)
    expect(round(billed - cost, 6)).toBe(0.6)
  })
})

describe('AI metering: price list', () => {
  test('the list holds the current Claude models at their published input / output prices', () => {
    const at = (m: string) => { const p = DEFAULT_AI_PRICES.find(x => x.model === m)!; return [p.inputPerMtok, p.outputPerMtok] }
    expect(at('claude-fable-5-2')).toEqual([8, 40])
    expect(at('claude-opus-5-5')).toEqual([4, 20])
    expect(at('claude-sonnet-5-5')).toEqual([2, 10])
    expect(at('claude-haiku-5-5')).toEqual([0.1, 0.5])
    expect(DEFAULT_AI_PRICES.filter(p => p.provider === 'claude').every(p => p.adjustPct === 0)).toBe(true)
    // Other providers are priced too, with the owner's margin, so their calls never show as 0
    expect(priceOfModel(DEFAULT_AI_PRICES, 'gpt-4o-mini-2024-07-18')?.model).toBe('gpt-4o-mini')
    expect(priceOfModel(DEFAULT_AI_PRICES, 'gemini-2.5-pro')?.adjustPct).toBe(25)
  })
  test('a dated variant uses the longest listed id it starts with; an unknown model is not priced', () => {
    expect(priceOfModel(DEFAULT_AI_PRICES, 'claude-opus-5-5-20261101')?.model).toBe('claude-opus-5-5')
    expect(priceOfModel(DEFAULT_AI_PRICES, 'claude-opus-5-20260101')?.model).toBe('claude-opus-5')
    expect(priceOfModel(DEFAULT_AI_PRICES, 'some-other-model')).toBeNull()
  })
})

describe('AI metering: month', () => {
  test('a month of the company clock (India, +5:30) starts at 18:30 UTC the evening before', () => {
    const { from, to } = monthRange('2026-12', 'Asia/Kolkata')
    expect(from.toISOString()).toBe('2026-11-30T18:30:00.000Z')
    expect(to.toISOString()).toBe('2026-12-31T18:30:00.000Z')
  })
  test('December rolls into January of the next year', () => {
    expect(monthRange('2026-12', 'UTC').to.toISOString()).toBe('2027-01-01T00:00:00.000Z')
  })
})
