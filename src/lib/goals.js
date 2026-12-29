// Goals: the big-picture layer. A goal never lives apart from the daily plan: it
// turns into ordinary tasks that the scheduler places, so goals show up in Today
// the same way laundry does.
//
// Three kinds, because "ongoing" goals are the ones that never feel finished:
//   steps     a short chain of small tasks with a real finish line
//   weekly    "N times a week". The week is the unit, a missed week just resets
//   challenge a fixed run of days (Dry January) with a daily check-in
//
// Nothing here ever counts what wasn't done. Progress only goes up.

import { addDays, diffDays, startOfWeek } from './dates.js'
import { makeTask, uid } from './model.js'

export const MAX_ACTIVE_GOALS = 5

export const GOAL_KINDS = [
  { id: 'steps', label: 'Steps', blurb: 'A few small steps with a finish line' },
  { id: 'weekly', label: 'Weekly', blurb: 'Do it a few times each week' },
  { id: 'challenge', label: 'Challenge', blurb: 'A set run of days, checked in daily' },
]

export const GOAL_GROUPS = [
  { id: 'body', label: 'Body & energy', icon: '💪' },
  { id: 'money', label: 'Money', icon: '💰' },
  { id: 'career', label: 'Career', icon: '🚀' },
  { id: 'make', label: 'Make & learn', icon: '🧶' },
  { id: 'home', label: 'Home', icon: '🏡' },
  { id: 'people', label: 'People & fun', icon: '🎈' },
]

const step = (title, day, extra = {}) => ({ title, day, ...extra })

