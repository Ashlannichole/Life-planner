import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useCloudSync } from './cloud.js'
import { addDays, todayKey } from './lib/dates.js'
import { initialState, makeTask, makeTemplate, uid } from './lib/model.js'
import { addPush, planSnapshot, rollPushes, sameSnapshot } from './lib/compost.js'
import { hasTask, tasksFromLibrary } from './lib/library.js'
import { findShoppingTask, groceryList, suggestMeals } from './lib/meals.js'
import { applyMilestones } from './lib/milestones.js'
import { applySeasonalFinds, unwater, water } from './lib/plant.js'
import { hasPlus } from './lib/plus.js'
import { buildGoal, goalProgress, logGoalDay } from './lib/goals.js'
import { withDeleted } from './lib/merge.js'
import { fitDaysBefore, makePrepTasks, reschedulePrepTasks } from './lib/prep.js'
import { buildSchedule } from './lib/scheduler.js'
import { markOpened } from './lib/welcome.js'
import { makeWin } from './lib/wins.js'
import { applyCalendarEvents, clearCalendarEvents } from './lib/calendar.js'
import { playChime, playCheck } from './lib/sound.js'
import { housekeep, loadState, migrate, saveState } from './lib/storage.js'

const StoreContext = createContext(null)

function plantEvents(events, plant) {
  const queue = []
  if (events.bloomed) queue.push({ kind: 'bloom', plant: events.bloomed })
  else if (events.stageUp) queue.push({ kind: 'stage', stage: events.stageUp, plant })
  if (events.reward) queue.push({ kind: 'reward', reward: events.reward })
  return queue
}

function useToday() {
  const [today, setToday] = useState(() => todayKey())
  useEffect(() => {
    // Pick up the new day if the app stays open past midnight.
    const check = () => setToday(todayKey())
    const id = setInterval(check, 60_000)
    document.addEventListener('visibilitychange', check)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', check)
    }
  }, [])
  return today
}

