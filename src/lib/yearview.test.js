import { describe, expect, it } from 'vitest'
import { initialState } from './model.js'
import { level, yearCounts, yearMonths, yearStats } from './yearview.js'

describe('yearMonths', () => {
  it('has every day of the year, leap years included', () => {
    expect(yearMonths(2027).reduce((t, m) => t + m.days.length, 0)).toBe(365)
    expect(yearMonths(2028).reduce((t, m) => t + m.days.length, 0)).toBe(366)
    expect(yearMonths(2027)[0].days[0]).toBe('2027-01-01')
  })
})

describe('yearCounts', () => {
  it('reads a goal’s own check-ins for one year', () => {
    const goal = { id: 'g', days: { '2027-01-02': 1, '2026-12-30': 2 } }
    expect(yearCounts({}, goal, 2027)).toEqual({ '2027-01-02': 1 })
  })

  it('counts everything done in a year, including older compacted days', () => {
    const state = {
      ...initialState(),
      completions: [{ id: 'a', date: '2027-03-01', taskId: 't' }, { id: 'b', date: '2027-03-01', taskId: 't' }],
      history: { days: { '2027-02-01': { n: 3 } }, tasks: {} },
    }
    expect(yearCounts(state, null, 2027)).toEqual({ '2027-03-01': 2, '2027-02-01': 3 })
  })
})

describe('yearStats', () => {
  it('counts days so far, never the days still to come', () => {
    const counts = { '2027-01-01': 1, '2027-01-02': 2, '2027-01-05': 1 }
    const s = yearStats(counts, { year: 2027, today: '2027-01-10' })
    expect(s).toMatchObject({ activeDays: 3, times: 4, elapsed: 10, total: 365 })
  })

  it('measures a challenge against its own run', () => {
    const counts = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`2027-01-${String(i + 1).padStart(2, '0')}`, 1]))
    const s = yearStats(counts, { year: 2027, today: '2027-03-01', from: '2027-01-01', to: '2027-01-31' })
    expect(s).toMatchObject({ activeDays: 20, total: 31, elapsed: 31 })
  })

  it('is empty before a goal starts', () => {
    const s = yearStats({}, { year: 2027, today: '2026-12-29', from: '2027-01-01', to: '2027-01-31' })
    expect(s).toMatchObject({ activeDays: 0, elapsed: 0, total: 31, pct: 0 })
  })
})

describe('level', () => {
  it('goes from empty to darkest', () => {
    expect([0, 1, 2, 3, 4, 9].map(level)).toEqual([0, 1, 2, 3, 4, 4])
  })
})
