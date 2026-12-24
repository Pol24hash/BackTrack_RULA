import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { del, get, post, put } from './api.js'
import Dashboard from './Dashboard.jsx'

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const ROLE = { admin: 'Admin', user: 'User', pt: 'PT' }
// Success messages are grey, anything else (an error from the server) is red
const Msg = ({ text }) => <p className={`note ${/^(Account created|Account updated|Password changed|Schedule added|Deleted)$/.test(text) ? '' : 'err-line'}`}>{text}</p>
const who = u => u.full_name ? `${u.full_name} (${u.username})` : u.username

const ICON = {
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
  role: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c0-3.5 3.6-6 8-6s8 2.5 8 6',
  status: 'M12 3l2.4 2 3.1-.3.9 3 2.6 1.8-1 3 1 3-2.6 1.8-.9 3-3.1-.3-2.4 2-2.4-2-3.1.3-.9-3L3 17.5l1-3-1-3 2.6-1.8.9-3 3.1.3z',
  export: 'M12 15V4M8 8l4-4 4 4M5 14v6h14v-6',
  plus: 'M12 5v14M5 12h14',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
  trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13M10 11v6M14 11v6',
  sort: 'M8 9l4-4 4 4M8 15l4 4 4-4',
}
const Ico = ({ n, size = 16 }) => <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICON[n]} /></svg>
const STATUS = u => (u.active ? 'Active' : 'Disabled')
const SORT = { name: u => (u.full_name || u.username).toLowerCase(), email: u => u.email.toLowerCase(), username: u => u.username.toLowerCase(), status: STATUS, role: u => ROLE[u.role], seat: u => u.seat_code || '~' }

