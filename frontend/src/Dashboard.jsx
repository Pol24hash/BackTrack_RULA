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
  bluetooth: 'M7 7l10 10-5 4V3l5 4L7 17',
  chevron: 'M9 6l6 6-6 6',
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
          <div className="who ruled">
            <span className="ibox"><Icon n="bluetooth" size={20} /></span>
            <div><div className="k tiny">Workstation tag</div><strong>{d.seat.tag_name}</strong><div className="k small mono">{d.seat.tag_mac || 'No tag address registered yet'}</div></div>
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

function Reports({ base }) {
  const [by, setBy] = useState('days')
  const length = { days: 30, weeks: 84, months: 365 }[by], start = midnight(length - 1)
  const [rows, err] = useData(`${base}/reports?since=${start.getTime() / 1000}&offset=${-new Date().getTimezoneOffset() * 60}`)
  const key = day => {
    if (by === 'days') return day
    const [y, m, dd] = day.split('-').map(Number)
    if (by === 'months') return `${y}-${pad(m)}`
    const w = new Date(y, m - 1, dd); w.setDate(w.getDate() - ((w.getDay() + 6) % 7))   // the Monday of that week
    return iso(w)
  }
  const label = k => {
    const [y, m, dd] = k.split('-').map(Number), dt = new Date(y, m - 1, dd || 1)
    return by === 'days' ? dt.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
      : by === 'weeks' ? `Week of ${dt.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`
      : dt.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
  }
  const buckets = new Map()
  for (let i = 0; i < length; i++) {
    const dt = new Date(start); dt.setDate(start.getDate() + i)
    const k = key(iso(dt)); if (!buckets.has(k)) buckets.set(k, { k, observed: 0, upright: 0, changes: 0, snapshots: 0 })
  }
  ;(rows || []).forEach(r => { const b = buckets.get(key(r.day)); if (b) for (const f of ['observed', 'upright', 'changes', 'snapshots']) b[f] += r[f] })
  const list = [...buckets.values()], seen = list.filter(b => b.observed)
  const tot = seen.reduce((a, b) => ({ observed: a.observed + b.observed, upright: a.upright + b.upright, snapshots: a.snapshots + b.snapshots }), { observed: 0, upright: 0, snapshots: 0 })
  return (
    <div>
      <div className="between top0"><div className="seg">{[['days', 'Days'], ['weeks', 'Weeks'], ['months', 'Months']].map(([k, v]) => <button key={k} className={by === k ? 'on' : ''} onClick={() => setBy(k)}>{v}</button>)}</div></div>
      {err && <p className="err">{err}</p>}
      <div className="stats3">
        <div className="card"><div className="k">Upright on average</div><div className="pct">{pct(tot.upright, tot.observed) ?? '—'}{tot.observed > 0 && <small>%</small>}</div></div>
        <div className="card"><div className="k">Time observed</div><div className="pct mid">{span(tot.observed)}</div></div>
        <div className="card"><div className="k">Snapshots saved</div><div className="pct mid">{tot.snapshots}</div></div>
      </div>
      <div className="card">
        <div className="title">Upright share</div>
        <div className="k">{by === 'days' ? 'Last 30 days' : by === 'weeks' ? 'Last 12 weeks' : 'Last 12 months'}. Taller is better.</div>
        <div className="bars">{list.map(b => { const p = pct(b.upright, b.observed); return (
          <div className="barcol" key={b.k} title={`${label(b.k)}: ${p == null ? 'not observed' : `${p}% upright of ${span(b.observed)}`}`}>
            <div className="well"><i style={{ height: `${p ?? 0}%`, background: p == null ? 'transparent' : p >= 70 ? '#10b981' : p >= 40 ? '#f59e0b' : '#f43f5e' }} /></div>
          </div>) })}</div>
      </div>
      <div className="card">
        {seen.length ? <table><thead><tr><th>Period</th><th>Upright</th><th>Observed</th><th>Changes</th><th>Snapshots</th></tr></thead><tbody>
          {[...seen].reverse().map(b => <tr key={b.k}><td>{label(b.k)}</td><td>{pct(b.upright, b.observed)}%</td><td>{span(b.observed)}</td><td>{b.changes}</td><td>{b.snapshots}</td></tr>)}
        </tbody></table> : <p className="k empty-note">{rows ? 'No readings in this period yet.' : 'Loading…'}</p>}
      </div>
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
  const nav = [['home', 'Home'], ['reports', 'Reports'], ['schedule', 'Schedule'], ['snapshots', 'Snapshots']]
  const name = d?.name || ''
  return (
    <div className="me" onContextMenu={e => e.stopPropagation()}>
      <aside>
        <div className="brand"><svg viewBox="0 0 36 36" width="36" height="36" aria-hidden="true"><circle cx="18" cy="18" r="18" fill="#0a0a0a" /><path d="M20.5 8.5c-4.5 0-6.5 3-3.7 6 2.6 2.7 3.6 5 .8 9-1 1.4-2.6 2-4 2" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" /></svg>BackTrack</div>
        <nav>{nav.map(([k, v]) => <button key={k} className={page === k ? 'on' : ''} onClick={() => setPage(k)}><Icon n={k} />{v}</button>)}</nav>
        <div className="acct">
          {menu && <><div className="backdrop" onClick={() => setMenu(false)} /><div className="pop"><button onClick={onClose}>Back to admin</button></div></>}
          <span className="avatar">{(name || '?')[0].toUpperCase()}</span>
          <div className="who2"><strong>{name || '…'}</strong><div className="k small">{d ? `Station ${d.seat.code}` : ''}</div></div>
          <button className="more" onClick={() => setMenu(!menu)} aria-label="Account menu">···</button>
        </div>
      </aside>
      <div className="content">
        <div className="head"><h1>{{ home: 'Dashboard', reports: 'Reports', schedule: 'Schedule', snapshots: 'Snapshots' }[page]}</h1>
          {d && (() => { const st = d.monitoring?.state, t = st === 'break' ? 'On break' : st === 'off' ? 'Off schedule' : d.live ? 'Live' : 'Offline'; return <span className="pill"><i className={`dot ${t === 'Live' ? 'live' : 'idle'}`} />{t}</span> })()}</div>
        {!d && err ? <div className="card narrow"><div className="title">This dashboard is not available</div><p className="k">{err}</p><button className="solid" onClick={onClose}>Back to admin</button></div>
          : !d ? <p className="k">Loading…</p>
          : page === 'home' ? <Home d={d} go={setPage} open={setPic} />
          : page === 'reports' ? <Reports base={base} />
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
