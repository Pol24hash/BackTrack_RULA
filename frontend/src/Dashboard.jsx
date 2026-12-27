import { useEffect, useState } from 'react'
import { del, get } from './api.js'
import './Dashboard.css'

// The personal dashboard of one monitored person: today's posture, reports, their schedule and the pictures saved of bad posture.
// People do not log in: an administrator opens it by double-clicking the person in Users. It never shows video.

const POSTURE = {
  upright: { label: 'Upright', note: 'Sitting up straight.', color: '#10b981' },
  slouching: { label: 'Forward slouching', note: 'Leaning forward with a rounded back.', color: '#f59e0b' },
  leanback: { label: 'Leaning back', note: 'Leaning back in the chair.', color: '#f97316' },
  leaning_sideways: { label: 'Leaning sideways', note: 'Leaning to one side.', color: '#f43f5e' },
}
const dayName = s => { const [y, m, dd] = s.split('-').map(Number); return new Date(y, m - 1, dd).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' }) }
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const ICONS = {
  home: 'M3 10.5 12 3l9 7.5M5 9.5V21h14V9.5M10 21v-6h4v6',
  reports: 'M4 20V4M4 20h16M9 16v-5M14 16V8M19 16v-3',
  schedule: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  snapshots: 'M7 7h13v13H7zM4 17V4h13M7 17l4-4 3 3 2-2 4 4',
  camera: 'M4 8h3l2-3h6l2 3h3v11H4zM12 17a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
  seat: 'M7 11V7a3 3 0 0 1 3-3h4a3 3 0 0 1 3 3v4M5 11h14v6H5zM7 17v3M17 17v3',
  chevron: 'M9 6l6 6-6 6',
  down: 'M6 9l6 6 6-6',
  up: 'M6 15l6-6 6 6',
  back: 'M15 6l-6 6 6 6',
}
const Icon = ({ n, size = 18 }) => <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[n]} /></svg>

const pad = n => String(n).padStart(2, '0')
const clock = t => { const d = new Date(t * 1000); return `${pad(d.getHours())}:${pad(d.getMinutes())}` }
const span = s => { s = Math.round(s); if (s < 60) return `${s}s`; const m = Math.round(s / 60), h = Math.floor(m / 60); return h ? (m % 60 ? `${h}h ${m % 60}m` : `${h}h`) : `${m}m` }
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const midnight = (back = 0) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - back); return d }
const pct = (a, b) => (b ? Math.round((100 * a) / b) : null)

// Loads a page of data from the server, again every `every` ms (0 = once). reload() fetches it again now.
function useData(url, every = 0) {
  const [data, setData] = useState(null), [err, setErr] = useState(''), [n, setN] = useState(0)
  useEffect(() => {
    if (!url) return
    let stop = false, timer
    const load = () => get(url).then(d => { if (!stop) { setData(d); setErr('') } }).catch(e => { if (!stop) setErr(e.message) })
      .finally(() => { if (!stop && every) timer = setTimeout(load, every) })
    load()
    return () => { stop = true; clearTimeout(timer) }
  }, [url, every, n])
  return [data, err, () => setN(x => x + 1)]
}

const Dot = ({ posture }) => <i className="dot" style={{ background: POSTURE[posture]?.color }} />

// The day as one coloured bar: every posture period as wide as it lasted, grey where nobody was observed.
function Timeline({ segs }) {
  if (!segs.length) return <div className="bar empty" />
  const parts = []
  segs.forEach((g, i) => {
    if (i && g.start - segs[i - 1].end > 1) parts.push({ key: `gap${i}`, w: g.start - segs[i - 1].end })
    parts.push({ key: g.id, w: g.end - g.start, g })
  })
  return <div className="bar" role="img" aria-label="Posture over the day">
    {parts.map(x => <i key={x.key} style={{ flexGrow: x.w, background: x.g ? POSTURE[x.g.posture].color : '#e5e7eb' }} title={x.g ? `${POSTURE[x.g.posture].label}, ${span(x.w)}` : 'Not observed'} />)}
  </div>
}

