import { useEffect, useRef, useState } from 'react'
import { get, post } from './api.js'

// Asks for the administrator's username and password. On the very first run it creates the first administrator instead.
export default function LoginModal({ onDone, onClose }) {
  const [first, setFirst] = useState(null), [user, setUser] = useState(''), [pw, setPw] = useState(''), [pw2, setPw2] = useState('')
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false), box = useRef(null)
  useEffect(() => { get('/api/auth/status').then(s => setFirst(s.setup_needed)).catch(e => setErr(e.message)) }, [])
  useEffect(() => { box.current?.querySelector('input')?.focus() }, [first])
  const submit = async e => {
    e.preventDefault(); setErr('')
    if (first && pw !== pw2) return setErr('The two passwords are not the same')
    setBusy(true)
    try { const r = await post(first ? '/api/auth/setup' : '/api/auth/login', { username: user.trim(), password: pw }); onDone(r.role) }
    catch (x) { setErr(x.message); setPw(''); setPw2('') }
    setBusy(false)
  }
  return (
    <div className="modalback" onClick={onClose}>
      <form className="modal" ref={box} onClick={e => e.stopPropagation()} onSubmit={submit} autoComplete="off">
        <h2>{first ? 'Create the first administrator' : 'Log in'}</h2>
        <p className="note">{first ? 'No accounts exist yet. This account will be able to create all the others.' : 'Administrators open the Admin Dashboard. People with a station open their own dashboard.'}</p>
        <label>Username<input value={user} onChange={e => setUser(e.target.value)} autoComplete="username" /></label>
        <label>Password<input type="password" value={pw} onChange={e => setPw(e.target.value)} autoComplete={first ? 'new-password' : 'current-password'} /></label>
        {first && <label>Repeat password (8 characters or more)<input type="password" value={pw2} onChange={e => setPw2(e.target.value)} autoComplete="new-password" /></label>}
        {err && <p className="err">{err}</p>}
        <div className="row"><button type="submit" disabled={busy || first === null || !user || !pw}>{first ? 'Create account' : 'Log in'}</button>
          <button type="button" onClick={onClose}>Cancel</button></div>
      </form>
    </div>
  )
}
