import { useState } from 'react'
import { GOAL_GROUPS, GOAL_KINDS, GOAL_PRESETS, januaryRange } from '../lib/goals.js'
import { formatShortDate } from '../lib/dates.js'
import { useStore } from '../store.jsx'
import { Chips, Segmented, Sheet, useToast } from './ui.jsx'

const TARGETS = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ id: n, label: `${n}×` }))
const LENGTHS = [7, 14, 21, 30].map((n) => ({ id: n, label: `${n} days` }))

/** Pick a goal from ideas, or make your own. Starting points for people who don't know where to begin. */
export default function GoalPicker({ onClose }) {
  const { actions, today } = useStore()
  const toast = useToast()
  const [chosen, setChosen] = useState(null) // a preset, or { custom: true }
  const easy = GOAL_PRESETS.filter((p) => p.easy)

  const add = (def, options) => {
    actions.addGoal(def, options)
    toast(`${def.emoji || '🎯'} Goal added. It’s on your plan now`)
    onClose()
  }

  if (chosen) return <GoalSetup def={chosen} onBack={() => setChosen(null)} onAdd={add} onClose={onClose} today={today} />

  return (
    <Sheet title="Pick a goal" onClose={onClose}>
      <div className="stack">
        <p className="muted small" style={{ margin: 0 }}>
          A few goals work better than a lot. Pick what feels good, and you can always change it later.
        </p>

        <div className="stack" style={{ gap: 8 }}>
          <p className="section-title">Easy first wins</p>
          {easy.map((p) => (
            <PresetRow key={p.id} preset={p} onPick={setChosen} />
          ))}
        </div>

        {GOAL_GROUPS.map((g) => (
          <div className="stack" style={{ gap: 8 }} key={g.id}>
            <p className="section-title">
              {g.icon} {g.label}
            </p>
            {GOAL_PRESETS.filter((p) => p.group === g.id && !p.easy).map((p) => (
              <PresetRow key={p.id} preset={p} onPick={setChosen} />
            ))}
          </div>
        ))}

        <button className="btn ghost" onClick={() => setChosen({ custom: true, kind: 'steps', emoji: '🎯', title: '' })}>
          ✏️ Make my own goal
        </button>
      </div>
    </Sheet>
  )
}

function kindHint(p) {
  if (p.kind === 'weekly') return `${p.target}× a week`
  if (p.kind === 'challenge') return `${p.days} days`
  return `${p.steps.length} steps`
}

function PresetRow({ preset, onPick }) {
  return (
    <button className="card goal-preset" onClick={() => onPick(preset)}>
      <span className="goal-emoji" aria-hidden="true">
        {preset.emoji}
      </span>
      <span style={{ textAlign: 'left', flex: 1 }}>
        <b>{preset.title}</b>
        <br />
        <span className="muted small">{preset.blurb}</span>
      </span>
      <span className="chip small">{kindHint(preset)}</span>
    </button>
  )
}

/** Look it over, tweak it, add it. */
function GoalSetup({ def, onBack, onAdd, onClose, today }) {
  const custom = !!def.custom
  const [kind, setKind] = useState(def.kind)
  const [title, setTitle] = useState(def.title)
  const [target, setTarget] = useState(def.target || 3)
  const [days, setDays] = useState(def.days || 30)
  const [stepText, setStepText] = useState('')

  const shown = custom ? { ...def, kind } : def
  const jan = shown.startRule === 'january' ? januaryRange(today) : null
  const customSteps = stepText
    .split('\n')
    .map((t) => t.trim())
    .filter(Boolean)
    // Spread custom steps a few days apart so they don't all land at once.
    .map((t, i) => ({ title: t, day: i * 3, minutes: 30 }))

  const ready = title.trim() && (kind !== 'steps' || !custom || customSteps.length > 0)

  const submit = (e) => {
    e.preventDefault()
    if (!ready) return
    const options = { title }
    if (kind === 'weekly') options.target = target
    if (kind === 'challenge') options.days = days
    if (custom) {
      const base = { ...def, kind, title, taskTitle: title, checkTitle: `${title}: check in` }
      if (kind === 'steps') options.steps = customSteps
      onAdd(base, options)
    } else {
      onAdd(def, options)
    }
  }

  return (
    <Sheet title={custom ? 'Your goal' : def.title} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <button type="button" className="btn ghost small" style={{ alignSelf: 'flex-start' }} onClick={onBack}>
          ← All ideas
        </button>

        {custom ? (
          <>
            <input className="input" placeholder="What do you want to do?" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
            <Segmented options={GOAL_KINDS} value={kind} onChange={setKind} />
            <p className="muted small" style={{ margin: 0 }}>
              {GOAL_KINDS.find((k) => k.id === kind).blurb}
            </p>
          </>
        ) : (
          <p className="muted" style={{ margin: 0 }}>
            {def.emoji} {def.blurb}
          </p>
        )}

        {kind === 'weekly' && (
          <div className="stack" style={{ gap: 6 }}>
            <b>How many times a week?</b>
            <Chips options={TARGETS} value={target} onChange={setTarget} />
            <p className="muted small" style={{ margin: 0 }}>
              Pick a number you’d feel good about on a normal week. Smaller is fine.
            </p>
          </div>
        )}

        {kind === 'challenge' && (
          <div className="stack" style={{ gap: 6 }}>
            {jan ? (
              <p style={{ margin: 0 }}>
                <b>
                  {formatShortDate(jan.start)} – {formatShortDate(jan.end)}
                </b>
                <br />
                <span className="muted small">You’ll get a quick check-in each evening. You decide what “on track” means.</span>
              </p>
            ) : (
              <>
                <b>How long?</b>
                <Chips options={LENGTHS} value={days} onChange={setDays} />
              </>
            )}
          </div>
        )}

        {kind === 'steps' && !custom && (
          <div className="stack" style={{ gap: 4 }}>
            <b>The steps</b>
            {def.steps.map((s, i) => (
              <div key={i} className="small">
                {i + 1}. {s.title}
              </div>
            ))}
            <p className="muted small" style={{ margin: 0 }}>
              They’ll be spaced out over your coming weeks. Edit any of them later in Tasks.
            </p>
          </div>
        )}

        {kind === 'steps' && custom && (
          <div className="stack" style={{ gap: 6 }}>
            <b>Break it into small steps</b>
            <textarea className="input" rows={5} placeholder={'One step per line, in order\nExample: Pick a day to start'} value={stepText} onChange={(e) => setStepText(e.target.value)} />
            <p className="muted small" style={{ margin: 0 }}>
              They’ll be spaced a few days apart.
            </p>
          </div>
        )}

        <button className="btn primary" type="submit" disabled={!ready}>
          Add to my plan
        </button>
      </form>
    </Sheet>
  )
}
