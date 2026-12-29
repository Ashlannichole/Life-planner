import { describe, expect, it } from 'vitest'
import { GOAL_PRESETS, buildGoal, goalProgress, goalsThisWeek, januaryRange, logGoalDay, presetById, weekCount } from './goals.js'
import { mergeState } from './merge.js'
import { buildSchedule } from './scheduler.js'
import { initialState } from './model.js'

const TODAY = '2026-12-29' // a Tuesday

describe('presets', () => {
  it('are well formed', () => {
    const ids = new Set()
    for (const p of GOAL_PRESETS) {
      expect(ids.has(p.id)).toBe(false)
      ids.add(p.id)
      if (p.kind === 'steps') expect(p.steps.length).toBeGreaterThan(0)
      if (p.kind === 'weekly') expect(p.target).toBeGreaterThan(0)
      if (p.kind === 'challenge') expect(p.days).toBeGreaterThan(0)
    }
  })
})

describe('buildGoal', () => {
  it('spaces a chain of steps out from today', () => {
    const { goal, tasks } = buildGoal(presetById('sourdough'), TODAY)
    expect(goal.kind).toBe('steps')
    expect(tasks).toHaveLength(10)
    expect(tasks.every((t) => t.goalId === goal.id)).toBe(true)
    expect(tasks[0].notBefore).toBe(TODAY)
    expect(tasks[1].notBefore).toBe('2026-12-30')
    expect(tasks[1].deadline).toBe('2026-12-30') // a feeding is due that day
    expect(tasks.every((t) => t.type === 'want')).toBe(true)
  })

  it('makes one repeating task per weekly time, with spread-out starts', () => {
    const { goal, tasks } = buildGoal(presetById('workout'), TODAY)
    expect(goal.target).toBe(3)
    expect(tasks).toHaveLength(3)
    expect(tasks.every((t) => t.repeat === 'weekly')).toBe(true)
    expect(new Set(tasks.map((t) => t.startDate)).size).toBe(3)
  })

  it('starts Dry January on the next January 1st', () => {
    expect(januaryRange('2026-12-29')).toEqual({ start: '2027-01-01', end: '2027-01-31' })
    expect(januaryRange('2027-01-10')).toEqual({ start: '2027-01-10', end: '2027-01-31' })
    const { goal, tasks } = buildGoal(presetById('dry-january'), TODAY)
    expect(goal.startDate).toBe('2027-01-01')
    expect(goal.endDate).toBe('2027-01-31')
    expect(tasks).toHaveLength(1)
    expect(tasks[0].repeat).toBe('daily')
    expect(tasks[0].endDate).toBe('2027-01-31')
  })
})

describe('progress', () => {
  it('counts finished steps and finishes with the last one', () => {
    const { goal, tasks } = buildGoal(presetById('emergency-fund'), TODAY)
    expect(goalProgress(goal, tasks, TODAY).pct).toBe(0)
    const done = tasks.map((t, i) => (i < 2 ? { ...t, doneAt: TODAY } : t))
    const p = goalProgress(goal, done, TODAY)
    expect(p.label).toBe('2 of 4 steps')
    expect(p.finished).toBe(false)
    expect(p.next.title).toMatch(/savings account/)
    const all = tasks.map((t) => ({ ...t, doneAt: TODAY }))
    expect(goalProgress(goal, all, TODAY).finished).toBe(true)
  })

  it('counts a week at a time and ignores missed weeks', () => {
    const { goal } = buildGoal(presetById('workout'), TODAY)
    let goals = [goal]
    goals = logGoalDay(goals, goal.id, '2026-12-28', 1) // Monday
    goals = logGoalDay(goals, goal.id, '2026-12-29', 1)
    expect(weekCount(goals[0], '2026-12-28')).toBe(2)
    const p = goalProgress(goals[0], [], TODAY)
    expect(p.label).toBe('2 of 3 this week')
    expect(p.pct).toBeCloseTo(2 / 3)
    // undoing a check-off takes it back, and never goes below zero
    goals = logGoalDay(goals, goal.id, '2026-12-29', -1)
    goals = logGoalDay(goals, goal.id, '2026-12-29', -1)
    expect(weekCount(goals[0], '2026-12-28')).toBe(1)
  })

  it('tracks a challenge by days checked in', () => {
    const { goal } = buildGoal(presetById('dry-january'), TODAY)
    expect(goalProgress(goal, [], TODAY).notStarted).toBe(true)
    let goals = logGoalDay([goal], goal.id, '2027-01-01', 1)
    goals = logGoalDay(goals, goal.id, '2027-01-03', 1)
    const mid = goalProgress(goals[0], [], '2027-01-10')
    expect(mid.label).toBe('2 of 31 days')
    expect(mid.finished).toBe(false)
    expect(goalProgress(goals[0], [], '2027-02-01').finished).toBe(true)
  })

  it('lists goals that moved this week for the recap', () => {
    const { goal } = buildGoal(presetById('workout'), TODAY)
    const goals = logGoalDay([goal], goal.id, '2026-12-29', 1)
    expect(goalsThisWeek({ goals }, TODAY).map((x) => x.n)).toEqual([1])
    expect(goalsThisWeek({ goals }, '2027-01-06')).toEqual([])
  })
})

describe('in the plan', () => {
  const stateWith = (def, extra = {}) => {
    const { goal, tasks } = buildGoal(def, TODAY)
    return { ...initialState(), onboarded: true, goals: [goal], tasks, ...extra }
  }
  const titles = (s, from = 0, to = 13) =>
    buildSchedule(s, { today: TODAY }).days.slice(from, to + 1).flatMap((d) => d.items.map((i) => i.title))

  it('puts goal tasks on the schedule', () => {
    const items = buildSchedule(stateWith(presetById('workout')), { today: TODAY }).days.flatMap((d) => d.items)
    expect(items.some((i) => i.title === 'Workout' && i.goalId)).toBe(true)
  })

  it('keeps a paused goal off the plan, and brings it back on resume', () => {
    const s = stateWith(presetById('workout'))
    const paused = { ...s, goals: s.goals.map((g) => ({ ...g, pausedAt: TODAY })) }
    expect(titles(paused)).not.toContain('Workout')
    expect(titles({ ...paused, goals: s.goals })).toContain('Workout')
  })

  it('stops a challenge’s daily check-in after its last day', () => {
    const s = stateWith(presetById('dry-january'))
    const days = buildSchedule(s, { today: '2027-01-29' }).days
    const seen = days.filter((d) => d.items.some((i) => i.title === 'Stayed on track today')).map((d) => d.key)
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.every((k) => k <= '2027-01-31')).toBe(true)
  })
})

describe('sync', () => {
  it('keeps check-in counts from both devices', () => {
    const { goal } = buildGoal(presetById('workout'), TODAY)
    const base = { ...initialState(), goals: [goal] }
    const phone = { ...base, goals: logGoalDay(base.goals, goal.id, '2026-12-28', 1) }
    const ipad = { ...base, goals: logGoalDay(base.goals, goal.id, '2026-12-29', 1) }
    const merged = mergeState(base, phone, ipad)
    expect(merged.goals[0].days).toEqual({ '2026-12-28': 1, '2026-12-29': 1 })
  })

  it('a deleted goal stays deleted', () => {
    const { goal } = buildGoal(presetById('workout'), TODAY)
    const base = { ...initialState(), goals: [goal] }
    const local = { ...base, goals: [], deleted: { [goal.id]: 1 } }
    const remote = { ...base, goals: logGoalDay(base.goals, goal.id, '2026-12-29', 1) }
    expect(mergeState(base, local, remote).goals).toEqual([])
  })
})