/** Starter ideas for people who don't know where to begin. `easy` ones are offered first. */
export const GOAL_PRESETS = [
  // ---- Body & energy
  {
    id: 'dry-january', group: 'body', emoji: '🌿', title: 'Dry or damp January', kind: 'challenge',
    blurb: '31 days. Dry, or damp if you want some wiggle room, and you decide what that means.',
    days: 31, checkTitle: 'Stayed on track today', startRule: 'january',
  },
  {
    id: 'workout', group: 'body', emoji: '🏋️', title: 'Work out', kind: 'weekly', easy: true,
    blurb: 'Move your body a few times a week. The week is what counts.',
    target: 3, taskTitle: 'Workout', minutes: 45, category: 'selfcare', type: 'want',
  },
  {
    id: 'walks', group: 'body', emoji: '🚶', title: 'Take walks', kind: 'weekly',
    blurb: 'A little fresh air, a few times a week.',
    target: 4, taskTitle: 'Go for a walk', minutes: 20, category: 'selfcare', type: 'want',
  },
  {
    id: 'bedtime', group: 'body', emoji: '🌙', title: 'Better sleep reset', kind: 'challenge',
    blurb: 'Three weeks of winding down on time.',
    days: 21, checkTitle: 'Wound down on time', startRule: 'today',
  },

  // ---- Money
  {
    id: 'investing', group: 'money', emoji: '📈', title: 'Learn about investing', kind: 'steps',
    blurb: 'From “I should learn this” to your first automatic contribution.',
    steps: [
      step('Read or watch one beginner investing guide', 0, { minutes: 60 }),
      step('Decide how much you can put in each month', 7, { minutes: 30 }),
      step('Compare account options and pick one', 14, { minutes: 45 }),
      step('Open the account', 21, { minutes: 30 }),
      step('Set up an automatic contribution', 28, { minutes: 15 }),
      step('Check in on it and note what you learned', 60, { minutes: 20 }),
    ],
  },
  {
    id: 'emergency-fund', group: 'money', emoji: '🛟', title: 'Start a savings cushion', kind: 'steps',
    blurb: 'A small, steady safety net.',
    steps: [
      step('Look at last month’s spending', 0, { minutes: 30 }),
      step('Pick a savings target you can live with', 3, { minutes: 15 }),
      step('Open a separate savings account', 7, { minutes: 30 }),
      step('Set up an automatic weekly transfer', 10, { minutes: 15 }),
    ],
  },
  {
    id: 'budget-check', group: 'money', emoji: '🧾', title: 'Weekly money check-in', kind: 'weekly', easy: true,
    blurb: 'Fifteen minutes to see where things stand.',
    target: 1, taskTitle: 'Money check-in', minutes: 15, category: 'admin', type: 'need',
  },

  // ---- Career
  {
    id: 'hybrid-role', group: 'career', emoji: '🧭', title: 'Ask for a new role', kind: 'steps',
    blurb: 'Make the case for the work you want to be doing.',
    steps: [
      step('Write down your five best wins and what they led to', 0, { minutes: 45 }),
      step('Describe the role you want, in a few sentences', 5, { minutes: 30 }),
      step('Book time with your manager', 10, { minutes: 10 }),
      step('Have the conversation', 14, { minutes: 45 }),
      step('Follow up in writing', 15, { minutes: 15 }),
    ],
  },
  {
    id: 'job-search', group: 'career', emoji: '💼', title: 'Get job search ready', kind: 'steps',
    blurb: 'Be ready to apply with confidence.',
    steps: [
      step('Update your resume', 0, { minutes: 60 }),
      step('Refresh your LinkedIn', 4, { minutes: 45 }),
      step('List ten roles or companies you’d love', 8, { minutes: 45 }),
      step('Message three people who do the work you want', 14, { minutes: 30 }),
      step('Practice your interview stories out loud', 21, { minutes: 45 }),
      step('Apply to your first five', 28, { minutes: 90 }),
    ],
  },
  {
    id: 'skill-practice', group: 'career', emoji: '🧠', title: 'Practice a skill', kind: 'weekly',
    blurb: 'Short, regular practice beats long, rare sessions.',
    target: 2, taskTitle: 'Skill practice', minutes: 30, category: 'admin', type: 'need',
  },

  // ---- Make & learn
  {
    id: 'sourdough', group: 'make', emoji: '🍞', title: 'Make a sourdough starter', kind: 'steps', type: 'want',
    blurb: 'A week of tiny daily feedings, then your first loaf.',
    steps: [
      step('Mix your starter (flour and water)', 0, { minutes: 10, window: 0 }),
      step('Feed your starter: day 2', 1, { minutes: 5, window: 0 }),
      step('Feed your starter: day 3', 2, { minutes: 5, window: 0 }),
      step('Feed your starter: day 4', 3, { minutes: 5, window: 0 }),
      step('Feed your starter: day 5', 4, { minutes: 5, window: 0 }),
      step('Feed your starter: day 6', 5, { minutes: 5, window: 0 }),
      step('Feed your starter: day 7', 6, { minutes: 5, window: 0 }),
      step('Float test: is it ready?', 7, { minutes: 10, window: 1 }),
      step('Bake your first loaf', 8, { minutes: 90, window: 4 }),
      step('Bake loaf number two', 15, { minutes: 90 }),
    ],
  },
  {
    id: 'read-more', group: 'make', emoji: '📚', title: 'Read more', kind: 'weekly', easy: true,
    blurb: 'A few cozy reading sessions each week.',
    target: 4, taskTitle: 'Read for 20 minutes', minutes: 20, category: 'hobby', type: 'want',
  },
  {
    id: 'launch-app', group: 'make', emoji: '📱', title: 'Launch an app', kind: 'steps',
    blurb: 'From “almost done” to live on the App Store.',
    steps: [
      step('Pick the one app to launch first', 0, { minutes: 20 }),
      step('Set up your developer account', 3, { minutes: 45 }),
      step('Write the privacy policy and store description', 10, { minutes: 60 }),
      step('Add your paywall or ads', 17, { minutes: 90 }),
      step('Test it with a few friends', 24, { minutes: 60 }),
      step('Submit for review', 35, { minutes: 45 }),
      step('Tell people it’s live', 42, { minutes: 30 }),
    ],
  },
  {
    id: 'craft-project', group: 'make', emoji: '🧵', title: 'Finish a craft project', kind: 'steps', type: 'want',
    blurb: 'One project, start to finish.',
    steps: [
      step('Choose the pattern', 0, { minutes: 20 }),
      step('Gather your supplies', 3, { minutes: 30 }),
      step('Start it and do the first section', 7, { minutes: 45 }),
      step('Work on it: halfway', 21, { minutes: 60 }),
      step('Finish and show someone', 35, { minutes: 60 }),
    ],
  },

  // ---- Home
  {
    id: 'home-reset', group: 'home', emoji: '🧺', title: 'Weekly home reset', kind: 'weekly', easy: true,
    blurb: 'One tidy-up session that keeps the week calm.',
    target: 1, taskTitle: 'Home reset', minutes: 45, category: 'cleaning', type: 'need',
  },
  {
    id: 'declutter', group: 'home', emoji: '📦', title: 'Declutter one space at a time', kind: 'steps',
    blurb: 'A different spot each week, nothing overwhelming.',
    steps: [
      step('Declutter the closet', 0, { minutes: 60 }),
      step('Declutter the kitchen cabinets', 7, { minutes: 45 }),
      step('Declutter the bathroom', 14, { minutes: 30 }),
      step('Sort paperwork and the desk', 21, { minutes: 60 }),
      step('Take everything to donate', 28, { minutes: 30 }),
    ],
  },
  {
    id: 'meal-prep', group: 'home', emoji: '🥘', title: 'Weekly meal prep', kind: 'weekly',
    blurb: 'Future you will be glad.',
    target: 1, taskTitle: 'Meal prep', minutes: 60, category: 'cooking', type: 'need',
  },

  // ---- People & fun
  {
    id: 'see-friends', group: 'people', emoji: '💬', title: 'Connect with people', kind: 'weekly', easy: true,
    blurb: 'A call, a text thread or a coffee with someone you like.',
    target: 1, taskTitle: 'Connect with a friend', minutes: 30, category: 'social', type: 'want',
  },
  {
    id: 'journal', group: 'people', emoji: '📓', title: 'Journal', kind: 'weekly', easy: true,
    blurb: 'A few minutes to get it out of your head.',
    target: 3, taskTitle: 'Journal for 10 minutes', minutes: 10, category: 'hobby', type: 'want',
  },
  {
    id: 'plan-trip', group: 'people', emoji: '✈️', title: 'Plan a trip', kind: 'steps', type: 'want',
    blurb: 'Get from “someday” to booked.',
    steps: [
      step('Choose dates and a rough budget', 0, { minutes: 30 }),
      step('Pick a destination', 5, { minutes: 30 }),
      step('Book transportation', 10, { minutes: 30 }),
      step('Book lodging', 14, { minutes: 30 }),
      step('Sketch a loose itinerary', 21, { minutes: 45 }),
    ],
  },
]