export function StoreProvider({ children }) {
  const today = useToday()
  const [state, setState] = useState(() => housekeep(rollPushes(loadState(), todayKey()), todayKey()))
  const stateRef = useRef(state)
  // Celebrations to show (stage ups, blooms, surprise rewards). Not persisted.
  const [celebrations, setCelebrations] = useState([])

  const commit = useCallback((next) => {
    stateRef.current = next
    setState(next)
    saveState(next)
  }, [])

  const update = useCallback((fn) => commit(fn(stateRef.current)), [commit])

  useEffect(() => {
    // A new day: count pushes for anything left on yesterday's plan, then tidy up.
    update((s) => housekeep(rollPushes(s, today), today))
  }, [today, update])

  const schedule = useMemo(() => buildSchedule(state, { today }), [state, today])
  // Read through a ref so `actions` stays stable while the schedule changes.
  const scheduleRef = useRef(schedule)
  scheduleRef.current = schedule

  // Keep a note of what's on today's plan, so tomorrow can tell what rolled over.
  useEffect(() => {
    const snap = planSnapshot(schedule, today)
    if (!sameSnapshot(stateRef.current.planSnapshot, snap)) commit({ ...stateRef.current, planSnapshot: snap })
  }, [schedule, today, commit])

  // Reached milestones and grown plants ask for a celebration.
  const celebrate = useCallback((queue) => {
    if (!queue.length) return
    setTimeout(() => {
      if (stateRef.current.settings.sound) playChime()
      setCelebrations((c) => [...c, ...queue])
    }, 700)
  }, [])


  const actions = useMemo(() => {
    const sound = (fn) => stateRef.current.settings.sound && fn()

    return {
      // ---- tasks
      addTask(fields) {
        const task = makeTask(fields)
        update((s) => ({ ...s, tasks: [...s.tasks, task] }))
        return task
      },
      updateTask(id, fields) {
        update((s) => ({ ...s, tasks: s.tasks.map((t) => (t.id === id ? { ...t, ...fields } : t)) }))
      },
      deleteTask(id) {
        update((s) => ({ ...s, tasks: s.tasks.filter((t) => t.id !== id), deleted: withDeleted(s.deleted, [id]) }))
      },

      // ---- goals
      /** Create a goal from a preset or custom definition, along with the tasks that carry it into the plan. */
      addGoal(def, options) {
        const { goal, tasks } = buildGoal(def, today, options)
        update((s) => ({ ...s, goals: [...(s.goals || []), goal], tasks: [...s.tasks, ...tasks] }))
        return goal
      },
      pauseGoal(id) {
        update((s) => ({ ...s, goals: s.goals.map((g) => (g.id === id ? { ...g, pausedAt: today } : g)) }))
      },
      resumeGoal(id) {
        update((s) => ({ ...s, goals: s.goals.map((g) => (g.id === id ? { ...g, pausedAt: null } : g)) }))
      },
      /** Let a goal go. Unfinished tasks leave with it; finished ones stay in the history. */
      deleteGoal(id) {
        update((s) => {
          const gone = s.tasks.filter((t) => t.goalId === id && (t.repeat !== 'none' || !t.doneAt)).map((t) => t.id)
          return {
            ...s,
            goals: s.goals.filter((g) => g.id !== id),
            tasks: s.tasks.filter((t) => !gone.includes(t.id)),
            deleted: withDeleted(s.deleted, [id, ...gone]),
          }
        })
      },

      /** Add picked starter-library entries, skipping any already on the list. */
      addLibraryTasks(entries) {
        const s = stateRef.current
        const fresh = entries.filter((e) => !hasTask(s.tasks, e.title))
        const tasks = tasksFromLibrary(fresh, today)
        commit({ ...s, tasks: [...s.tasks, ...tasks] })
        return tasks.length
      },

      // ---- doing things
      complete(occ) {
        const s = stateRef.current
        const completion = {
          id: uid(),
          occKey: occ.key,
          taskId: occ.taskId,
          date: today,
          at: Date.now(),
          title: occ.title,
          type: occ.type,
          minutes: occ.minutes,
          category: occ.category,
          eventId: occ.eventId || null,
          goalId: occ.goalId || null,
        }
        const { plant, events } = water(s.plant, today)
        const pins = { ...s.pins }
        delete pins[occ.key]
        const { state: next, reached } = applyMilestones(
          {
            ...s,
            plant,
            pins,
            goals: logGoalDay(s.goals, occ.goalId, today, 1),
            completions: [...s.completions, completion],
            tasks: s.tasks.map((t) => {
              if (t.id !== occ.taskId) return t
              // A repeating task's steps start fresh for next time.
              const steps = t.steps?.length && t.repeat !== 'none' ? t.steps.map((st) => ({ ...st, done: false })) : t.steps
              return t.repeat === 'none' ? { ...t, steps, doneAt: today } : { ...t, steps }
            }),
          },
          today,
        )
        // Plus: this month's seasonal plants turn up after enough finished things.
        const seasonal = hasPlus(next) ? applySeasonalFinds(next, today) : { plant: next.plant, found: [] }
        // Finishing the last step of a goal goes in the wins jar.
        const goal = occ.goalId && next.goals.find((g) => g.id === occ.goalId)
        const finishedGoal = goal && goal.kind === 'steps' && goalProgress(goal, next.tasks, today).finished
        commit({
          ...next,
          plant: seasonal.plant,
          wins: finishedGoal ? [...(next.wins || []), makeWin(`Finished: ${goal.title}`, today)] : next.wins,
        })
        sound(playCheck)
        celebrate([
          ...plantEvents(events, plant),
          ...reached.map((m) => ({ kind: 'milestone', milestone: m })),
          ...seasonal.found.map((reward) => ({ kind: 'reward', reward })),
        ])
        return completion
      },
      uncomplete(completionId) {
        const s = stateRef.current
        const c = s.completions.find((x) => x.id === completionId)
        if (!c) return
        commit({
          ...s,
          plant: unwater(s.plant),
          goals: logGoalDay(s.goals, c.goalId, c.date, -1),
          completions: s.completions.filter((x) => x.id !== completionId),
          tasks: s.tasks.map((t) => (t.id === c.taskId && t.repeat === 'none' ? { ...t, doneAt: null } : t)),
        })
      },
      // ---- wins jar
      addWin(text) {
        if (!text.trim()) return
        update((s) => ({ ...s, wins: [...(s.wins || []), makeWin(text, today)] }))
      },
      deleteWin(id) {
        update((s) => ({ ...s, wins: (s.wins || []).filter((w) => w.id !== id) }))
      },
      dismissCelebration() {
        setCelebrations((c) => c.slice(1))
      },

      // ---- moving things around
      /** Move an item to a day. Moving it later than where it was counts as a push. */
      moveToDay(occKey, dayKey, fromDay) {
        update((s) => {
          const deferrals = { ...s.deferrals }
          delete deferrals[occKey]
          const tasks = fromDay && dayKey > fromDay ? addPush(s.tasks, occKey) : s.tasks
          return { ...s, tasks, pins: { ...s.pins, [occKey]: dayKey }, deferrals }
        })
      },
      notToday(occKey) {
        update((s) => {
          const pins = { ...s.pins }
          delete pins[occKey]
          return {
            ...s,
            tasks: addPush(s.tasks, occKey),
            pins,
            deferrals: { ...s.deferrals, [occKey]: addDays(today, 1) },
          }
        })
      },

      // ---- compost pile
      compostSchedule(taskId, day) {
        update((s) => ({
          ...s,
          tasks: s.tasks.map((t) => (t.id === taskId ? { ...t, compost: false, pushes: 0 } : t)),
          pins: { ...s.pins, [taskId]: day },
        }))
      },
      /** Plus: "Make it smaller". Save a task's tiny steps (an empty list removes them). */
      setSteps(taskId, steps) {
        update((s) => ({ ...s, tasks: s.tasks.map((t) => (t.id === taskId ? { ...t, steps: steps.length ? steps : undefined } : t)) }))
      },
      toggleStep(taskId, stepId) {
        update((s) => ({
          ...s,
          tasks: s.tasks.map((t) =>
            t.id === taskId ? { ...t, steps: (t.steps || []).map((st) => (st.id === stepId ? { ...st, done: !st.done } : st)) } : t,
          ),
        }))
      },
      compostRetry(taskId) {
        update((s) => ({ ...s, tasks: s.tasks.map((t) => (t.id === taskId ? { ...t, compost: false, pushes: 0 } : t)) }))
      },
      compostBreakUp(taskId, steps) {
        update((s) => {
          const original = s.tasks.find((t) => t.id === taskId)
          if (!original) return s
          const created = steps.map((title, i) =>
            makeTask({
              title,
              type: original.type,
              category: original.category,
              minutes: 15,
              createdAt: Date.now() + i,
            }),
          )
          return { ...s, tasks: [...s.tasks.filter((t) => t.id !== taskId), ...created], deleted: withDeleted(s.deleted, [taskId]) }
        })
      },
      /** Let a task go. Composting still feeds the plant a little. */
      compostDelete(taskId) {
        const s = stateRef.current
        const { plant, events } = water(s.plant, today)
        commit({ ...s, plant, tasks: s.tasks.filter((t) => t.id !== taskId), deleted: withDeleted(s.deleted, [taskId]) })
        celebrate(plantEvents(events, plant))
      },
      setDayOrder(dayKey, keys) {
        update((s) => ({ ...s, dayOrder: { ...s.dayOrder, [dayKey]: keys } }))
      },
      laterToday(occKey) {
        const day = scheduleRef.current.days[0]
        const keys = day.items.map((i) => i.key).filter((k) => k !== occKey)
        update((s) => ({
          ...s,
          pins: { ...s.pins, [occKey]: today },
          dayOrder: { ...s.dayOrder, [today]: [...keys, occKey] },
        }))
      },
      replan() {
        update((s) => ({ ...s, pins: {}, deferrals: {}, dayOrder: {} }))
      },

      // ---- templates
      saveTemplate(template) {
        update((s) => {
          const exists = s.templates.some((t) => t.id === template.id)
          return {
            ...s,
            templates: exists ? s.templates.map((t) => (t.id === template.id ? template : t)) : [...s.templates, template],
          }
        })
      },
      newTemplate(name, blocks) {
        const t = makeTemplate(name, blocks)
        update((s) => ({ ...s, templates: [...s.templates, t] }))
        return t
      },
      deleteTemplate(id) {
        update((s) => {
          const templates = s.templates.filter((t) => t.id !== id)
          if (!templates.length) return s
          return {
            ...s,
            templates,
            activeTemplateId: s.activeTemplateId === id ? templates[0].id : s.activeTemplateId,
          }
        })
      },
      setActiveTemplate(id) {
        update((s) => ({ ...s, activeTemplateId: id }))
      },

      // ---- holidays (Plus): answer the "what are your plans?" card
      answerHoliday(holiday, answer) {
        const today = todayKey()
        const items = (answer.prep || []).map((i) => ({ ...i, daysBefore: fitDaysBefore(today, holiday.date, i.daysBefore) }))
        update((s) => {
          let events = s.events
          // Hosting or going somewhere takes the day: it goes on the calendar as an all-day event.
          const event = answer.event
            ? { id: uid(), title: answer.event, date: holiday.date, endDate: null, allDay: true, start: '09:00', end: '17:00', prepTemplateId: null, packing: [], holidayKey: holiday.key }
            : { id: null, date: holiday.date }
          if (answer.event) events = [...events, event]
          return {
            ...s,
            events,
            tasks: [...s.tasks, ...makePrepTasks(event, items)],
            holidayPlans: { ...s.holidayPlans, [holiday.key]: { answer: answer.id, at: today } },
          }
        })
        return items.length
      },
      saveSpecialDay(b) {
        update((s) => {
          const list = s.specialDays || []
          const exists = list.some((x) => x.id === b.id)
          return { ...s, specialDays: exists ? list.map((x) => (x.id === b.id ? b : x)) : [...list, { ...b, id: b.id || uid() }] }
        })
      },
      /** Your own birthday ({ month, day, year }), or null to remove it. */
      setMyBirthday(date) {
        update((s) => {
          const others = (s.specialDays || []).filter((d) => !d.self)
          const me = date && { id: 'self-birthday', kind: 'birthday', self: true, name: '', month: date.month, day: date.day, year: date.year || null }
          return { ...s, specialDays: me ? [...others, me] : others, settings: { ...s.settings, birthdayAsked: true } }
        })
      },
      deleteSpecialDay(id) {
        update((s) => ({ ...s, specialDays: (s.specialDays || []).filter((b) => b.id !== id) }))
      },
      snoozeHoliday(key, until) {
        update((s) => ({ ...s, holidayPlans: { ...s.holidayPlans, [key]: { snoozeUntil: until } } }))
      },

      // ---- events
      addEvent(event, prepItems = [], packing = []) {
        const ev = { ...event, id: uid(), packing: packing.map((text) => ({ id: uid(), text, packed: false })) }
        const prepTasks = makePrepTasks(ev, prepItems)
        update((s) => ({ ...s, events: [...s.events, ev], tasks: [...s.tasks, ...prepTasks] }))
        return ev
      },
      updateEvent(id, fields) {
        update((s) => {
          const events = s.events.map((e) => (e.id === id ? { ...e, ...fields } : e))
          const ev = events.find((e) => e.id === id)
          return { ...s, events, tasks: reschedulePrepTasks(s.tasks, ev) }
        })
      },
      deleteEvent(id) {
        update((s) => ({
          ...s,
          events: s.events.filter((e) => e.id !== id),
          // Unfinished prep goes with the event; finished prep stays in the history.
          tasks: s.tasks.filter((t) => t.eventId !== id || t.doneAt),
          deleted: withDeleted(s.deleted, [id, ...s.tasks.filter((t) => t.eventId === id && !t.doneAt).map((t) => t.id)]),
        }))
      },
      addPrepTasks(event, items) {
        const prepTasks = makePrepTasks(event, items)
        update((s) => ({ ...s, tasks: [...s.tasks, ...prepTasks] }))
      },

      // ---- prep templates and packing lists
      savePrepTemplate(tpl) {
        update((s) => {
          const exists = s.prepTemplates.some((t) => t.id === tpl.id)
          return {
            ...s,
            prepTemplates: exists ? s.prepTemplates.map((t) => (t.id === tpl.id ? tpl : t)) : [...s.prepTemplates, tpl],
          }
        })
      },
      deletePrepTemplate(id) {
        update((s) => ({ ...s, prepTemplates: s.prepTemplates.filter((t) => t.id !== id) }))
      },
      savePackingList(name, items) {
        update((s) => ({ ...s, packingLists: [...s.packingLists, { id: uid(), name, items }] }))
      },
      deletePackingList(id) {
        update((s) => ({ ...s, packingLists: s.packingLists.filter((p) => p.id !== id) }))
      },

      // ---- energy
      setEnergy(day, level) {
        update((s) => {
          const energy = { ...s.energy }
          if (level) energy[day] = level
          else delete energy[day]
          return { ...s, energy }
        })
      },

      // ---- meals
      saveRecipe(recipe) {
        update((s) => {
          const exists = s.recipes.some((r) => r.id === recipe.id)
          return {
            ...s,
            recipes: exists ? s.recipes.map((r) => (r.id === recipe.id ? recipe : r)) : [...s.recipes, recipe],
          }
        })
      },
      deleteRecipe(id) {
        update((s) => ({
          ...s,
          recipes: s.recipes.filter((r) => r.id !== id),
          mealPlan: Object.fromEntries(
            Object.entries(s.mealPlan).map(([day, slots]) => [
              day,
              Object.fromEntries(Object.entries(slots).filter(([, rid]) => rid !== id)),
            ]),
          ),
        }))
      },
      setMeal(day, slot, recipeId) {
        update((s) => ({ ...s, mealPlan: { ...s.mealPlan, [day]: { ...(s.mealPlan[day] || {}), [slot]: recipeId } } }))
      },
      suggestMeals() {
        update((s) => ({ ...s, mealPlan: suggestMeals(s, today) }))
      },
      setGroceryStatus(key, status) {
        update((s) => {
          const checks = { ...s.groceries.checks }
          if (status) checks[key] = { status, date: today }
          else delete checks[key]
          return { ...s, groceries: { ...s.groceries, checks } }
        })
      },
      addGroceryExtra(name) {
        update((s) => ({ ...s, groceries: { ...s.groceries, extras: [...s.groceries.extras, { id: uid(), name }] } }))
      },
      removeGroceryExtra(id) {
        update((s) => {
          const checks = { ...s.groceries.checks }
          delete checks[`extra:${id}`]
          return { ...s, groceries: { checks, extras: s.groceries.extras.filter((e) => e.id !== id) } }
        })
      },
      clearGroceries() {
        // Bought extras are done; everything else starts unchecked again.
        update((s) => ({
          ...s,
          groceries: {
            checks: {},
            extras: s.groceries.extras.filter((e) => s.groceries.checks[`extra:${e.id}`]?.status !== 'got'),
          },
        }))
      },
      /** Add (or move) one "Grocery shopping" task, due before the first meal that needs something. */
      planShoppingTrip() {
        const s = stateRef.current
        const needed = groceryList(s, today).filter((i) => !i.status)
        if (!needed.length) return null
        const firstDay = needed.map((i) => i.firstDay).filter(Boolean).sort()[0]
        const deadline = firstDay && firstDay > today ? addDays(firstDay, -1) : today
        const existing = findShoppingTask(s.tasks)
        if (existing && existing.repeat !== 'none') {
          // A weekly shopping chore already exists: make sure its next trip lands in time.
          const next = scheduleRef.current.days.flatMap((d) => d.items).find((i) => i.taskId === existing.id)
          if (next && next.day > deadline) commit({ ...s, pins: { ...s.pins, [next.key]: deadline } })
          return existing.id
        }
        if (existing) {
          commit({ ...s, tasks: s.tasks.map((t) => (t === existing ? { ...t, deadline } : t)) })
          return existing.id
        }
        const task = makeTask({
          title: 'Grocery shopping',
          type: 'need',
          minutes: 60,
          category: 'errands',
          deadline,
          groceryTrip: true,
        })
        commit({ ...s, tasks: [...s.tasks, task] })
        return task.id
      },

      // ---- plant
      choosePlant(typeId, potId) {
        update((s) => ({
          ...s,
          plant: {
            ...s.plant,
            current: { ...s.plant.current, typeId, potId: potId || s.plant.current.potId, needsPick: false },
          },
        }))
      },
      choosePot(potId) {
        update((s) => ({ ...s, plant: { ...s.plant, current: { ...s.plant.current, potId } } }))
      },

      // ---- settings & data
      /** Called once the plan is loaded (and synced, when signed in). */
      markOpened() {
        const next = markOpened(stateRef.current, today)
        if (next) commit(next)
      },
      /** Plus: today's numbers from Apple Health (sleep, HRV, calories…). Keeps the last 30 days. */
      setHealth(data) {
        if (!data?.day) return
        update((s) => {
          const keep = Object.entries({ ...s.health, [data.day]: data })
            .sort(([a], [b]) => b.localeCompare(a))
            .slice(0, 30)
          return { ...s, health: Object.fromEntries(keep) }
        })
      },
      /** A fresh read of the phone's calendars (only saved when something changed). */
      setCalendarEvents(events) {
        const s = stateRef.current
        const next = applyCalendarEvents(s, events)
        if (next !== s) commit(next)
      },
      clearCalendarEvents() {
        const s = stateRef.current
        const next = clearCalendarEvents(s)
        if (next !== s) commit(next)
      },
      /** Sprout Plus as the App Store sees it (bought in the iPhone app; follows the account). */
      setPlusStatus(status) {
        const s = stateRef.current
        const next = { active: !!status.active, expires: status.expires || null, willRenew: !!status.willRenew, productId: status.productId || null, sandbox: !!status.sandbox, source: 'apple' }
        const { checkedAt, ...before } = s.plus || {}
        if (JSON.stringify(before) === JSON.stringify(next) && Date.now() - (checkedAt || 0) < 6 * 3600 * 1000) return
        commit({ ...s, plus: { ...next, checkedAt: Date.now() } })
      },
      dismissWelcomeBack() {
        update((s) => ({ ...s, settings: { ...s.settings, welcomeBack: null } }))
      },
      updateSettings(fields) {
        update((s) => ({ ...s, settings: { ...s.settings, ...fields } }))
      },
      finishOnboarding(fields = {}) {
        update((s) => ({ ...s, ...fields, onboarded: true }))
      },
      restartOnboarding() {
        update((s) => ({ ...s, onboarded: false }))
      },
      importData(data) {
        commit(housekeep(migrate(data), today))
      },
      resetAll() {
        commit(initialState())
      },
    }
  }, [commit, update, today, celebrate])

  // Finished workouts from the Rung app celebrate like any other check-off.
  const celebrateWorkouts = useCallback(
    (watered, reached) =>
      celebrate([
        ...watered.flatMap((w) => plantEvents(w.events, w.plant)),
        ...reached.map((m) => ({ kind: 'milestone', milestone: m })),
      ]),
    [celebrate],
  )
  const cloud = useCloudSync({ state, stateRef, commit, today, celebrate: celebrateWorkouts })

  const value = useMemo(
    () => ({ state, schedule, today, actions, celebrations, cloud }),
    [state, schedule, today, actions, celebrations, cloud],
  )
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>
}

export function useStore() {
  return useContext(StoreContext)
}
