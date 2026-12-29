// Rule-based scheduler.
//
// The schedule is never stored. It is recomputed from tasks, the active
// schedule template, events and a few user overrides (pins, deferrals, manual
// order) every time something changes. Because only today and later days are
// planned, unfinished tasks from earlier days simply flow into the next day
// with room — rollover without any penalty or "overdue" state.

import { addDays, addMonths, diffDays, formatDay, formatMinutes, isWeekend, rangeKeys, timeToMinutes, weekday } from './dates.js'
import { pausedGoalIds } from './goals.js'
import { taskHistory } from './history.js'
import { cookingMinutesByDay } from './meals.js'
import { workoutMinutesByDay } from './workouts.js'
import { allEvents } from './calendar.js'
import { PARTS, categoryById } from './model.js'

export const HORIZON_DAYS = 14

// A low-energy day keeps this share of its usual plan.
export const LOW_ENERGY_FACTOR = 0.6
// A day in bed (Plus) keeps even less, and only things that can be done lying down.
export const BED_DAY_FACTOR = 0.5

// Things you can do from bed: calls, texts, emails, paying and booking things online,
// reading, small crafts, planning. Anything else waits for an up-and-about day.
const BED_FRIENDLY =
  /\b(call|phone|text|email|e-mail|message|reply|dm|pay|bills?|order|book|schedule|appointment|renew|cancel|subscriptions?|budget|insurance|forms?|tax(es)?|research|look up|google|online|plan|planning|lists?|read|reading|journal|write|sketch|draw|crochet|knit|meditate|meditation|podcast|audiobook|movie|skincare|face mask|nails|nap|wish ?list|cards?)\b/i

/** Can this task be done from bed? The person's own choice wins over the guess from its title. */
export function isBedFriendly(task) {
  if (!task) return false
  if (typeof task.bedFriendly === 'boolean') return task.bedFriendly
  return BED_FRIENDLY.test(task.title || '')
}

// ---------------------------------------------------------------------------
// Recurrence

export function nextDue(task, fromKey) {
  switch (task.repeat) {
    case 'daily':
      return addDays(fromKey, 1)
    case 'weekly':
      return addDays(fromKey, 7)
    case 'everyX':
      return addDays(fromKey, Math.max(1, Number(task.everyDays) || 1))
    case 'monthly':
      return addMonths(fromKey, 1)
    default:
      return null
  }
}

// ---------------------------------------------------------------------------
// Availability

export function eventsOnDay(events, key) {
  return events.filter((e) => e.date <= key && key <= (e.endDate || e.date))
}

function eventBusy(ev, key) {
  // All-day entries in someone's calendar are mostly holidays, birthdays and reminders
  // ("Mom visiting"): show them, but don't clear the whole day.
  if (ev.allDay && ev.fromCalendar) return []
  if (ev.allDay) return [[0, 1440]]
  const end = ev.endDate || ev.date
  const s = key === ev.date ? timeToMinutes(ev.start || '00:00') : 0
  let e = key === end ? timeToMinutes(ev.end || '23:59') : 1440
  if (e <= s) e = key === ev.date && key === end ? s : 1440
  return e > s ? [[s, e]] : []
}

function mergeIntervals(list) {
  const sorted = [...list].sort((a, b) => a[0] - b[0])
  const out = []
  for (const [s, e] of sorted) {
    const last = out[out.length - 1]
    if (last && s <= last[1]) last[1] = Math.max(last[1], e)
    else out.push([s, e])
  }
  return out
}

function subtractIntervals(free, busy) {
  let result = free
  for (const [bs, be] of busy) {
    const next = []
    for (const [fs, fe] of result) {
      if (be <= fs || bs >= fe) next.push([fs, fe])
      else {
        if (bs > fs) next.push([fs, bs])
        if (be < fe) next.push([be, fe])
      }
    }
    result = next
  }
  return result
}

const sumIntervals = (list) => list.reduce((t, [s, e]) => t + (e - s), 0)

function overlap([s, e], from, to) {
  return Math.max(0, Math.min(e, to) - Math.max(s, from))
}