export const presetById = (id) => GOAL_PRESETS.find((p) => p.id === id) || null

// ---------------------------------------------------------------------------
// Building a goal

/** Dry January starts on the next January 1st, or today if it's already January. */
export function januaryRange(today) {
  const [y, m] = today.split('-').map(Number)
  if (m === 1) return { start: today, end: `${y}-01-31` }
  return { start: `${y + 1}-01-01`, end: `${y + 1}-01-31` }
}

/**
 * Turn a preset (or a custom definition shaped like one) into a goal and the
 * tasks that carry it into the plan. Options: { target, days, steps } overrides.
 */
export function buildGoal(def, today, options = {}) {
  const kind = def.kind
  const goal = {
    id: uid(),
    presetId: def.id || null,
    title: (options.title ?? def.title).trim(),
    emoji: def.emoji || '🎯',
    kind,
    createdAt: Date.now(),
    startDate: today,
    endDate: null,
    target: null,
    days: {}, // 'YYYY-MM-DD' → check-offs that day, so progress survives history compaction
    pausedAt: null,
  }
  const type = def.type || 'need'
  const own = { goalId: goal.id, startDate: today }
  const tasks = []

  if (kind === 'steps') {
    const steps = (options.steps ?? def.steps ?? []).filter((s) => s.title?.trim())
    steps.forEach((s, i) => {
      const notBefore = addDays(today, s.day || 0)
      tasks.push(
        makeTask({
          ...own,
          title: s.title.trim(),
          type: s.type || type,
          minutes: s.minutes || 30,
          category: s.category || undefined,
          notBefore,
          deadline: s.window != null ? addDays(notBefore, s.window) : null,
          // Keeps the steps in order even when several are due the same day.
          createdAt: Date.now() + i,
        }),
      )
    })
  } else if (kind === 'weekly') {
    goal.target = Math.min(7, Math.max(1, options.target ?? def.target ?? 3))
    for (let i = 0; i < goal.target; i++) {
      tasks.push(
        makeTask({
          ...own,
          title: def.taskTitle || goal.title,
          type,
          minutes: def.minutes || 30,
          category: def.category || undefined,
          repeat: 'weekly',
          // Spread the starts so the week doesn't pile up on one day.
          startDate: addDays(today, Math.floor((i * 7) / goal.target)),
        }),
      )
    }
  } else if (kind === 'challenge') {
    const length = options.days ?? def.days ?? 30
    const range = def.startRule === 'january' ? januaryRange(today) : { start: today, end: addDays(today, length - 1) }
    goal.startDate = range.start
    goal.endDate = range.end
    tasks.push(
      makeTask({
        ...own,
        title: def.checkTitle || `${goal.title}: check in`,
        type: 'need',
        minutes: 5,
        category: 'selfcare',
        repeat: 'daily',
        preferredTime: 'evening',
        startDate: range.start,
        endDate: range.end,
      }),
    )
  }
  return { goal, tasks }
}