function Home({ d, go, open }) {
  const s = d.summary, segs = d.segments, [all, setAll] = useState(false)
  const now = d.live && POSTURE[d.current.posture]
  const shown = all ? segs : segs.slice(-8)
  const score = pct(s.upright, s.observed), m = d.monitoring
  const paused = m && m.state === 'break' ? ['On break', `Monitoring starts again at ${m.until}.`]
    : m && m.state === 'off' ? ['Not scheduled', m.next ? `Next monitoring: ${m.next.day ? dayName(m.next.day) : 'later'} at ${m.next.start}.` : 'No more monitoring times are set.'] : null
  return (
    <div className="grid">
      <div className="col">
        <div className="card">
          <div className="k">Right now</div>
          <div className="big">{paused ? paused[0] : now ? now.label : 'Not observed'}</div>
          <div className="k">{paused ? paused[1] : now ? now.note : d.last_seen ? `No reading right now. Last seen at ${clock(d.last_seen)}.` : 'No posture readings yet.'}</div>
          <div className="between top"><span className="k">Today</span><span className="k tnum">{segs.length ? `${clock(s.first)} – ${clock(s.last)}` : ''}</span></div>
          <Timeline segs={segs} />
          <div className="between"><span className="k small">{segs.length ? `${span(s.observed)} observed` : 'Nothing observed yet today'}</span><span className="k small">{s.changes} {s.changes === 1 ? 'change' : 'changes'}</span></div>
        </div>
        <div className="card">
          <div className="between"><div><div className="title">Session log</div><div className="k">Today's posture changes</div></div>
            {segs.length > 8 && <button className="link" onClick={() => setAll(!all)}>{all ? 'Show less' : 'View all'} <Icon n="chevron" size={14} /></button>}</div>
          <div className={`log ${all ? 'scroll' : ''}`}>
            {shown.map(g => (
              <div className="entry" key={g.id}>
                <span className="k small tnum">{clock(g.start)}</span>
                <div><div className="name"><Dot posture={g.posture} />{POSTURE[g.posture].label}</div><div className="k small indent">{span(g.end - g.start)}</div></div>
                {g.snapshot && <button className="link small" onClick={() => open(g)}><Icon n="camera" size={14} /> Saved</button>}
              </div>))}
            {!segs.length && <p className="k empty-note">Nothing recorded yet today. Your posture appears here once the camera at your station sees you.</p>}
          </div>
        </div>
      </div>
      <div className="col">
        <div className="card">
          <div className="k">Upright this session</div>
          <div className="pct">{score ?? '—'}{score != null && <small>%</small>}</div>
          <div className="tiles2">
            <div className="tile"><div className="k small">Upright</div><strong>{span(s.upright)}</strong></div>
            <div className="tile"><div className="k small">Needs correction</div><strong>{span(s.needs)}</strong></div>
          </div>
          <div className="kv"><span className="k small">Snapshots</span><strong>{s.snapshots}</strong></div>
          <div className="kv"><span className="k small">Session</span><strong>{span(s.observed)}</strong></div>
          <div className="kv"><span className="k small">Started</span><strong className="tnum">{s.first ? clock(s.first) : '—'}</strong></div>
        </div>
        <div className="card">
          <div className="title">Your seat</div>
          <div className="who">
            <span className="ibox"><Icon n="seat" size={20} /></span>
            <div><strong>{d.name}</strong><div className="k small">Faculty workstation {d.seat.id} · {d.seat.code}</div></div>
          </div>
          <p className="k small ruled foot">Video is processed on the BackTrack computer and never leaves it.</p>
        </div>
        <button className="card linkcard" onClick={() => go('reports')}>
          <div><div className="title">View posture history</div><div className="k small">Past days, weeks and months</div></div>
          <Icon n="chevron" size={18} />
        </button>
      </div>
    </div>
  )
}