// Add a person or change one. `user` is null for a new account.
function UserForm({ user, onClose, onSaved }) {
  const [f, setF] = useState({ username: user?.username ?? '', full_name: user?.full_name ?? '', email: user?.email ?? '', role: user?.role ?? 'user', active: user ? user.active : true, password: '' })
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const set = k => e => setF({ ...f, [k]: e.target.value })
  const save = async e => {
    e.preventDefault(); setErr(''); setBusy(true)
    try {
      if (user) await put(`/api/admin/users/${user.id}`, { full_name: f.full_name, email: f.email, role: f.role, active: f.active, ...(f.password ? { password: f.password } : {}) })
      else await post('/api/admin/users', { username: f.username.trim(), full_name: f.full_name, email: f.email, role: f.role, password: f.password })
      onSaved(user ? 'Account updated' : 'Account created')
    } catch (x) { setErr(x.message); setBusy(false) }
  }
  return (
    <div className="modalback" onClick={onClose} onContextMenu={e => e.stopPropagation()}>
      <form className="modal" onClick={e => e.stopPropagation()} onSubmit={save} autoComplete="off">
        <h2>{user ? 'Edit account' : 'Add user'}</h2>
        <label>Username<input value={f.username} onChange={set('username')} disabled={!!user} autoFocus={!user} /></label>
        <label>Full name<input value={f.full_name} onChange={set('full_name')} autoFocus={!!user} /></label>
        <label>Email (optional)<input type="email" value={f.email} onChange={set('email')} /></label>
        <div className="two">
          <label>Role<select value={f.role} onChange={set('role')}>{Object.entries(ROLE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          {user && <label>Status<select value={f.active ? '1' : '0'} onChange={e => setF({ ...f, active: e.target.value === '1' })}><option value="1">Active</option><option value="0">Disabled</option></select></label>}
        </div>
        <label>{user ? 'New password (leave empty to keep the old one)' : 'Password (8 characters or more)'}
          <input type="password" value={f.password} onChange={set('password')} autoComplete="new-password" /></label>
        {err && <p className="err">{err}</p>}
        <div className="row"><button type="submit" disabled={busy || !f.username || (!user && !f.password)}>{user ? 'Save' : 'Create account'}</button>
          <button type="button" onClick={onClose}>Cancel</button></div>
      </form>
    </div>
  )
}

export function UsersTab() {
  const [users, setUsers] = useState([]), [msg, setMsg] = useState(''), [viewing, setViewing] = useState(null), [form, setForm] = useState(undefined)
  const [q, setQ] = useState(''), [roleF, setRoleF] = useState(''), [statusF, setStatusF] = useState(''), [sort, setSort] = useState({ key: 'role', dir: 1 })
  const [picked, setPicked] = useState(new Set())
  const load = () => get('/api/admin/users').then(setUsers).catch(e => setMsg(e.message))
  useEffect(() => { load() }, [])
  const run = async (fn, ok = '') => { try { await fn(); setMsg(ok) } catch (e) { setMsg(e.message) } load() }
  const shown = users
    .filter(u => (!roleF || u.role === roleF) && (!statusF || STATUS(u) === statusF) &&
      (!q.trim() || `${u.full_name} ${u.username} ${u.email}`.toLowerCase().includes(q.trim().toLowerCase())))
    .sort((a, b) => { const x = SORT[sort.key](a), y = SORT[sort.key](b); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir || a.username.localeCompare(b.username) })
  const chosen = shown.filter(u => picked.has(u.id)), allOn = shown.length > 0 && chosen.length === shown.length
  const toggle = id => setPicked(p => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n })
  const head = (key, label) => <th><button className="sortb" onClick={() => setSort({ key, dir: sort.key === key ? -sort.dir : 1 })}>{label}<Ico n="sort" size={13} /></button></th>
  const remove = list => confirm(list.length === 1 ? `Delete ${list[0].username}? Their schedule, seat and saved pictures are removed too.` : `Delete these ${list.length} accounts? Their schedules, seats and saved pictures are removed too.`) &&
    run(async () => { for (const u of list) await del(`/api/admin/users/${u.id}`); setPicked(new Set()) }, 'Deleted')
  const setActive = (list, active) => run(async () => { for (const u of list) await put(`/api/admin/users/${u.id}`, { active }); setPicked(new Set()) }, 'Account updated')
  const exportCsv = () => {
    const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`
    const rows = [['Full name', 'Email', 'Username', 'Status', 'Role', 'Seat'], ...shown.map(u => [u.full_name, u.email, u.username, STATUS(u), ROLE[u.role], u.seat_code ? `Seat ${u.seat_id} (${u.seat_code})` : ''])]
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob(['\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' })); a.download = 'accounts.csv'; a.click(); URL.revokeObjectURL(a.href)
  }
  return (
    <div className="users">
      <div className="utools">
        <label className="search"><Ico n="search" /><input placeholder="Search" value={q} onChange={e => setQ(e.target.value)} /></label>
        <label className="chip"><Ico n="role" /><select value={roleF} onChange={e => setRoleF(e.target.value)}><option value="">Role</option>{Object.entries(ROLE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className="chip"><Ico n="status" /><select value={statusF} onChange={e => setStatusF(e.target.value)}><option value="">Status</option><option>Active</option><option>Disabled</option></select></label>
        <span className="grow" />
        <button className="pillb" onClick={exportCsv} disabled={!shown.length}><Ico n="export" /> Export</button>
        <button className="pillb solid" onClick={() => setForm(null)}><Ico n="plus" /> Add User</button>
      </div>
      <div className="slot">{chosen.length > 0 ? <div className="bulk"><strong>{chosen.length} selected</strong>
        <button onClick={() => setActive(chosen, true)}>Enable</button><button onClick={() => setActive(chosen, false)}>Disable</button><button onClick={() => remove(chosen)}>Delete</button>
        <button onClick={() => setPicked(new Set())}>Clear</button></div> : <Msg text={msg} />}</div>
      <div className="tablewrap">
        <table className="adm utable"><thead><tr>
          <th className="chk"><input type="checkbox" checked={allOn} onChange={() => setPicked(allOn ? new Set() : new Set(shown.map(u => u.id)))} aria-label="Select all" /></th>
          {head('name', 'Full Name')}{head('email', 'Email')}{head('username', 'Username')}{head('status', 'Status')}{head('role', 'Role')}{head('seat', 'Seat')}<th className="acts">Actions</th>
        </tr></thead><tbody>
          {shown.map(u => (
            <tr key={u.id} className={`${u.active ? '' : 'off'} ${u.role === 'user' ? 'openable' : ''}`}
              title={u.role === 'user' ? "Double-click to open this person's dashboard" : undefined}
              onDoubleClick={e => u.role === 'user' && !e.target.closest('button, select, input') && setViewing(u.id)}>
              <td className="chk"><input type="checkbox" checked={picked.has(u.id)} onChange={() => toggle(u.id)} aria-label={`Select ${u.username}`} /></td>
              <td><span className="who"><span className="ava">{(u.full_name || u.username)[0].toUpperCase()}</span>{u.full_name || u.username}</span></td>
              <td className="muted">{u.email || '—'}</td>
              <td>{u.username}</td>
              <td><span className={`badge ${u.active ? 'on' : 'off'}`}>{STATUS(u)}</span></td>
              <td>{ROLE[u.role]}</td>
              <td>{u.seat_code ? `Seat ${u.seat_id} (${u.seat_code})` : '—'}</td>
              <td className="acts">
                <button className="icob" title="Edit" aria-label={`Edit ${u.username}`} onClick={() => setForm(u)}><Ico n="edit" /></button>
                <button className="icob del" title="Delete" aria-label={`Delete ${u.username}`} onClick={() => remove([u])}><Ico n="trash" /></button>
              </td>
            </tr>))}
        </tbody></table>
        {!shown.length && <p className="note empty">{users.length ? 'No accounts match.' : 'Loading…'}</p>}
      </div>
      <p className="note">Admin: manages this dashboard. User: the person who is monitored; double-click a User to open their dashboard. PT: staff account.</p>
      {form !== undefined && <UserForm user={form} onClose={() => setForm(undefined)} onSaved={t => { setForm(undefined); setMsg(t); load() }} />}
      {viewing != null && createPortal(<Dashboard uid={viewing} onClose={() => setViewing(null)} />, document.body)}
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
          <p className="note">The person in this seat gets their personal dashboard from this camera (open it with a double-click on their row in Users). Each channel can belong to one seat only.</p>
          <Msg text={msg} />
          <p className="note">Click a seat on the plan to select it. Only accounts with the User role can be seated, and each person has one seat; seating them somewhere else moves them.</p>
        </div>)}
    </div>
  )
}