// ---------------------------------------------------------------------------
// Progress. Only ever counts what happened.

export const isPaused = (goal) => !!goal.pausedAt

/** The goal ids whose tasks should stay out of the plan (paused ones). */
export const pausedGoalIds = (goals = []) => new Set(goals.filter(isPaused).map((g) => g.id))

/** Count a check-off (or undo one) for a goal on a day. */
export function logGoalDay(goals = [], goalId, date, delta) {
  if (!goalId) return goals
  return goals.map((g) => {
    if (g.id !== goalId) return g
    const n = Math.max(0, (g.days?.[date] || 0) + delta)
    const days = { ...(g.days || {}) }
    if (n) days[date] = n
    else delete days[date]
    return { ...g, days }
  })
}

const sumDays = (goal, from, to) =>
  Object.entries(goal.days || {}).reduce((t, [d, n]) => (d >= from && d <= to ? t + n : t), 0)

/** Check-offs in the week starting on `weekStart`. */
export const weekCount = (goal, weekStart) => sumDays(goal, weekStart, addDays(weekStart, 6))

/** Weeks since the goal began (this one included), each marked hit or not. Newest last, at most 13. */
export function weeksOf(goal, today) {
  const first = startOfWeek(goal.startDate || today)
  const thisWeek = startOfWeek(today)
  const weeks = []
  for (let w = thisWeek; w >= first && weeks.length < 13; w = addDays(w, -7)) {
    weeks.unshift({ start: w, n: weekCount(goal, w), hit: weekCount(goal, w) >= (goal.target || 1), current: w === thisWeek })
  }
  return weeks
}

/** What to show for one goal: { pct, label, sub, finished, notStarted, next }. */
export function goalProgress(goal, tasks, today) {
  if (goal.kind === 'steps') {
    const mine = tasks.filter((t) => t.goalId === goal.id)
    const done = mine.filter((t) => t.doneAt).length
    const next = mine
      .filter((t) => !t.doneAt)
      .sort((a, b) => (a.notBefore || '').localeCompare(b.notBefore || '') || a.createdAt - b.createdAt)[0]
    const finished = mine.length > 0 && done === mine.length
    return {
      pct: mine.length ? done / mine.length : 0,
      label: `${done} of ${mine.length} steps`,
      sub: finished ? 'All done! 🎉' : next ? `Next: ${next.title}` : '',
      finished,
      next: next || null,
    }
  }
  if (goal.kind === 'weekly') {
    const start = startOfWeek(today)
    const n = weekCount(goal, start)
    const weeks = weeksOf(goal, today)
    const hit = weeks.filter((w) => w.hit).length
    return {
      pct: Math.min(1, n / goal.target),
      label: `${Math.min(n, goal.target)} of ${goal.target} this week`,
      sub: n >= goal.target ? `Week done! ${hit} ${hit === 1 ? 'week' : 'weeks'} hit so far` : hit ? `${hit} ${hit === 1 ? 'week' : 'weeks'} hit so far` : 'Every week is a fresh start',
      finished: false,
      weeks,
    }
  }
  // challenge
  const total = diffDays(goal.startDate, goal.endDate) + 1
  const daysDone = Object.keys(goal.days || {}).filter((d) => d >= goal.startDate && d <= goal.endDate).length
  const notStarted = today < goal.startDate
  const finished = today > goal.endDate
  return {
    pct: total ? daysDone / total : 0,
    label: `${daysDone} of ${total} days`,
    sub: notStarted
      ? `Starts ${goal.startDate}`
      : finished
        ? `You checked in ${daysDone} ${daysDone === 1 ? 'day' : 'days'}. That’s ${daysDone} more than zero.`
        : 'Every day you check in counts',
    finished,
    notStarted,
    total,
    cells: Array.from({ length: total }, (_, i) => {
      const date = addDays(goal.startDate, i)
      return { date, done: !!goal.days?.[date], future: date > today }
    }),
  }
}

/** Active (not paused, not finished) goals, for the "keep it to a few" nudge. */
export function activeGoals(state, today) {
  const tasks = state.tasks || []
  return (state.goals || []).filter((g) => !isPaused(g) && !goalProgress(g, tasks, today).finished)
}

/** Goals that moved this week, for the Sunday recap: [{ goal, n }]. */
export function goalsThisWeek(state, today) {
  const start = startOfWeek(today)
  return (state.goals || [])
    .map((goal) => ({ goal, n: weekCount(goal, start) }))
    .filter((x) => x.n > 0)
}
