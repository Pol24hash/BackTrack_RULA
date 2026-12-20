import { useEffect, useState } from 'react'
import { del, get, post, put } from './api.js'

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const ROLE = { admin: 'Admin', user: 'User', pt: 'PT' }
// Success messages are grey, anything else (an error from the server) is red
const Msg = ({ text }) => <p className={`note ${/^(Account created|Password changed|Schedule added)$/.test(text) ? '' : 'err-line'}`}>{text}</p>
const who = u => u.full_name ? `${u.full_name} (${u.username})` : u.username

export function UsersTab() {
  const [users, setUsers] = useState([]), [msg, setMsg] = useState('')
  const [f, setF] = useState({ username: '', full_name: '', role: 'user', password: '' })
  const load = () => get('/api/admin/users').then(setUsers).catch(e => setMsg(e.message))
  useEffect(() => { load() }, [])
  const run = async (fn, ok = '') => { try { await fn(); setMsg(ok) } catch (e) { setMsg(e.message) } load() }
  const create = e => { e.preventDefault(); run(async () => { await post('/api/admin/users', f); setF({ ...f, username: '', full_name: '', password: '' }) }, 'Account created') }
  return (
    <div>
      <form className="row wrap" onSubmit={create} autoComplete="off">
        <input placeholder="Username" value={f.username} onChange={e => setF({ ...f, username: e.target.value })} />
        <input placeholder="Full name" value={f.full_name} onChange={e => setF({ ...f, full_name: e.target.value })} />
        <select value={f.role} onChange={e => setF({ ...f, role: e.target.value })}>{Object.entries(ROLE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <input type="password" placeholder="Password (8+)" value={f.password} onChange={e => setF({ ...f, password: e.target.value })} autoComplete="new-password" />
        <button type="submit" disabled={!f.username || !f.password}>Create account</button>
      </form>
      <Msg text={msg} />
      <table className="adm"><thead><tr><th>Username</th><th>Name</th><th>Role</th><th>Seat</th><th>Status</th><th></th></tr></thead><tbody>
        {users.map(u => (
          <tr key={u.id} className={u.active ? '' : 'off'}>
            <td>{u.username}</td><td>{u.full_name}</td>
            <td><select value={u.role} onChange={e => run(() => put(`/api/admin/users/${u.id}`, { role: e.target.value }))}>{Object.entries(ROLE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td>
            <td>{u.seat_code ? `Seat ${u.seat_id} (${u.seat_code})` : '—'}</td>
            <td>{u.active ? 'Active' : 'Disabled'}</td>
            <td className="acts">
              <button onClick={() => run(() => put(`/api/admin/users/${u.id}`, { active: !u.active }))}>{u.active ? 'Disable' : 'Enable'}</button>
              <button onClick={() => { const p = prompt(`New password for ${u.username} (8+ characters):`); if (p) run(() => put(`/api/admin/users/${u.id}`, { password: p }), 'Password changed') }}>Reset password</button>
              <button onClick={() => confirm(`Delete ${u.username}? Their schedule and seat are removed too.`) && run(() => del(`/api/admin/users/${u.id}`))}>Delete</button>
            </td>
          </tr>))}
      </tbody></table>
      <p className="note">Admin: manages this dashboard. User: the person who is monitored (can have a seat and a schedule, and logs in to see their own dashboard once they have a seat). PT: staff account.</p>
    </div>
  )
}

export function ScheduleTab() {
  const [users, setUsers] = useState([]), [slots, setSlots] = useState([]), [msg, setMsg] = useState('')
  const [f, setF] = useState({ user_id: '', weekday: 0, start: '08:00', end: '12:00' }), [now, setNow] = useState(new Date())
  const load = () => {
    get('/api/admin/users').then(u => setUsers(u.filter(x => x.role === 'user' && x.active))).catch(e => setMsg(e.message))
    get('/api/admin/schedules').then(setSlots).catch(e => setMsg(e.message))
  }
  useEffect(() => { load(); const t = setInterval(() => setNow(new Date()), 30000); return () => clearInterval(t) }, [])
  const day = (now.getDay() + 6) % 7, hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
  const live = s => s.weekday === day && s.start <= hhmm && hhmm < s.end
  const add = async e => {
    e.preventDefault()
    try { await post('/api/admin/schedules', { ...f, user_id: Number(f.user_id) }); setMsg('Schedule added') } catch (x) { setMsg(x.message) }
    load()
  }
  const current = slots.filter(live)
  return (
    <div>
      <p className="banner">{current.length ? <>Scheduled now: <strong>{current.map(s => `${s.full_name || s.username}${s.seat_code ? ` (seat ${s.seat_code})` : ''}`).join(', ')}</strong></> : 'Nobody is scheduled right now.'}</p>
      <form className="row wrap" onSubmit={add}>
        <select value={f.user_id} onChange={e => setF({ ...f, user_id: e.target.value })}><option value="">Choose a user…</option>{users.map(u => <option key={u.id} value={u.id}>{who(u)}</option>)}</select>
        <select value={f.weekday} onChange={e => setF({ ...f, weekday: Number(e.target.value) })}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select>
        <input type="time" value={f.start} onChange={e => setF({ ...f, start: e.target.value })} />
        <span>to</span>
        <input type="time" value={f.end} onChange={e => setF({ ...f, end: e.target.value })} />
        <button type="submit" disabled={!f.user_id}>Add schedule</button>
      </form>
      <Msg text={msg} />
      <table className="adm"><thead><tr><th>Day</th><th>Time</th><th>Person</th><th>Seat</th><th></th></tr></thead><tbody>
        {slots.map(s => (
          <tr key={s.id} className={live(s) ? 'now-row' : ''}>
            <td>{DAYS[s.weekday]}</td><td>{s.start} – {s.end}</td><td>{who(s)}</td><td>{s.seat_code || <em>no seat yet</em>}</td>
            <td className="acts"><button onClick={() => del(`/api/admin/schedules/${s.id}`).then(load).catch(e => setMsg(e.message))}>Delete</button></td>
          </tr>))}
        {!slots.length && <tr><td colSpan="5"><em>No schedules yet.</em></td></tr>}
      </tbody></table>
      <p className="note">Times follow this computer's clock. The schedule is a record of when each person is monitored; it does not start the cameras by itself.</p>
    </div>
  )
}

// Seat positions follow the floor plan: rows A to D hold four seats, row E holds one (seats 1 to 17).
const ROW_Y = [62, 191, 320, 450, 563], COL_X = [38, 113, 188, 263]
const pos = n => ({ x: COL_X[(n - 1) % 4], y: ROW_Y[Math.floor((n - 1) / 4)] })

function FloorPlan({ seats, selected, onPick }) {
  const line = '#d4d4d8'
  return (
    <svg viewBox="0 0 412 612" className="plan" role="group" aria-label="Floor plan">
      <rect x="4" y="4" width="404" height="604" fill="none" stroke={line} strokeWidth="2" />
      {[[377, 89, 27, 144], [377, 239, 27, 141], [377, 408, 27, 107]].map((r, i) => <rect key={i} x={r[0]} y={r[1]} width={r[2]} height={r[3]} fill="none" stroke={line} />)}
      {ROW_Y.map((y, i) => <line key={y} x1="4" x2={i === 4 ? 80 : 306} y1={y - 60} y2={y - 60} stroke={line} strokeWidth="2" />)}
      {seats.map(s => {
        const { x, y } = pos(s.id), sel = selected === s.id, taken = s.user_id != null
        const tip = `Seat ${s.id} (${s.code}) – ${!s.available ? 'not available' : taken ? (s.full_name || s.username) : 'free'}`
        return (
          <g key={s.id} className="seat" tabIndex="0" role="button" aria-label={tip} onClick={() => onPick(s.id)} onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && onPick(s.id)}>
            <title>{tip}</title>
            {!s.available ? (
              <>
                <rect x={x - 31} y={y - 54} width="62" height="72" rx="6" fill="#f3f4f6" stroke={sel ? '#0a0a0a' : '#9ca3af'} strokeWidth={sel ? 2 : 1} strokeDasharray="3 2" />
                <text x={x} y={y - 16} textAnchor="middle" fontSize="9" fill="#9ca3af">{s.code}</text>
              </>
            ) : (
              <>
                <rect x={x - 31} y={y - 51} width="62" height="28" rx="3" fill="#fafafa" stroke={line} />
                <rect x={x - 14} y={y - 39} width="28" height="4" rx="2" fill={taken || sel ? '#111' : line} />
                <rect x={x - 25} y={y - 18} width="50" height="37" rx="12" fill={sel ? '#0a0a0a' : taken ? '#d4d4d8' : '#fff'} stroke={line} />
                <text x={x} y={y + 2} textAnchor="middle" fontSize="15" fontWeight="700" fill={sel ? '#fff' : '#111'}>{s.id}</text>
                <text x={x} y={y + 13} textAnchor="middle" fontSize="8" fill={sel ? '#e5e7eb' : '#9ca3af'}>{s.code}</text>
              </>
            )}
          </g>)
      })}
    </svg>
  )
}

export function SeatsTab() {
  const [seats, setSeats] = useState([]), [users, setUsers] = useState([]), [sel, setSel] = useState(1), [msg, setMsg] = useState(''), [cams, setCams] = useState(1)
  const load = () => {
    get('/api/admin/seats').then(setSeats).catch(e => setMsg(e.message))
    get('/api/admin/users').then(u => setUsers(u.filter(x => x.role === 'user' && x.active))).catch(() => {})
  }
  useEffect(() => { load(); get('/api/health').then(h => setCams(h.cameras || 1)).catch(() => {}) }, [])
  const seat = seats.find(s => s.id === sel)
  const change = async body => { try { await put(`/api/admin/seats/${sel}`, body); setMsg('') } catch (e) { setMsg(e.message) } load() }
  const free = seats.filter(s => s.available && s.user_id == null).length, avail = seats.filter(s => s.available).length
  return (
    <div className="seatpage">
      <div className="plancard">
        <div className="planhead"><strong>Floor plan</strong><span>{free} free of {avail} available</span></div>
        <div className="legend"><i className="lg free" />Available <i className="lg used" />In use <i className="lg sel" />Selected <i className="lg off" />Not available</div>
        {seats.length > 0 && <FloorPlan seats={seats} selected={sel} onPick={setSel} />}
      </div>
      {seat && (
        <div className="seatside">
          <h3>Seat {seat.id} <small>({seat.code})</small></h3>
          <label className="check"><input type="checkbox" checked={!!seat.available} onChange={e => change({ available: e.target.checked })} /> Seat is available</label>
          <p>{!seat.available ? 'Not available: nobody can be seated here.' : seat.user_id != null ? <>In use by <strong>{seat.full_name || seat.username}</strong></> : 'Free'}</p>
          {seat.available && (
            <div className="row">
              <select value={seat.user_id ?? ''} onChange={e => e.target.value && change({ user_id: Number(e.target.value) })}>
                <option value="">{seat.user_id != null ? 'Change person…' : 'Seat a person…'}</option>
                {users.filter(u => u.id !== seat.user_id).map(u => <option key={u.id} value={u.id}>{who(u)}{u.seat_code ? ` — now in ${u.seat_code}` : ''}</option>)}
              </select>
              {seat.user_id != null && <button onClick={() => change({ user_id: null })}>Remove person</button>}
            </div>)}
          {seat.user_id != null && seat.available && <p className="note">To put someone else here, remove this person first.</p>}
          <h4>Personal dashboard</h4>
          <div className="field">Camera channel that watches this seat
            <select value={seat.cam ?? ''} onChange={e => change({ cam: e.target.value ? Number(e.target.value) : null })}>
              <option value="">None (nothing is recorded)</option>{Array.from({ length: cams }, (_, i) => <option key={i + 1} value={i + 1}>Channel {i + 1}</option>)}
            </select></div>
          <div className="field">Workstation tag address (Bluetooth)
            <input key={`${seat.id}-${seat.tag_mac}`} defaultValue={seat.tag_mac ?? ''} placeholder="C4:7F:51:02:04:08" onBlur={e => e.target.value.trim().toUpperCase() !== (seat.tag_mac ?? '') && change({ tag_mac: e.target.value })} onKeyDown={e => e.key === 'Enter' && e.target.blur()} /></div>
          <p className="note">The person in this seat sees the posture of this camera on their own dashboard. Each channel can belong to one seat only.</p>
          <Msg text={msg} />
          <p className="note">Click a seat on the plan to select it. Only accounts with the User role can be seated, and each person has one seat; seating them somewhere else moves them.</p>
        </div>)}
    </div>
  )
}
