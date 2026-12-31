import { useEffect, useState } from 'react'
import { get, post } from './api.js'
import { FloorPlan } from './FloorPlan.jsx'
import { SchedulePicker, emptyPlan, planBody, planError, allDays } from './SchedulePicker.jsx'

const ROLE = { admin: 'Admin', user: 'User', pt: 'PT' }
const STEPS = ['Details', 'Station', 'Schedule']

// Creating an account is one flow: details, then the seat on the floor plan, then the monitoring dates, times and break.
// Only a person with the User role is monitored, so admins and PT staff stop after step 1.
export default function AddUser({ users, cloud, onClose, onSaved }) {
  const [step, setStep] = useState(0), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const [f, setF] = useState({ username: '', full_name: '', email: '', role: 'user', password: '' })
  const [seats, setSeats] = useState([]), [seat, setSeat] = useState(null), [plan, setPlan] = useState(emptyPlan())
  const monitored = f.role === 'user', last = monitored ? 2 : 0
  const set = k => e => setF({ ...f, [k]: e.target.value })
  useEffect(() => { get('/api/admin/seats').then(setSeats).catch(e => setErr(e.message)) }, [])
  useEffect(() => {   // Escape closes only this popup, not the admin dashboard behind it
    const k = e => { if (e.key === 'Escape') { e.stopImmediatePropagation(); onClose() } }
    window.addEventListener('keydown', k, true); return () => window.removeEventListener('keydown', k, true)
  }, [onClose])

  const detailsError = () => {
    const name = f.username.trim()
    if (!name) return 'Enter a username.'
    if (users.some(u => u.username.toLowerCase() === name.toLowerCase())) return 'That username is already taken.'
    if (f.password.length < 8) return 'The password needs 8 characters or more.'
    return ''
  }
  const picked = seats.find(s => s.id === seat)
  const pick = id => {
    const s = seats.find(x => x.id === id)
    if (!s || !s.available || s.user_id != null) return setErr(!s?.available ? `Seat ${id} is not available.` : `Seat ${id} is already used by ${s.full_name || s.username}.`)
    setErr(''); setSeat(id)
  }
  const next = () => {
    const e = step === 0 ? detailsError() : step === 2 ? planError(plan) : ''
    setErr(e); if (!e) setStep(step + 1)
  }
  const create = async () => {
    const e = step === 0 ? detailsError() : planError(plan)
    if (e) return setErr(e)
    setErr(''); setBusy(true)
    try {
      const body = { username: f.username.trim(), full_name: f.full_name, email: f.email, role: f.role, password: f.password }
      if (monitored) { body.seat_id = seat; body.schedule = plan.days.length ? planBody(plan) : null }
      await post('/api/admin/users', body)
      onSaved('Account created')
    } catch (x) { setErr(x.message); setBusy(false) }
  }
  const submit = e => { e.preventDefault(); step >= last ? create() : next() }

  return (
    <div className="modalback" onClick={onClose} onContextMenu={e => e.stopPropagation()}>
      <form className={`modal ${step ? 'wide' : ''}`} onClick={e => e.stopPropagation()} onSubmit={submit} autoComplete="off">
        <h2>Add user</h2>
        {monitored && <ol className="steps" aria-label="Steps">{STEPS.map((s, i) => <li key={s} className={i === step ? 'cur' : i < step ? 'done' : ''} aria-current={i === step ? 'step' : undefined}><span>{i + 1}</span>{s}</li>)}</ol>}

        {step === 0 && <>
          <label>Username<input value={f.username} onChange={set('username')} autoFocus /></label>
          <label>Full name<input value={f.full_name} onChange={set('full_name')} /></label>
          <label>Email (optional)<input type="email" value={f.email} onChange={set('email')} /></label>
          <label>Role<select value={f.role} onChange={set('role')}>{Object.entries(ROLE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label>Password (8 characters or more)<input type="password" value={f.password} onChange={set('password')} autoComplete="new-password" /></label>
          {cloud?.enabled && <p className="note">This password is also their PWA login password (username {f.username.trim() || '…'}). They have to change it at their first login.</p>}
          {!monitored && <p className="note">Only people with the User role get a station and a monitoring schedule.</p>}
        </>}

        {step === 1 && <div className="stepbody">
          <p className="note">Click the station where <strong>{f.full_name || f.username}</strong> will sit.</p>
          <div className="pickplan">
            {seats.length > 0 && <FloorPlan seats={seats} selected={seat} onPick={pick} />}
            <div className="pickside">
              <div className="legend"><i className="lg free" />Available <i className="lg used" />In use <i className="lg sel" />Chosen <i className="lg off" />Not available</div>
              <p className="chosen">{picked ? <>Station <strong>Seat {picked.id}</strong> ({picked.code})</> : 'No station chosen yet.'}</p>
              {picked && <button type="button" className="linkb" onClick={() => setSeat(null)}>Choose later</button>}
            </div>
          </div>
        </div>}

        {step === 2 && <div className="stepbody">
          <p className="note">When is <strong>{f.full_name || f.username}</strong> monitored{picked ? <> at Seat {picked.id}</> : ''}? Leave the calendar empty to monitor whenever the camera sees them.</p>
          <SchedulePicker plan={plan} onChange={setPlan} />
          {!picked && <p className="note">No station chosen: nothing is recorded until you seat this person in Seat plan.</p>}
        </div>}

        {err && <p className="err" role="alert">{err}</p>}
        <div className="row">
          {step > 0 && <button type="button" onClick={() => { setErr(''); setStep(step - 1) }} disabled={busy}>Back</button>}
          <span className="grow" />
          {step < last
            ? <button type="submit">Next</button>
            : <button type="submit" disabled={busy || (step === 0 && (!f.username || !f.password))}>{busy ? 'Creating…' : step === 2 && !allDays(plan).length ? 'Create without schedule' : 'Create account'}</button>}
          <button type="button" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </div>
  )
}
