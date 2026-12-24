import { useState } from 'react'

// Picks when a person is monitored: dates on a calendar, a start and end time, and an optional break.
// During the break the monitoring is paused; it comes back by itself when the break ends.
// The picker only edits `plan`; the parent sends planBody(plan) to the server.

const pad = n => String(n).padStart(2, '0')
const iso = (y, m, d) => { const t = new Date(y, m, d); return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}` }   // m is 0-11; d may run past the month
const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d) }
const todayIso = () => { const t = new Date(); return iso(t.getFullYear(), t.getMonth(), t.getDate()) }
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const WEEKS = [1, 2, 4, 8, 12]

export const emptyPlan = () => ({ days: [], start: '08:00', end: '17:00', breakOn: false, bstart: '12:00', bend: '13:00', weeks: 1 })

// The picked dates, plus the same weekdays again for each extra week.
export function allDays(plan) {
  const out = new Set()
  plan.days.forEach(d => { const t = parse(d); for (let k = 0; k < plan.weeks; k++) out.add(iso(t.getFullYear(), t.getMonth(), t.getDate() + 7 * k)) })
  return [...out].sort()
}
export const planBody = plan => ({ days: allDays(plan), start: plan.start, end: plan.end, break_start: plan.breakOn ? plan.bstart : null, break_end: plan.breakOn ? plan.bend : null })
export function planError(plan) {
  if (!plan.days.length) return ''
  if (!plan.start || !plan.end || plan.end <= plan.start) return 'The end time must be after the start time.'
  if (plan.breakOn) {
    if (!plan.bstart || !plan.bend || plan.bend <= plan.bstart) return 'The break must end after it starts.'
    if (plan.bstart < plan.start || plan.bend > plan.end) return 'The break must be inside the monitoring time.'
  }
  return ''
}
export const dayLabel = s => parse(s).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
export function planSummary(plan) {
  const n = allDays(plan).length
  if (!n) return 'No dates picked yet. The person is monitored whenever the camera sees them.'
  return `${n} ${n === 1 ? 'date' : 'dates'} · ${plan.start}–${plan.end}${plan.breakOn ? ` · break ${plan.bstart}–${plan.bend}` : ''}`
}

function Calendar({ picked, onToggle, onMany }) {
  const now = new Date(), [view, setView] = useState({ y: now.getFullYear(), m: now.getMonth() })
  const today = todayIso(), first = new Date(view.y, view.m, 1), lead = (first.getDay() + 6) % 7   // Monday first
  const count = new Date(view.y, view.m + 1, 0).getDate()
  const cells = [...Array(lead).fill(null), ...Array.from({ length: count }, (_, i) => iso(view.y, view.m, i + 1))]
  const go = k => setView(v => { const t = new Date(v.y, v.m + k, 1); return { y: t.getFullYear(), m: t.getMonth() } })
  const monthDays = cells.filter(d => d && d >= today)
  return (
    <div className="cal">
      <div className="calhead">
        <button type="button" onClick={() => go(-1)} aria-label="Previous month">‹</button>
        <strong>{MONTHS[view.m]} {view.y}</strong>
        <button type="button" onClick={() => go(1)} aria-label="Next month">›</button>
      </div>
      <div className="calgrid">
        {['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map(w => <span key={w} className="wd">{w}</span>)}
        {cells.map((d, i) => d === null ? <span key={`e${i}`} /> : (
          <button type="button" key={d} disabled={d < today} aria-pressed={picked.includes(d)} aria-label={dayLabel(d)}
            className={`${picked.includes(d) ? 'on' : ''} ${d === today ? 'today' : ''}`} onClick={() => onToggle(d)}>{Number(d.slice(8))}</button>))}
      </div>
      <div className="calfoot">
        <button type="button" onClick={() => onMany(monthDays.filter(d => { const w = parse(d).getDay(); return w > 0 && w < 6 }), true)}>Weekdays this month</button>
        <button type="button" onClick={() => onMany(monthDays, false)}>Clear this month</button>
      </div>
    </div>
  )
}

export function SchedulePicker({ plan, onChange }) {
  const set = patch => onChange({ ...plan, ...patch })
  const toggle = d => set({ days: plan.days.includes(d) ? plan.days.filter(x => x !== d) : [...plan.days, d].sort() })
  const many = (list, add) => set({ days: add ? [...new Set([...plan.days, ...list])].sort() : plan.days.filter(d => !list.includes(d)) })
  const err = planError(plan)
  return (
    <div className="sched">
      <Calendar picked={plan.days} onToggle={toggle} onMany={many} />
      <div className="schedside">
        <div className="two">
          <label>Start time<input type="time" value={plan.start} onChange={e => set({ start: e.target.value })} /></label>
          <label>End time<input type="time" value={plan.end} onChange={e => set({ end: e.target.value })} /></label>
        </div>
        <label className="check"><input type="checkbox" checked={plan.breakOn} onChange={e => set({ breakOn: e.target.checked })} /> Add a break</label>
        {plan.breakOn && <div className="two">
          <label>Break starts<input type="time" value={plan.bstart} onChange={e => set({ bstart: e.target.value })} /></label>
          <label>Break ends<input type="time" value={plan.bend} onChange={e => set({ bend: e.target.value })} /></label>
        </div>}
        {plan.breakOn && <p className="note">Posture monitoring pauses during the break and starts again by itself when it ends.</p>}
        <label>Repeat the picked days
          <select value={plan.weeks} onChange={e => set({ weeks: Number(e.target.value) })}>{WEEKS.map(w => <option key={w} value={w}>{w === 1 ? 'Only these dates' : `Every week for ${w} weeks`}</option>)}</select></label>
        <p className={err ? 'err' : 'note'}>{err || planSummary(plan)}</p>
      </div>
    </div>
  )
}
