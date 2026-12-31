import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { del, get, post, put } from './api.js'
import Dashboard from './Dashboard.jsx'
import AddUser from './AddUser.jsx'
import { FloorPlan } from './FloorPlan.jsx'
import { SchedulePicker, emptyPlan, planBody, planError, dayLabel } from './SchedulePicker.jsx'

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

// Change an existing account. New accounts go through the AddUser steps.
function UserForm({ user, users, cloud, onClose, onSaved }) {
  const [f, setF] = useState({ username: user.username, full_name: user.full_name, email: user.email, role: user.role, active: user.active, password: '' })
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const set = k => e => setF({ ...f, [k]: e.target.value })
  const save = async e => {
    e.preventDefault(); setErr('')
    const name = f.username.trim()
    if (!name) return setErr('Enter a username.')
    if (users.some(x => x.id !== user.id && x.username.toLowerCase() === name.toLowerCase())) return setErr('That username is already taken.')
    setBusy(true)
    try {
      await put(`/api/admin/users/${user.id}`, { username: name, full_name: f.full_name, email: f.email, role: f.role, active: f.active, ...(f.password ? { password: f.password } : {}) })
      onSaved('Account updated')
    } catch (x) { setErr(x.message); setBusy(false) }
  }
  return (
    <div className="modalback" onClick={onClose} onContextMenu={e => e.stopPropagation()}>
      <form className="modal" onClick={e => e.stopPropagation()} onSubmit={save} autoComplete="off">
        <h2>Edit account</h2>
        <label>Username<input value={f.username} onChange={set('username')} autoFocus /></label>
        <label>Full name<input value={f.full_name} onChange={set('full_name')} /></label>
        <label>Email (optional)<input type="email" value={f.email} onChange={set('email')} /></label>
        <div className="two">
          <label>Role<select value={f.role} onChange={set('role')}>{Object.entries(ROLE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label>Status<select value={f.active ? '1' : '0'} onChange={e => setF({ ...f, active: e.target.value === '1' })}><option value="1">Active</option><option value="0">Disabled</option></select></label>
        </div>
        <label>New password (leave empty to keep the old one)
          <input type="password" value={f.password} onChange={set('password')} autoComplete="new-password" /></label>
        {cloud?.enabled && <p className="note">{user.cloud ? 'A new password is also the PWA password. The person has to change it when they next log in to the PWA.'
          : 'This account has no PWA login yet. Set a password to create it.'}</p>}
        {err && <p className="err">{err}</p>}
        <div className="row"><button type="submit" disabled={busy}>Save</button><button type="button" onClick={onClose}>Cancel</button></div>
      </form>
    </div>
  )
}

// A small menu that opens where the mouse was clicked. It closes on any click outside, on Escape, and when the page moves.
function PopMenu({ at, items, close }) {
  const ref = useRef(null), [pos, setPos] = useState(at)
  useLayoutEffect(() => {
    const r = ref.current.getBoundingClientRect()
    setPos({ x: Math.max(4, Math.min(at.x, innerWidth - r.width - 4)), y: Math.max(4, Math.min(at.y, innerHeight - r.height - 4)) })
  }, [at])
  useEffect(() => {
    const key = e => { if (e.key === 'Escape') { e.stopImmediatePropagation(); close() } }   // closes the menu only, not the admin dashboard
    addEventListener('keydown', key, true); addEventListener('resize', close); addEventListener('blur', close); document.addEventListener('scroll', close, true)
    return () => { removeEventListener('keydown', key, true); removeEventListener('resize', close); removeEventListener('blur', close); document.removeEventListener('scroll', close, true) }
  }, [close])
  return createPortal(<>
    <div className="ctxback" onMouseDown={close} onContextMenu={e => { e.preventDefault(); e.stopPropagation(); close() }} />
    <div className="ctx popmenu" ref={ref} role="menu" style={{ left: pos.x, top: pos.y }} onContextMenu={e => { e.preventDefault(); e.stopPropagation() }}>
      {items.map((it, i) => it === '-' ? <hr key={i} /> : <button key={i} role="menuitem" disabled={it.off} className={it.danger ? 'danger' : ''} onClick={() => { close(); it.run() }}>{it.label}</button>)}
    </div>
  </>, document.body)
}

const ago = ts => { const s = Math.max(0, Math.round(Date.now() / 1000 - ts)); return s < 90 ? 'just now' : s < 5400 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago` }

// Where the cloud copy (Supabase) stands: connected, waiting for internet, or not set up.
function CloudLine({ st, sync }) {
  if (!st) return null
  const [kind, text] = !st.enabled ? ['off', 'Cloud copy is off. Put SUPABASE_URL and SUPABASE_SECRET_KEY in the .env file to turn it on.']
    : st.online === false ? ['bad', `No connection to the cloud. ${st.waiting} waiting; everything uploads when the internet is back.`]
    : st.error ? ['bad', `Cloud problem: ${st.error}`]
    : st.waiting ? ['wait', `Uploading to the cloud… ${st.waiting} waiting`]
    : ['ok', `Cloud copy is up to date${st.last_ok ? ` (checked ${ago(st.last_ok)})` : ''}`]
  return (
    <div className={`cloudline ${kind}`}><i className="cdot" /><span>{text}{st.enabled && st.unlinked > 0 && ` ${st.unlinked} ${st.unlinked === 1 ? 'account has' : 'accounts have'} no PWA login yet: open Edit account and set a password.`}</span>
      {st.enabled && <button type="button" onClick={sync}>Sync now</button>}</div>
  )
}

export function UsersTab() {
  const [users, setUsers] = useState([]), [msg, setMsg] = useState(''), [viewing, setViewing] = useState(null), [form, setForm] = useState(undefined)
  const [q, setQ] = useState(''), [roleF, setRoleF] = useState(''), [statusF, setStatusF] = useState(''), [sort, setSort] = useState({ key: 'role', dir: 1 })
  const [picked, setPicked] = useState(new Set()), [menu, setMenu] = useState(null), [cloud, setCloud] = useState(null)
  const loadCloud = () => get('/api/admin/cloud').then(setCloud).catch(() => {})
  const load = () => { get('/api/admin/users').then(setUsers).catch(e => setMsg(e.message)); loadCloud() }
  useEffect(() => { load(); const t = setInterval(loadCloud, 10000); return () => clearInterval(t) }, [])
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
  const copy = text => navigator.clipboard?.writeText(text).then(() => setMsg('Copied'), () => setMsg('Could not copy')) ?? setMsg('Could not copy')
  const rowMenu = (e, u) => {   // right-click on a person; if they are one of several selected rows the action covers all of them
    e.preventDefault(); e.stopPropagation()
    const list = chosen.length > 1 && chosen.some(x => x.id === u.id) ? chosen : [u], many = list.length > 1, sfx = many ? ` (${list.length} selected)` : ''
    setMenu({ x: e.clientX, y: e.clientY, items: [
      ...(u.role === 'user' && !many ? [{ label: 'Open dashboard', run: () => setViewing(u.id) }] : []),
      ...(!many ? [{ label: 'Edit account', run: () => setForm(u) }, { label: 'Copy username', run: () => copy(u.username) }, '-'] : []),
      list.every(x => x.active) ? { label: `Disable${sfx}`, run: () => setActive(list, false) } : { label: `Enable${sfx}`, run: () => setActive(list, true) },
      '-', { label: `Delete${sfx}`, danger: true, run: () => remove(list) }] })
  }
  const areaMenu = e => {   // right-click anywhere else on this page
    if (e.target.closest('input, select, textarea')) return e.stopPropagation()   // keep the browser's own copy and paste menu
    e.preventDefault(); e.stopPropagation()
    setMenu({ x: e.clientX, y: e.clientY, items: [{ label: 'Add user', run: () => setForm(null) }, { label: 'Export to CSV', off: !shown.length, run: exportCsv }, { label: 'Refresh', run: load },
      ...(picked.size ? ['-', { label: 'Clear selection', run: () => setPicked(new Set()) }] : [])] })
  }
  return (
    <div className="users" onContextMenu={areaMenu}>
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
              onContextMenu={e => rowMenu(e, u)}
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
      <p className="note">Admin: manages this dashboard. User: the person who is monitored; double-click a User to open their dashboard. PT: staff account. Right-click a row for more actions.</p>
      {form === null && <AddUser users={users} cloud={cloud} onClose={() => setForm(undefined)} onSaved={t => { setForm(undefined); setMsg(t); load() }} />}
      {form && <UserForm user={form} users={users} cloud={cloud} onClose={() => setForm(undefined)} onSaved={t => { setForm(undefined); setMsg(t); load() }} />}
      <CloudLine st={cloud} sync={() => post('/api/admin/cloud/sync', {}).then(() => setTimeout(loadCloud, 1500))} />
      {menu && <PopMenu at={menu} items={menu.items} close={() => setMenu(null)} />}
      {viewing != null && createPortal(<Dashboard uid={viewing} onClose={() => setViewing(null)} />, document.body)}
    </div>
  )
}

const hm = d => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export function ScheduleTab() {
  const [users, setUsers] = useState([]), [slots, setSlots] = useState([]), [msg, setMsg] = useState(''), [uid, setUid] = useState('')
  const [plan, setPlan] = useState(emptyPlan()), [now, setNow] = useState(new Date())
  const load = () => {
    get('/api/admin/users').then(u => setUsers(u.filter(x => x.role === 'user' && x.active))).catch(e => setMsg(e.message))
    get('/api/admin/schedules').then(setSlots).catch(e => setMsg(e.message))
  }
  useEffect(() => { load(); const t = setInterval(() => setNow(new Date()), 30000); return () => clearInterval(t) }, [])
  const day = (now.getDay() + 6) % 7, t = hm(now), today = ymd(now)
  const inSlot = s => (s.day ? s.day === today : s.weekday === day) && s.start <= t && t < s.end
  const onBreak = s => !!s.break_start && s.break_start <= t && t < s.break_end
  const live = slots.filter(s => inSlot(s) && !onBreak(s)), brk = slots.filter(s => inSlot(s) && onBreak(s))
  const name = s => `${s.full_name || s.username}${s.seat_code ? ` (seat ${s.seat_code})` : ''}`
  const add = async e => {
    e.preventDefault()
    try { await post('/api/admin/schedules', { user_id: Number(uid), ...planBody(plan) }); setMsg('Schedule added'); setPlan(emptyPlan()) } catch (x) { setMsg(x.message) }
    load()
  }
  const sorted = [...slots].sort((a, b) => (a.day || '9').localeCompare(b.day || '9') || a.weekday - b.weekday || a.start.localeCompare(b.start))
  return (
    <div>
      <p className="banner">{live.length ? <>Monitored now: <strong>{live.map(name).join(', ')}</strong></> : 'Nobody is being monitored by schedule right now.'}
        {brk.length > 0 && <> On break: <strong>{brk.map(name).join(', ')}</strong></>}</p>
      <form className="schedform" onSubmit={add}>
        <label>Person<select value={uid} onChange={e => setUid(e.target.value)}><option value="">Choose a user…</option>{users.map(u => <option key={u.id} value={u.id}>{who(u)}</option>)}</select></label>
        <SchedulePicker plan={plan} onChange={setPlan} />
        <div className="row"><button type="submit" disabled={!uid || !plan.days.length || !!planError(plan)}>Add schedule</button></div>
      </form>
      <Msg text={msg} />
      <table className="adm"><thead><tr><th>Date</th><th>Time</th><th>Break</th><th>Person</th><th>Seat</th><th></th></tr></thead><tbody>
        {sorted.map(s => (
          <tr key={s.id} className={inSlot(s) ? 'now-row' : ''}>
            <td>{s.day ? dayLabel(s.day) : `Every ${DAYS[s.weekday]}`}</td><td>{s.start} – {s.end}</td>
            <td>{s.break_start ? `${s.break_start} – ${s.break_end}` : '—'}</td><td>{who(s)}</td><td>{s.seat_code || <em>no seat yet</em>}</td>
            <td className="acts"><button onClick={() => del(`/api/admin/schedules/${s.id}`).then(load).catch(e => setMsg(e.message))}>Delete</button></td>
          </tr>))}
        {!slots.length && <tr><td colSpan="6"><em>No schedules yet.</em></td></tr>}
      </tbody></table>
      <p className="note">A person with no schedule is monitored whenever the camera sees them. Once they have one, they are only monitored inside it, and monitoring pauses during a break and starts again when the break ends. Times follow the server clock (TZ setting).</p>
    </div>
  )
}

const MON = m => !m || m.state === 'free' ? ['Always monitored', 'free'] : m.state === 'on' ? [`Monitored until ${m.until}`, 'on'] : m.state === 'break' ? [`On break until ${m.until}`, 'break'] : ['Off schedule', 'off']

// Who sits at a station right now and what the camera sees. Refreshes by itself.
function SeatPreview({ seat }) {
  const [p, setP] = useState(null), [err, setErr] = useState('')
  useEffect(() => {
    let dead = false; setP(null); setErr('')
    const go = () => get(`/api/admin/seats/${seat.id}/preview`).then(d => !dead && (setP(d), setErr(''))).catch(e => !dead && setErr(e.message))
    go(); const t = setInterval(go, 3000); return () => { dead = true; clearInterval(t) }
  }, [seat.id, seat.user_id])
  if (!seat.available) return null
  const person = p?.person, [label, kind] = MON(p?.monitoring)
  const live = p && p.cam && person && !['break', 'off'].includes(p.monitoring?.state)
  return (
    <div className="preview">
      <h4>Preview</h4>
      {err && <p className="err">{err}</p>}
      {p && !person && <p className="note">Nobody is seated here.</p>}
      {person && <>
        <p className="pname"><strong>{person.name}</strong>{person.email && <span className="muted"> · {person.email}</span>}</p>
        <p><span className={`mon ${kind}`}>{label}</span></p>
        {p.today.length > 0 && <p className="note">Today: {p.today.map(x => `${x.start}–${x.end}${x.break_start ? ` (break ${x.break_start}–${x.break_end})` : ''}`).join(', ')}</p>}
        {p.posture && <p className="note">Posture now: <strong>{p.posture.label ?? p.posture}</strong></p>}
        {p.cam
          ? <div className="cam">{live ? <img key={`${seat.id}-${person.id}-${p.cam}`} src={`/api/live/${p.cam}`} alt={`Camera ${p.cam}`} /> : <div className="paused">{p.monitoring?.state === 'break' ? 'Camera paused during the break' : 'Camera not shown while off schedule'}</div>}</div>
          : <p className="note">Link a camera channel below to see this person here.</p>}
      </>}
    </div>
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
          <SeatPreview seat={seat} />
          <h4>Personal dashboard</h4>
          <div className="field">Camera channel that watches this seat
            <select value={seat.cam ?? ''} onChange={e => change({ cam: e.target.value ? Number(e.target.value) : null })}>
              <option value="">None (nothing is recorded)</option>{Array.from({ length: cams }, (_, i) => <option key={i + 1} value={i + 1}>Channel {i + 1}</option>)}
            </select></div>
          <p className="note">The person in this seat gets their personal dashboard from this camera (open it with a double-click on their row in Users). Each channel can belong to one seat only.</p>
          <Msg text={msg} />
          <p className="note">Click a seat on the plan to select it. Only accounts with the User role can be seated, and each person has one seat; seating them somewhere else moves them.</p>
        </div>)}
    </div>
  )
}
