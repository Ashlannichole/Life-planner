import { useState } from 'react'
import { goalProgress, isPaused } from '../lib/goals.js'
import { dayLabel, level, yearCounts, yearMonths, yearStats } from '../lib/yearview.js'
import { useStore } from '../store.jsx'
import { Sheet } from './ui.jsx'

/** The year at a glance: a square for every day, filled in when something happened. */
export default function YearSheet({ goalId = null, onClose }) {
  const { state, today } = useStore()
  const thisYear = Number(today.slice(0, 4))
  const goals = state.goals || []
  const [pick, setPick] = useState(goalId)
  const goal = goals.find((g) => g.id === pick) || null
  const [year, setYear] = useState(() => {
    const g = goals.find((x) => x.id === goalId)
    return g?.endDate ? Number(g.startDate.slice(0, 4)) : thisYear
  })

  const choose = (id) => {
    setPick(id)
    const g = goals.find((x) => x.id === id)
    if (g?.endDate) setYear(Number(g.startDate.slice(0, 4)))
    else setYear(thisYear)
  }

  const counts = yearCounts(state, goal, year)
  const stats = yearStats(counts, { year, today, from: goal?.startDate, to: goal?.endDate })
  const months = yearMonths(year)
  const isChallenge = goal?.kind === 'challenge'
  const inRange = (d) => (!goal ? true : d >= goal.startDate && (!goal.endDate || d <= goal.endDate))
  const finished = goal && goalProgress(goal, state.tasks, today).finished

  const headline = isChallenge ? `${stats.activeDays} of ${stats.total} days` : `${stats.activeDays} of ${stats.elapsed} days`
  const caption = goal
    ? isChallenge
      ? finished
        ? 'Every one of those days is something you did.'
        : 'Every day you check in counts.'
      : `${stats.times} ${stats.times === 1 ? 'time' : 'times'} so far this year`
    : `${stats.times} things finished so far this year`

  return (
    <Sheet title="Your year" onClose={onClose}>
      <div className="stack">
        <div className="chips">
          <button className={`chip ${!goal ? 'on' : ''}`} onClick={() => choose(null)}>
            🌼 Everything
          </button>
          {goals.map((g) => (
            <button key={g.id} className={`chip ${pick === g.id ? 'on' : ''}`} onClick={() => choose(g.id)}>
              {g.emoji} {g.title}
              {isPaused(g) ? ' (paused)' : ''}
            </button>
          ))}
        </div>

        <div className="row spread">
          <button className="icon-btn" onClick={() => setYear(year - 1)} aria-label="Previous year" disabled={year <= thisYear - 5}>
            ‹
          </button>
          <b>{year}</b>
          <button className="icon-btn" onClick={() => setYear(year + 1)} aria-label="Next year" disabled={year >= thisYear + 1}>
            ›
          </button>
        </div>

        <div className="card year-stat">
          <b className="year-big">{headline}</b>
          <span className="muted small">{caption}</span>
          <div className="progress" aria-hidden="true">
            <span style={{ width: `${Math.round((isChallenge ? stats.activeDays / (stats.total || 1) : stats.pct) * 100)}%` }} />
          </div>
        </div>

        <div className="year-grid" role="img" aria-label={`${year} calendar: ${headline}`}>
          {months.map((m) => (
            <div className="year-row" key={m.label}>
              <span className="year-month">{m.label}</span>
              <div className="year-days">
                {m.days.map((d) => {
                  const n = counts[d] || 0
                  const cls = ['px', `l${level(n)}`, d > today ? 'future' : '', inRange(d) ? '' : 'out', d === today ? 'today' : ''].join(' ')
                  return <span key={d} className={cls} title={`${dayLabel(d)}${n ? `: ${n}` : ''}`} />
                })}
              </div>
            </div>
          ))}
        </div>
        <p className="muted small" style={{ margin: 0 }}>
          Darker means more got done that day. Empty squares are just days off.
        </p>
      </div>
    </Sheet>
  )
}
