// The year at a glance: one small square per day, like the habit-tracker posters.
// Shows how many days a goal (or anything at all) happened, counting only what was done.

import { addDays, diffDays, fromKey } from './dates.js'
import { daySummaries } from './history.js'

const pad = (n) => String(n).padStart(2, '0')

export const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** The 12 months of a year with every day key: [{ label, days: ['YYYY-MM-DD', …] }]. */
export function yearMonths(year) {
  return MONTH_NAMES.map((label, m) => {
    const length = new Date(year, m + 1, 0).getDate()
    return { label, days: Array.from({ length }, (_, i) => `${year}-${pad(m + 1)}-${pad(i + 1)}` ) }
  })
}

/** Check-offs per day in a year: for one goal, or for everything when goal is null. */
export function yearCounts(state, goal, year) {
  if (goal) {
    return Object.fromEntries(Object.entries(goal.days || {}).filter(([d]) => d.startsWith(`${year}-`)))
  }
  const out = {}
  for (const [d, s] of Object.entries(daySummaries(state, `${year}-01-01`, `${year}-12-31`))) if (s.n) out[d] = s.n
  return out
}

/** 0 for nothing, then 1–4 for how much happened that day. */
export const level = (n) => (!n ? 0 : n >= 4 ? 4 : n >= 3 ? 3 : n >= 2 ? 2 : 1)

/**
 * Totals for the year view. `from`/`to` bound the days that count (a challenge's own run, or
 * the start of the year up to today). Days before `from` or after today don't count against anyone.
 */
export function yearStats(counts, { year, today, from = null, to = null }) {
  const first = from && from > `${year}-01-01` ? from : `${year}-01-01`
  const lastOfYear = `${year}-12-31`
  const rangeEnd = to && to < lastOfYear ? to : lastOfYear
  const upTo = today < rangeEnd ? today : rangeEnd
  const elapsed = upTo >= first ? diffDays(first, upTo) + 1 : 0
  const total = diffDays(first, rangeEnd) + 1
  let activeDays = 0
  let times = 0
  for (const [d, n] of Object.entries(counts)) {
    if (d < first || d > rangeEnd) continue
    activeDays += 1
    times += n
  }
  return { activeDays, times, elapsed, total: Math.max(0, total), pct: elapsed ? activeDays / elapsed : 0 }
}

/** Month label for a day key, for tooltips. */
export const dayLabel = (key) => {
  const d = fromKey(key)
  return `${MONTH_NAMES[d.getMonth()]} ${d.getDate()}`
}

export { addDays }