export function dayAvailability(template, events, key, buffer = 0.2) {
  const wd = weekday(key)
  const blocks = (template?.blocks || [])
    .filter((b) => b.days.includes(wd))
    .map((b) => [timeToMinutes(b.start), timeToMinutes(b.end)])
    .filter(([s, e]) => e > s)
  const dayEvents = eventsOnDay(events, key)
  const busy = mergeIntervals(dayEvents.flatMap((e) => eventBusy(e, key)))
  const free = subtractIntervals(mergeIntervals(blocks), busy)
  const freeMinutes = sumIntervals(free)
  const eventMinutes = sumIntervals(busy)
  const allDayBusy = eventMinutes >= 1440

  // Busy days get a lighter plan: every hour of events trims the plan further.
  const busyFactor = allDayBusy ? 0 : Math.min(1, Math.max(0.5, 1 - eventMinutes / 600))
  const factor = (1 - buffer) * busyFactor
  const parts = {}
  for (const p of PARTS) {
    parts[p.id] = Math.floor(free.reduce((t, iv) => t + overlap(iv, p.from, p.to), 0) * factor)
  }
  return {
    free,
    freeMinutes,
    eventMinutes,
    allDayBusy,
    capacity: Math.floor(freeMinutes * factor),
    parts,
    events: dayEvents,
  }
}

// ---------------------------------------------------------------------------
// Occurrences: the concrete "things to do" generated from tasks

export function buildOccurrences(state, today, lastDay) {
  const byTask = {}
  for (const c of state.completions) {
    ;(byTask[c.taskId] ||= []).push(c)
  }
  const occs = []
  const paused = pausedGoalIds(state.goals)
  for (const task of state.tasks) {
    // Composted tasks wait in the pile until the user decides what to do with them.
    if (task.compost) continue
    // A paused goal's tasks wait quietly until the goal is resumed.
    if (task.goalId && paused.has(task.goalId)) continue
    const base = {
      taskId: task.id,
      title: task.title,
      type: task.type,
      minutes: task.minutes,
      category: task.category,
      preferredTime: task.preferredTime,
      eventId: task.eventId,
      goalId: task.goalId || null,
      createdAt: task.createdAt,
      repeat: task.repeat,
    }
    if (!task.repeat || task.repeat === 'none') {
      if (task.doneAt) continue
      if (task.onDate) {
        // Set for a specific day by the user; if that day passed, it waits on today's list.
        const day = task.onDate < today ? today : task.onDate
        occs.push({ ...base, key: task.id, earliest: day, onDate: task.onDate, kind: 'onDay' })
        continue
      }
      let earliest = today
      if (task.notBefore && task.notBefore > earliest) earliest = task.notBefore
      occs.push({
        ...base,
        key: task.id,
        earliest,
        deadline: task.deadline || null,
        kind: task.deadline ? 'deadline' : 'flex',
      })
      continue
    }
    // A routine done more than once a day (skin care morning and night): one occurrence
    // per time of day, each checked off on its own. Keyed by date so a morning check-off
    // never moves the evening one.
    if (task.repeat === 'daily' && task.timesOfDay?.length > 1) {
      const done = new Set((byTask[task.id] || []).map((c) => c.occKey))
      let day = task.startDate && task.startDate > today ? task.startDate : today
      for (; day <= lastDay; day = addDays(day, 1)) {
        for (const part of task.timesOfDay) {
          const key = `${task.id}:${day}@${part}`
          if (done.has(key)) continue
          occs.push({ ...base, key, earliest: day, latest: day, due: day, kind: 'recurring', preferredTime: part, fixedPart: part, slot: `${task.id}@${part}` })
        }
      }
      continue
    }
    // Older check-offs live in the compacted history, so count those too.
    const { count, last: lastDone } = taskHistory(state, task.id, byTask[task.id] || [])
    let due = lastDone ? nextDue(task, lastDone) : task.startDate || today
    // Missed repeats are not stacked up: only the current one is kept.
    if (due < today) due = today
    for (let i = 0; due <= lastDay && due <= (task.endDate || '9999-12-31') && i < 60; i++) {
      const next = nextDue(task, due)
      occs.push({
        ...base,
        key: `${task.id}:${count + i}`,
        earliest: due,
        latest: addDays(next, -1),
        due,
        kind: 'recurring',
      })
      due = next
    }
  }
  for (const o of occs) {
    const deferred = state.deferrals?.[o.key]
    if (deferred && deferred > o.earliest) o.earliest = deferred
  }
  return occs
}

// ---------------------------------------------------------------------------
// Placement

const PART_ORDER = { morning: 0, afternoon: 1, evening: 2 }

function roomIn(day, part) {
  return day.parts[part] - day.partUsed[part]
}

function choosePart(day, occ) {
  const pref = occ.preferredTime
  if (pref && pref !== 'weekend' && roomIn(day, pref) >= occ.minutes) return pref
  let best = null
  for (const p of PARTS) {
    if (day.parts[p.id] <= 0) continue
    if (!best || roomIn(day, p.id) > roomIn(day, best)) best = p.id
  }
  return best || (pref && pref !== 'weekend' ? pref : 'evening')
}

