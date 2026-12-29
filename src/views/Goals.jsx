import { useState } from 'react'
import GoalPicker from '../components/GoalPicker.jsx'
import { Icon, Sheet } from '../components/ui.jsx'
import { formatShortDate } from '../lib/dates.js'
import { MAX_ACTIVE_GOALS, goalProgress, isPaused } from '../lib/goals.js'
import { useStore } from '../store.jsx'

export default function Goals({ onBack }) {
  const { state, today } = useStore()
  const [picking, setPicking] = useState(false)
  const goals = state.goals || []
  const rows = goals.map((goal) => ({ goal, p: goalProgress(goal, state.tasks, today) }))
  const active = rows.filter((r) => !isPaused(r.goal) && !r.p.finished)
  const paused = rows.filter((r) => isPaused(r.goal))
  const finished = rows.filter((r) => !isPaused(r.goal) && r.p.finished)

  return (
    <div className="stack">
      <div className="row spread">
        <div className="row">
          <button className="icon-btn" onClick={onBack} aria-label="Back">
            <Icon name="back" />
          </button>
          <h1>Goals</h1>
        </div>
        <button className="btn primary small" onClick={() => setPicking(true)}>
          <Icon name="plus" /> New
        </button>
      </div>

      {goals.length === 0 && (
        <div className="empty card">
          <span className="big-emoji">🌱</span>
          <b>What do you want more of this year?</b>
          <p className="small muted">
            Goals turn into small tasks on your plan, so you never have to remember them. Not sure where to start? We have ideas.
          </p>
          <button className="btn primary" onClick={() => setPicking(true)}>
            See ideas
          </button>
        </div>
      )}

      {active.length > MAX_ACTIVE_GOALS && (
        <p className="muted small" style={{ margin: 0 }}>
          That’s a lot on your plate. You can pause a few and bring them back when there’s room. 🌿
        </p>
      )}

      {active.map((r) => (
        <GoalCard key={r.goal.id} {...r} />
      ))}

      {paused.length > 0 && (
        <div className="stack" style={{ gap: 8 }}>
          <p className="section-title">Paused</p>
          {paused.map((r) => (
            <GoalCard key={r.goal.id} {...r} />
          ))}
        </div>
      )}

      {finished.length > 0 && (
        <div className="stack" style={{ gap: 8 }}>
          <p className="section-title">Finished 🎉</p>
          {finished.map((r) => (
            <GoalCard key={r.goal.id} {...r} />
          ))}
        </div>
      )}

      {picking && <GoalPicker onClose={() => setPicking(false)} />}
    </div>
  )
}

function GoalCard({ goal, p }) {
  const { actions } = useStore()
  const [menu, setMenu] = useState(false)
  const paused = isPaused(goal)

  return (
    <div className="card stack goal-card" style={{ gap: 10, opacity: paused ? 0.7 : 1 }}>
      <div className="row spread" style={{ alignItems: 'flex-start' }}>
        <div className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
          <span className="goal-emoji" aria-hidden="true">
            {goal.emoji}
          </span>
          <div>
            <b>{goal.title}</b>
            <div className="muted small">{p.notStarted ? `Starts ${formatShortDate(goal.startDate)}` : p.label}</div>
          </div>
        </div>
        <button className="icon-btn" onClick={() => setMenu(true)} aria-label="Goal options">
          <span aria-hidden="true">⋯</span>
        </button>
      </div>

      <div className="progress" aria-hidden="true">
        <span style={{ width: `${Math.round(p.pct * 100)}%` }} />
      </div>

      {goal.kind === 'weekly' && (
        <div className="row wrap" style={{ gap: 6 }}>
          {p.weeks.map((w) => (
            <span key={w.start} className={`week-dot ${w.hit ? 'hit' : ''} ${w.current ? 'current' : ''}`} title={`Week of ${formatShortDate(w.start)}`} />
          ))}
        </div>
      )}

      {goal.kind === 'challenge' && (
        <div className="sticker-grid">
          {p.cells.map((c) => (
            <span key={c.date} className={`sticker ${c.done ? 'done' : ''} ${c.future ? 'future' : ''}`} title={formatShortDate(c.date)}>
              {c.done ? '🌱' : ''}
            </span>
          ))}
        </div>
      )}

      {p.sub && <div className="small muted">{p.sub}</div>}

      {menu && (
        <Sheet title={goal.title} onClose={() => setMenu(false)}>
          <div className="menu">
            {paused ? (
              <button
                onClick={() => {
                  actions.resumeGoal(goal.id)
                  setMenu(false)
                }}
              >
                ▶️ Resume
              </button>
            ) : (
              <button
                onClick={() => {
                  actions.pauseGoal(goal.id)
                  setMenu(false)
                }}
              >
                ⏸ Pause for now
              </button>
            )}
            <button
              onClick={() => {
                actions.deleteGoal(goal.id)
                setMenu(false)
              }}
            >
              🗑 Let this one go
            </button>
          </div>
        </Sheet>
      )}
    </div>
  )
}