const ORDER = ['upright', 'slouching', 'leanback', 'leaning_sideways']
const TABS = [['realtime', 'Real-time'], ['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly']]
// Daily = the last 7 days, weekly = the last 8 weeks, monthly = the last 6 months; each is compared with the same length before it.
const PERIOD = { daily: { n: 7, unit: 'day', name: 'last 7 days' }, weekly: { n: 8, unit: 'week', name: 'last 8 weeks' }, monthly: { n: 6, unit: 'month', name: 'last 6 months' } }

const startOf = (d, unit) => { const x = new Date(d); x.setHours(0, 0, 0, 0); if (unit === 'week') x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); if (unit === 'month') x.setDate(1); return x }
const shift = (d, unit, k) => { const x = new Date(d); if (unit === 'month') x.setMonth(x.getMonth() + k); else x.setDate(x.getDate() + k * (unit === 'week' ? 7 : 1)); return x }
const starts = (unit, n, back) => Array.from({ length: n }, (_, i) => shift(startOf(new Date(), unit), unit, -(n - 1 - i) - back * n))
const parseDay = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d) }
const bucketLabel = (d, unit) => unit === 'day' ? d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })
  : unit === 'week' ? d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : d.toLocaleDateString(undefined, { month: 'short' })
const bucketFull = (d, unit) => unit === 'day' ? d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' })
  : unit === 'week' ? `week of ${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })

function gather(rows, list, unit) {
  const map = new Map(list.map(d => [iso(d), { d, observed: 0, upright: 0, snapshots: 0, mix: {} }]))
  ;(rows || []).forEach(r => {
    const b = map.get(iso(startOf(parseDay(r.day), unit))); if (!b) return
    b.observed += r.observed; b.upright += r.upright; b.snapshots += r.snapshots
    for (const [k, v] of Object.entries(r.mix || {})) b.mix[k] = (b.mix[k] || 0) + v
  })
  return [...map.values()]
}
const total = list => list.reduce((a, b) => { const mix = { ...a.mix }; for (const [k, v] of Object.entries(b.mix)) mix[k] = (mix[k] || 0) + v
  return { observed: a.observed + b.observed, upright: a.upright + b.upright, snapshots: a.snapshots + b.snapshots, mix } }, { observed: 0, upright: 0, snapshots: 0, mix: {} })

// Today as points: the upright share of every half hour (every hour on a long day).
function todayPoints(segs) {
  if (!segs.length) return []
  const step = segs[segs.length - 1].end - segs[0].start > 6 * 3600 ? 3600 : 1800, m = new Map()
  for (const g of segs) for (let t = g.start; t < g.end;) {
    const k = Math.floor(t / step) * step, e = Math.min(g.end, k + step), b = m.get(k) || { observed: 0, upright: 0 }
    b.observed += e - t; if (g.posture === 'upright') b.upright += e - t; m.set(k, b); t = e
  }
  return [...m].sort((a, b) => a[0] - b[0]).map(([k, b]) => ({ label: clock(k), full: `around ${clock(k)}`, pct: pct(b.upright, b.observed), observed: b.observed }))
}

const bestOf = points => points.reduce((best, p, i) => (best < 0 || p.pct >= points[best].pct ? i : best), -1)
const worstPosture = mix => ORDER.filter(k => k !== 'upright' && mix[k] > 0).sort((a, b) => mix[b] - mix[a])[0]

function LineChart({ points, best }) {
  const W = 640, H = 250, L = 50, R = 14, T = 12, B = 34, w = W - L - R, h = H - T - B
  const x = i => points.length > 1 ? L + 18 + ((w - 36) * i) / (points.length - 1) : L + w / 2, y = p => T + h * (1 - p / 100)
  const pts = points.map((q, i) => [x(i), y(q.pct)])
  const line = pts.map((q, i) => `${i ? 'L' : 'M'}${q[0].toFixed(1)} ${q[1].toFixed(1)}`).join(' ')
  const every = Math.ceil(points.length / 6)
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Upright share over time">
      {[0, 50, 100].map(v => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke={v === 0 ? '#d4d4d8' : '#e4e4e7'} /><text x={L - 10} y={y(v) + 4} textAnchor="end">{v}%</text></g>)}
      {pts.length > 1 && <path className="area" d={`${line} L${pts[pts.length - 1][0]} ${T + h} L${pts[0][0]} ${T + h} Z`} />}
      {pts.length > 1 && <path className="ln" d={line} pathLength="1" />}
      {points.map((q, i) => i % every === 0 && <text key={`x${i}`} x={x(i)} y={H - 8} textAnchor="middle">{q.label}</text>)}
      {pts.map((q, i) => <g key={i} className="pt" style={{ animationDelay: `${0.5 + i * 0.04}s` }}>
        {i === best && <circle cx={q[0]} cy={q[1]} r="8" className="halo" />}
        <circle cx={q[0]} cy={q[1]} r="4" /><title>{`${points[i].label}: ${points[i].pct}% upright`}</title></g>)}
    </svg>
  )
}

function Reports({ base, d, openLog }) {
  const [tab, setTab] = useState('realtime')
  const P = PERIOD[tab], now = new Date()
  const cur = P ? starts(P.unit, P.n, 0) : [], prev = P ? starts(P.unit, P.n, 1) : []
  const [rows, err] = useData(P ? `${base}/reports?since=${prev[0].getTime() / 1000}&offset=${-now.getTimezoneOffset() * 60}` : '')
  let points, sum, head, caption, label, sub, better = null
  if (!P) {
    const segs = d.segments, mix = {}
    segs.forEach(g => { mix[g.posture] = (mix[g.posture] || 0) + g.end - g.start })
    points = todayPoints(segs); sum = { ...d.summary, mix }
    head = pct(sum.upright, sum.observed)
    label = 'Current session'; sub = d.live ? POSTURE[d.current.posture]?.label : segs.length ? 'Not observed right now' : 'No readings yet today'
    caption = d.live ? 'Updated live' : d.last_seen ? `Last reading ${clock(d.last_seen)}` : ''
  } else {
    const a = gather(rows, cur, P.unit), b = gather(rows, prev, P.unit), t = total(a), pt = total(b)
    points = a.filter(x => x.observed).map(x => ({ label: bucketLabel(x.d, P.unit), full: bucketFull(x.d, P.unit), pct: pct(x.upright, x.observed), observed: x.observed }))
    sum = { ...t, needs: t.observed - t.upright }; head = pct(t.upright, t.observed)
    const before = pct(pt.upright, pt.observed); better = head != null && before != null ? head - before : null
    label = 'Average upright'; sub = P.name[0].toUpperCase() + P.name.slice(1)
    caption = better == null ? 'Nothing earlier to compare' : better === 0 ? 'Same as before' : `${better > 0 ? '+' : '−'}${Math.abs(better)} points vs the previous ${P.n} ${P.unit}s`
  }
  sum.needs ??= sum.observed - sum.upright
  const best = bestOf(points), bad = worstPosture(sum.mix)
  const insights = []
  if (best >= 0) insights.push(!P ? `You were most upright ${points[best].full}` : `Your best ${P.unit} was ${points[best].full}, ${points[best].pct}% upright`)
  if (P) insights.push(better == null ? `There is no earlier data to compare with yet` : better === 0 ? `Your upright share is the same as in the ${P.n} ${P.unit}s before`
    : `Your upright share is ${better > 0 ? 'up' : 'down'} ${Math.abs(better)} ${Math.abs(better) === 1 ? 'point' : 'points'} from the ${P.n} ${P.unit}s before`)
  else insights.push(sum.snapshots ? `${sum.snapshots === 1 ? 'One snapshot was' : `${sum.snapshots} snapshots were`} saved for review` : 'No snapshots were saved today')
  if (bad) insights.push(`${POSTURE[bad].label} showed up most ${P ? 'in this period' : 'during this session'}`)
  else if (sum.observed) insights.push('No posture problems were seen. Keep it up')
  if (!insights.length) insights.push(P ? 'Insights appear once readings are saved for this period' : 'Insights appear once the camera has seen you today')
  const loading = P && !rows && !err
  return (
    <div>
      <div className="rtabs" role="tablist">{TABS.map(([k, v]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{v}</button>)}</div>
      {err && <p className="err">{err}</p>}
      <div className="rgrid" key={tab}>
        <div className="card chartcard">
          <div className="between top0">
            <div><div className="k">{label}</div><div className="subhead">{sub}</div></div>
            <div className="right"><div className="bigpct">{head ?? '—'}{head != null && <small>%</small>}</div><div className="k small">{caption}</div></div>
          </div>
          {points.length ? <LineChart points={points} best={best} /> : <p className="k empty-note chartempty">{loading ? 'Loading…' : P ? 'No readings in this period yet.' : 'Nothing recorded yet today. Your posture appears here once the camera at your station sees you.'}</p>}
          <p className="k small foot0">Upright means sitting in a neutral position. The highlighted point is your best period.</p>
        </div>
        <div className="col">
          <div className="card">
            <div className="title">At a glance</div>
            <div className="kv first"><span className="k">Upright time</span><strong>{span(sum.upright)}</strong></div>
            <div className="kv"><span className="k">Needs correction</span><strong>{span(sum.needs)}</strong></div>
            <div className="kv"><span className="k">Snapshots</span><strong>{sum.snapshots}</strong></div>
          </div>
          <div className="card">
            <div className="title">Posture mix</div>
            <div className="mixbar">{sum.observed ? ORDER.filter(k => sum.mix[k] > 0).map(k => <i key={k} style={{ flexGrow: sum.mix[k], background: POSTURE[k].color }} />) : <i className="none" />}</div>
            {ORDER.map(k => <div className="mixrow" key={k}><span><Dot posture={k} />{POSTURE[k].label}</span><span className="k tnum">{pct(sum.mix[k] || 0, sum.observed) ?? 0}%</span><strong className="tnum">{span(sum.mix[k] || 0)}</strong></div>)}
          </div>
        </div>
      </div>
      <div className="card insights">
        <div className="title">Insights</div>
        {insights.slice(0, 3).map((t, i) => <div className="insight" key={i}><span className="k small tnum">{pad(i + 1)}</span><span>{t}</span></div>)}
      </div>
    </div>
  )
}

const dayTitle = t => { const d = startOf(new Date(t * 1000), 'day'), n = startOf(new Date(), 'day'), diff = Math.round((n - d) / 864e5)
  return diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' }) }

function SessionRow({ s, seat, open, first, view }) {
  const [on, setOn] = useState(first)
  const p = pct(s.upright, s.observed)
  return (
    <div className={`card sess ${on ? 'open' : ''}`}>
      <button className="sesshead" aria-expanded={on} onClick={() => setOn(!on)}>
        <div><div className="title">{dayTitle(s.start)}</div><div className="k small">{clock(s.start)} – {clock(s.end)} · {span(s.observed)} · Station {seat.code}</div></div>
        <div className="sessmeta k small"><span>{p ?? 0}% upright</span><span className="cam"><Icon n="camera" size={15} /> {s.snapshots}</span><Icon n={on ? 'up' : 'down'} size={16} /></div>
      </button>
      <div className="sessbody"><div>
        <div className="sessin"><Timeline segs={s.segments} />
          {s.segments.map(g => (
            <div className="entry" key={g.id}>
              <span className="k small tnum">{clock(g.start)}</span>
              <div><div className="name"><Dot posture={g.posture} />{POSTURE[g.posture].label}</div><div className="k small indent">{span(g.end - g.start)}</div></div>
              {g.snapshot && <button className="link small" onClick={() => view(g)}><Icon n="camera" size={14} /> Saved</button>}
            </div>))}
        </div>
      </div></div>
    </div>
  )
}

function SessionLog({ base, open }) {
  const [data, err] = useData(`${base}/sessions?since=${midnight(89).getTime() / 1000}`)
  const list = data?.sessions || [], t = list.reduce((a, s) => ({ observed: a.observed + s.observed, upright: a.upright + s.upright, snaps: a.snaps + s.snapshots }), { observed: 0, upright: 0, snaps: 0 })
  return (
    <div>
      {err && <p className="err">{err}</p>}
      <div className="card statrow">
        {[['Sessions', list.length], ['Time observed', span(t.observed)], ['Snapshots', t.snaps], ['Upright', t.observed ? `${pct(t.upright, t.observed)}%` : '—']].map(([k, v]) => <div key={k}><div className="k small">{k}</div><div className="statv">{v}</div></div>)}
      </div>
      <div className="between listhead"><div className="title big2">All sessions</div><span className="k small">Newest first</span></div>
      {list.map((s, i) => <SessionRow key={s.start} s={s} seat={data.seat} first={i === 0} view={open} />)}
      {data && !list.length && <div className="card"><p className="k empty-note">No sessions yet. They appear here once the camera at your station has seen you.</p></div>}
      {!data && !err && <p className="k">Loading…</p>}
    </div>
  )
}

function Schedule({ base }) {
  const [rows, err] = useData(`${base}/schedule`)
  const now = new Date(), day = (now.getDay() + 6) % 7, hhmm = `${pad(now.getHours())}:${pad(now.getMinutes())}`
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  const isNow = r => (r.day ? r.day === today : r.weekday === day) && r.start <= hhmm && hhmm < r.end
  const brk = r => r.break_start && r.break_start <= hhmm && hhmm < r.break_end
  return (
    <div className="card narrow">
      <div className="title">Monitoring times</div>
      <div className="k">When this station is scheduled to be observed. Monitoring pauses during a break and starts again by itself.</div>
      {err && <p className="err">{err}</p>}
      <table><tbody>{(rows || []).map((r, i) => (
        <tr key={i} className={isNow(r) ? 'now' : ''}><td>{r.day ? dayName(r.day) : `Every ${DAYS[r.weekday]}`}</td><td className="tnum">{r.start} – {r.end}</td>
          <td className="k small">{r.break_start ? `Break ${r.break_start} – ${r.break_end}` : ''}</td><td className="k small">{isNow(r) ? (brk(r) ? 'On break' : 'Now') : ''}</td></tr>))}
      </tbody></table>
      {rows && !rows.length && <p className="k empty-note">No times have been set for you yet, so you are monitored whenever the camera sees you.</p>}
    </div>
  )
}

function Snapshots({ base, open }) {
  const [rows, err, reload] = useData(`${base}/snapshots`)
  const [msg, setMsg] = useState('')
  const remove = async g => {
    if (!confirm('Delete this picture? This cannot be undone.')) return
    try { await del(`${base}/snapshots/${g.id}`); setMsg('') } catch (e) { setMsg(e.message) }
    reload()
  }
  return (
    <div>
      <p className="k lead">Pictures saved when a bad posture lasted a while. Only administrators can see them, and any of them can be deleted.</p>
      {(err || msg) && <p className="err">{err || msg}</p>}
      <div className="snaps">{(rows || []).map(g => (
        <div className="card pic" key={g.id}>
          <button className="shot" onClick={() => open(g)} aria-label="Open picture"><img loading="lazy" src={`${base}/snapshots/${g.id}/image`} alt={POSTURE[g.posture]?.label} /></button>
          <div className="name"><Dot posture={g.posture} />{POSTURE[g.posture]?.label}</div>
          <div className="k small">{new Date(g.start * 1000).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · {span(g.end - g.start)}</div>
          <button className="link small" onClick={() => remove(g)}>Delete</button>
        </div>))}</div>
      {rows && !rows.length && <div className="card"><p className="k empty-note">No pictures saved yet.</p></div>}
    </div>
  )
}

export default function Dashboard({ uid, onClose }) {
  const base = `/api/admin/users/${uid}/view`
  const [page, setPage] = useState('home'), [menu, setMenu] = useState(false), [pic, setPic] = useState(null)
  const day = midnight(), next = midnight(-1)
  const [d, err] = useData(`${base}/dashboard?since=${day.getTime() / 1000}&until=${next.getTime() / 1000}`, 5000)
  useEffect(() => {   // Escape closes the picture or the menu, then the dashboard; the admin menu under it must not react to the same key
    const esc = e => { if (e.key !== 'Escape') return; e.stopImmediatePropagation(); pic ? setPic(null) : menu ? setMenu(false) : onClose() }
    addEventListener('keydown', esc, true); return () => removeEventListener('keydown', esc, true)
  }, [pic, menu, onClose])
  const nav = [['home', 'Home'], ['reports', 'Reports'], ['schedule', 'Schedule'], ['snapshots', 'Snapshots']], tabOn = page === 'sessions' ? 'reports' : page
  const name = d?.name || ''
  return (
    <div className="me" onContextMenu={e => e.stopPropagation()}>
      <aside>
        <div className="brand"><svg viewBox="0 0 36 36" width="36" height="36" aria-hidden="true"><circle cx="18" cy="18" r="18" fill="#0a0a0a" /><path d="M20.5 8.5c-4.5 0-6.5 3-3.7 6 2.6 2.7 3.6 5 .8 9-1 1.4-2.6 2-4 2" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" /></svg>BackTrack</div>
        <nav>{nav.map(([k, v]) => <button key={k} className={tabOn === k ? 'on' : ''} onClick={() => setPage(k)}><Icon n={k} />{v}</button>)}</nav>
        <div className="acct">
          {menu && <><div className="backdrop" onClick={() => setMenu(false)} /><div className="pop"><button onClick={onClose}>Back to admin</button></div></>}
          <span className="avatar">{(name || '?')[0].toUpperCase()}</span>
          <div className="who2"><strong>{name || '…'}</strong><div className="k small">{d ? `Station ${d.seat.code}` : ''}</div></div>
          <button className="more" onClick={() => setMenu(!menu)} aria-label="Account menu">···</button>
        </div>
      </aside>
      <div className="content">
        {page === 'sessions'
          ? <div className="crumbhead"><button className="crumb" onClick={() => setPage('reports')}><Icon n="back" size={14} /> Reports</button><h1>Session log</h1></div>
          : <div className="head"><h1>{{ home: 'Dashboard', reports: 'Reports', schedule: 'Schedule', snapshots: 'Snapshots' }[page]}</h1>
            {page === 'reports' ? <button className="ghost" onClick={() => setPage('sessions')}>View session logs</button>
              : d && (() => { const st = d.monitoring?.state, t = st === 'break' ? 'On break' : st === 'off' ? 'Off schedule' : d.live ? 'Live' : 'Offline'; return <span className="pill"><i className={`dot ${t === 'Live' ? 'live' : 'idle'}`} />{t}</span> })()}</div>}
        {!d && err ? <div className="card narrow"><div className="title">This dashboard is not available</div><p className="k">{err}</p><button className="solid" onClick={onClose}>Back to admin</button></div>
          : !d ? <p className="k">Loading…</p>
          : page === 'home' ? <Home d={d} go={setPage} open={setPic} />
          : page === 'reports' ? <Reports base={base} d={d} />
          : page === 'sessions' ? <SessionLog base={base} open={setPic} />
          : page === 'schedule' ? <Schedule base={base} />
          : <Snapshots base={base} open={setPic} />}
      </div>
      {pic && <div className="lightbox" onClick={() => setPic(null)}>
        <figure onClick={e => e.stopPropagation()}>
          <img src={`${base}/snapshots/${pic.id}/image`} alt={POSTURE[pic.posture]?.label} />
          <figcaption><span className="name"><Dot posture={pic.posture} />{POSTURE[pic.posture]?.label}</span> <span className="k small">{new Date(pic.start * 1000).toLocaleString()}</span><button className="solid" onClick={() => setPic(null)}>Close</button></figcaption>
        </figure>
      </div>}
    </div>
  )
}