function fits(day, occ) {
  if (day.taskIds.has(slotOf(occ))) return false
  if (day.bed && !occ.bedFriendly) return false
  if (day.capacity <= 0) return false
  if (occ.minutes <= day.capacity - day.used) return true
  // A long task can still go on an otherwise empty day with most of the room it needs.
  return day.used === 0 && day.capacity >= occ.minutes * 0.6
}

function score(day, occ) {
  let s = day.index * 1.5
  s += ((day.used + occ.minutes) / Math.max(day.capacity, 1)) * 4
  if (occ.category) s += (day.cats[occ.category] || 0) * 4
  const pref = occ.preferredTime
  if (pref === 'weekend') s += day.weekend ? -6 : 4
  else if (pref) s += roomIn(day, pref) >= occ.minutes ? -3 : 2
  if (occ.due) s += Math.max(0, diffDays(occ.due, day.key)) * 2
  return s
}

function bestDay(days, occ) {
  // "Weekend" is a strong preference: only fall back to weekdays when no weekend day fits.
  if (occ.preferredTime === 'weekend') {
    const weekend = pickBest(days.filter((d) => d.weekend), occ)
    if (weekend) return weekend
  }
  return pickBest(days, occ)
}

function pickBest(days, occ) {
  let best = null
  let bestScore = Infinity
  for (const day of days) {
    if (!fits(day, occ)) continue
    const s = score(day, occ)
    if (s < bestScore) {
      best = day
      bestScore = s
    }
  }
  return best
}

// What counts as "already on this day": the task, or for a several-times-a-day routine,
// that task at that time of day.
const slotOf = (occ) => occ.slot || occ.taskId

function place(day, occ, reason, why) {
  const part = occ.fixedPart || choosePart(day, occ)
  day.items.push({ ...occ, day: day.key, part, reason, why })
  day.used += occ.minutes
  if (day.partUsed[part] !== undefined) day.partUsed[part] += occ.minutes
  if (occ.category) day.cats[occ.category] = (day.cats[occ.category] || 0) + 1
  day.taskIds.add(slotOf(occ))
  if (occ.type === 'want') day.hasWant = true
}

// ---------------------------------------------------------------------------
// "Why this day": one plain line per item, so the plan never feels like a black box.

const REPEAT_WORDS = { daily: 'daily', weekly: 'weekly', monthly: 'monthly' }

function repeatWord(occ, task) {
  if (occ.repeat === 'everyX') return `every-${task?.everyDays || 'few'}-days`
  return REPEAT_WORDS[occ.repeat] || 'regular'
}

/** Explain a flexible placement. Call before placing, while `fits` still reflects the choice. */
function explainFlex(candidates, chosen, occ, today) {
  const pref = occ.preferredTime
  if (pref === 'weekend' && chosen.weekend) return 'You like doing this on weekends'
  if (pref && pref !== 'weekend' && roomIn(chosen, pref) >= occ.minutes) return `Fits your ${pref} free time`
  const earlier = candidates.filter((d) => d.key < chosen.key && fits(d, occ))
  const length = formatMinutes(occ.minutes)
  if (!earlier.length) return chosen.index === 0 ? `You have room for ${length} today` : `First day with room for ${length}`
  const cat = categoryById(occ.category)
  if (cat && earlier.some((d) => d.cats[occ.category])) return `Keeps ${cat.label.toLowerCase()} spread out across the week`
  return `A lighter day than ${formatDay(earlier[earlier.length - 1].key, today)}`
}

