import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import Tile from './Tile.jsx'
import { ContextMenu, MainMenu } from './Dahua.jsx'
import LoginModal from './LoginModal.jsx'
import Dashboard from './Dashboard.jsx'
import { get, post } from './api.js'

// Home page = view only: the live posture monitoring of every camera, like a CCTV wall.
// Calibrating, recording, training and every setting live in the Admin Dashboard (login needed).
export default function App() {
  const [count, setCount] = useState(1)           // number of CCTV channels the backend reads
  const [view, setView] = useState(null)          // which channels the wall shows: a list like [1, 3], or null = all
  const [fit, setFit] = useState(() => { try { return localStorage.getItem('picFit') || 'fill' } catch { return 'fill' } })   // fill = stretch, contain = keep shape, cover = crop
  const choose = f => { setFit(f); try { localStorage.setItem('picFit', f) } catch {} }
  const [screen, setScreen] = useState(null)      // null = live monitoring, 'menu' = admin dashboard, or a section key
  const [login, setLogin] = useState(false)       // the username/password popup
  const [me, setMe] = useState(false)             // a seated person's own dashboard; the live wall keeps running under it so the readings keep being recorded
  const [ctx, setCtx] = useState(null)            // {x, y} of the open right-click menu

  // Like the Dahua recorder: right-click on the live wall opens the menu, anywhere else it goes back one level
  const onContext = e => {
    if (me || e.target.closest('input, textarea, select')) return
    e.preventDefault()
    if (login) setLogin(false)
    else if (screen) setScreen(screen === 'menu' ? null : 'menu')
    else setCtx({ x: e.clientX, y: e.clientY })
  }
  useEffect(() => {
    const esc = e => { if (e.key !== 'Escape') return; if (login) setLogin(false); else if (ctx) setCtx(null); else if (screen) setScreen(screen === 'menu' ? null : 'menu') }
    const shut = () => setCtx(null)
    addEventListener('keydown', esc); addEventListener('resize', shut)
    return () => { removeEventListener('keydown', esc); removeEventListener('resize', shut) }
  }, [ctx, screen, login, me])

  const openMenu = () => get('/api/auth/status').then(s => s.user?.role === 'admin' ? setScreen('menu') : s.user?.role === 'user' ? setMe(true) : setLogin(true)).catch(() => setLogin(true))
  const logout = () => post('/api/auth/logout').finally(() => { setScreen(null); setMe(false) })
  useEffect(() => { const lost = () => { setScreen(null); setMe(false); setLogin(true) }; addEventListener('auth-lost', lost); return () => removeEventListener('auth-lost', lost) }, [])

  useEffect(() => {
    let stop = false, timer
    const ask = () => fetch('/api/health').then(r => r.json()).then(h => !stop && setCount(h.cameras || 1)).catch(() => { timer = setTimeout(ask, 2000) })
    ask()
    return () => { stop = true; clearTimeout(timer) }
  }, [])

  const max = Math.min(count, 3)
  const all = Array.from({ length: max }, (_, i) => i + 1)
  const shown = view && view.every(n => n <= max) ? view : all
  const same = list => list.length === shown.length && list.every((n, i) => n === shown[i])
  const pick = list => ({ label: list.length === max && max > 1 ? `All channels (${list.join(', ')})` : list.length === 1 ? `Channel ${list[0]}` : `Channels ${list.join(' + ')}`,
    on: same(list), run: () => setView(list.length === max ? null : list) })
  const singles = all.map(n => [n])
  const pairs = all.flatMap((a, i) => all.slice(i + 1).map(b => [a, b])).filter(p => p.length < max)
  const items = [
    { label: 'Log in / My dashboard', run: openMenu }, '-',
    ...(max > 1 ? [pick(all), '-', ...singles.map(pick)] : []),
    ...(pairs.length ? ['-', ...pairs.map(pick)] : []), ...(max > 1 ? ['-'] : []),
    { label: 'Picture: stretch to fill', on: fit === 'fill', run: () => choose('fill') },
    { label: 'Picture: keep shape', on: fit === 'contain', run: () => choose('contain') },
    { label: 'Picture: crop to fill', on: fit === 'cover', run: () => choose('cover') }, '-',
    { label: 'Full screen', run: () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen() },
  ]

  return (
    <main className="wall" onContextMenu={onContext} onClick={() => ctx && setCtx(null)}>
      <div className="topbar"><h1>BackTrack Posture Monitoring</h1><button onClick={openMenu}>Log in</button></div>
      {/* the live wall stops while the dashboard is open, so the cameras are not analysed twice */}
      {!screen && <div className={`wallgrid n${shown.length} pic-${fit}`}>{shown.map(n => <Tile key={n} cam={n} onZoom={max > 1 ? () => setView(shown.length === 1 ? null : [n]) : undefined} />)}</div>}
      {ctx && createPortal(<ContextMenu at={ctx} items={items} close={() => setCtx(null)} />, document.body)}
      {screen && createPortal(<MainMenu section={screen === 'menu' ? null : screen} setSection={setScreen} back={() => setScreen(screen === 'menu' ? null : 'menu')} logout={logout} />, document.body)}
      {login && createPortal(<LoginModal onDone={role => { setLogin(false); role === 'admin' ? setScreen('menu') : setMe(true) }} onClose={() => setLogin(false)} />, document.body)}
      {me && createPortal(<Dashboard logout={logout} />, document.body)}
    </main>
  )
}