// Suggested order inside a day: grouped by part of day, starting with a quick
// warm-up task, then alternating need-to and want-to so fun stays in the mix.
function suggestedOrder(items) {
  const out = []
  for (const part of ['morning', 'afternoon', 'evening']) {
    const group = items.filter((i) => (i.part || 'evening') === part)
    const needs = group
      .filter((i) => i.type !== 'want')
      .sort((a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999') || a.minutes - b.minutes)
    const wants = group.filter((i) => i.type === 'want').sort((a, b) => a.minutes - b.minutes)
    const quick = needs.findIndex((n) => n.minutes <= 15)
    if (quick > 0) needs.unshift(needs.splice(quick, 1)[0])
    while (needs.length || wants.length) {
      if (needs.length) out.push(needs.shift())
      if (wants.length) out.push(wants.shift())
    }
  }
  return out
}

function applyManualOrder(items, order) {
  if (!order?.length) return items
  const idx = new Map(order.map((k, i) => [k, i]))
  return items
    .map((item, i) => ({ item, rank: idx.has(item.key) ? idx.get(item.key) : order.length + i }))
    .sort((a, b) => a.rank - b.rank)
    .map((x) => x.item)
}

export function buildSchedule(state, { today, horizon = HORIZON_DAYS }) {
  const lastDay = addDays(today, horizon - 1)
  const template = state.templates.find((t) => t.id === state.activeTemplateId) || state.templates[0]
  const buffer = state.settings?.buffer ?? 0.2

  const days = rangeKeys(today, lastDay).map((key, index) => ({
    key,
    index,
    ...dayAvailability(template, allEvents(state), key, buffer),
    used: 0,
    partUsed: { morning: 0, afternoon: 0, evening: 0 },
    items: [],
    cats: {},
    taskIds: new Set(),
    hasWant: false,
    weekend: isWeekend(key),
  }))
  const byKey = new Map(days.map((d) => [d.key, d]))

  // Low-energy days get a lighter plan. Set by the user today; later this can
  // come from a wearable's readiness score.
  for (const day of days) {
    const level = state.energy?.[day.key]
    if (level !== 'low' && level !== 'bed') continue
    const factor = level === 'bed' ? BED_DAY_FACTOR : LOW_ENERGY_FACTOR
    day.bed = level === 'bed'
    day.capacity = Math.floor(day.capacity * factor)
    for (const p of Object.keys(day.parts)) day.parts[p] = Math.floor(day.parts[p] * factor)
  }

  // Planned meals take cooking time, so those days get less other work.
  const cooking = cookingMinutesByDay(state)
  for (const day of days) {
    const minutes = cooking[day.key] || 0
    if (!minutes) continue
    day.used += minutes
    day.cats.cooking = (day.cats.cooking || 0) + 1
  }

  // Workouts from the Rung app take their time too (finished ones are already check-offs).
  const training = workoutMinutesByDay(state)
  for (const day of days) {
    const minutes = training[day.key] || 0
    if (!minutes) continue
    day.used += minutes
    day.cats.selfcare = (day.cats.selfcare || 0) + 1
  }

  // Work already done today uses up today's time.
  const doneToday = state.completions.filter((c) => c.date === today)
  const first = days[0]
  for (const c of doneToday) {
    first.used += c.minutes
    // "abc:2026-10-06@morning" → the morning slot of a several-times-a-day routine.
    const at = c.occKey?.includes('@') ? c.occKey.slice(c.occKey.lastIndexOf('@') + 1) : null
    first.taskIds.add(at ? `${c.taskId}@${at}` : c.taskId)
    if (c.category) first.cats[c.category] = (first.cats[c.category] || 0) + 1
    if (c.type === 'want') first.hasWant = true
  }

  let pool = buildOccurrences(state, today, lastDay)
  const taskById = new Map(state.tasks.map((t) => [t.id, t]))
  for (const occ of pool) occ.bedFriendly = isBedFriendly(taskById.get(occ.taskId))
  const unscheduled = []
  const take = (pred) => {
    const picked = pool.filter(pred)
    pool = pool.filter((o) => !pred(o))
    return picked
  }

  const eventById = new Map(allEvents(state).map((e) => [e.id, e]))
  const deferredNote = (occ, text) =>
    state.deferrals?.[occ.key] && occ.kind !== 'deadline' ? 'You said not today, so it waited for a day with room' : text

  // 1. The user's own moves always win.
  for (const occ of take((o) => state.pins?.[o.key] && state.pins[o.key] >= today)) {
    const day = byKey.get(state.pins[occ.key])
    if (day) place(day, occ, 'pinned', day.key === today ? 'You pulled this into today' : 'You moved it to this day')
    else unscheduled.push(occ)
  }

  // 1b. Tasks the user set for a specific day go on that day, however full it is.
  for (const occ of take((o) => o.kind === 'onDay')) {
    const day = byKey.get(occ.earliest)
    if (!day) {
      unscheduled.push(occ)
      continue
    }
    const why =
      occ.onDate < today
        ? `You set this for ${formatDay(occ.onDate, today)}, so it’s still here`
        : `You set this for ${day.key === today ? 'today' : formatDay(day.key, today)}`
    place(day, occ, 'onDay', why)
  }

  // 2. Tasks with deadlines, earliest deadline first.
  const deadlines = take((o) => o.kind === 'deadline').sort((a, b) => a.deadline.localeCompare(b.deadline))
  for (const occ of deadlines) {
    const end = occ.deadline < today ? today : occ.deadline
    const window = days.filter((d) => d.key >= occ.earliest && d.key <= (end < occ.earliest ? occ.earliest : end))
    if (!window.length) {
      unscheduled.push(occ)
      continue
    }
    let day = bestDay(window, occ)
    if (!day) {
      // Nothing fits before the deadline: squeeze it into the roomiest day rather than drop it.
      const open = window.filter((d) => !d.taskIds.has(slotOf(occ)) && !d.allDayBusy && (!d.bed || occ.bedFriendly))
      day = (open.length ? open : window).reduce((a, b) => (b.capacity - b.used > a.capacity - a.used ? b : a))
    }
    const event = eventById.get(occ.eventId)
    const by = formatDay(occ.deadline, today)
    const why =
      occ.deadline < today
        ? 'Its target date slipped by, so it’s up soon. No stress.'
        : event
          ? `Prep for ${event.title}, best done by ${by}`
          : `Needs doing by ${by}`
    place(day, occ, 'deadline', why)
  }

  // 3. Recurring tasks, each within its own repeat window.
  const recurring = take((o) => o.kind === 'recurring').sort(
    (a, b) => a.earliest.localeCompare(b.earliest) || a.latest.localeCompare(b.latest),
  )
  for (const occ of recurring) {
    const window = days.filter((d) => d.key >= occ.earliest && d.key <= occ.latest)
    let day = bestDay(window, occ)
    // A daily routine still happens on a day with no free time or a full plan (skin care on a
    // Sunday, say) instead of disappearing. Only a fully booked day (an all-day event or a
    // trip) skips it. Longer repeats keep waiting for a day with room.
    if (!day && occ.repeat === 'daily') day = window.find((d) => !d.allDayBusy && !(d.bed && !occ.bedFriendly) && !d.taskIds.has(slotOf(occ))) || null
    if (day) {
      const word = repeatWord(occ, taskById.get(occ.taskId))
      const why = occ.fixedPart
        ? `Your ${occ.fixedPart === 'evening' ? 'night' : occ.fixedPart} routine`
        : occ.repeat === 'daily'
          ? 'Repeats every day'
          : day.key === occ.due
            ? `Due for its ${word} repeat`
            : `Due for its ${word} repeat; this day had more room`
      place(day, occ, 'recurring', deferredNote(occ, why))
    }
    // A repeat with nowhere to go (a trip, say) is simply skipped; the next one will come around.
  }

  // 4. Guarantee a want-to task on each day that has room for one.
  const flex = take(() => true).sort((a, b) => a.createdAt - b.createdAt)
  let wants = flex.filter((o) => o.type === 'want')
  let needs = flex.filter((o) => o.type !== 'want')
  for (const day of days) {
    if (day.hasWant || day.capacity - day.used <= 0) continue
    const candidates = wants.filter(
      (o) => o.earliest <= day.key && (o.preferredTime !== 'weekend' || day.weekend) && fits(day, o),
    )
    if (!candidates.length) continue
    const pick = candidates.reduce((a, b) => (score(day, b) < score(day, a) ? b : a))
    wants = wants.filter((o) => o !== pick)
    place(day, pick, 'fun', deferredNote(pick, 'Your fun pick for the day. Fun gets real time too.'))
  }

  // 5. Everything else, alternating need-to and want-to so fun isn't crowded out.
  while (needs.length || wants.length) {
    for (const list of [needs, wants]) {
      const occ = list.shift()
      if (!occ) continue
      const candidates = days.filter((d) => d.key >= occ.earliest)
      const day = bestDay(candidates, occ)
      if (day) place(day, occ, 'flex', deferredNote(occ, explainFlex(candidates, day, occ, today)))
      else unscheduled.push(occ)
    }
  }

  const nextDayForTask = {}
  const result = days.map((d) => {
    const items = applyManualOrder(suggestedOrder(d.items), state.dayOrder?.[d.key])
    for (const item of items) {
      if (!nextDayForTask[item.taskId]) nextDayForTask[item.taskId] = d.key
    }
    return {
      key: d.key,
      items,
      events: d.events,
      capacity: d.capacity,
      freeMinutes: d.freeMinutes,
      used: d.used,
      cookingMinutes: cooking[d.key] || 0,
      workout: state.workouts?.[d.key] || null,
      lowEnergy: state.energy?.[d.key] === 'low',
      bedDay: !!d.bed,
      planned: items.reduce((t, i) => t + i.minutes, 0),
      allDayBusy: d.allDayBusy,
      eventMinutes: d.eventMinutes,
    }
  })

  return { days: result, unscheduled, nextDayForTask, today, lastDay }
}

export { PART_ORDER }
