import { useEffect, useState } from 'react'
import CameraPanel from './CameraPanel.jsx'
import { createPortal } from 'react-dom'
import { ContextMenu, MainMenu } from './Dahua.jsx'

export default function App() {
  const [count, setCount] = useState(1)   // number of CCTV channels the backend reads
  const [view, setView] = useState('all')   // '1', '2', ..., 'both' or 'all'

  const [screen, setScreen] = useState(null)   // null = live view, 'menu' = main menu, or a section key
  const [ctx, setCtx] = useState(null)         // {x, y} of the open right-click menu

  // Like the Dahua recorder: right-click in live view opens the menu, anywhere else it goes back one level
  const onContext = e => {
    if (e.target.closest('input, textarea, select')) return
    e.preventDefault()
    if (screen) setScreen(screen === 'menu' ? null : 'menu')
    else setCtx({ x: e.clientX, y: e.clientY })
  }
  useEffect(() => {
    const esc = e => { if (e.key !== 'Escape') return; if (ctx) setCtx(null); else if (screen) setScreen(screen === 'menu' ? null : 'menu') }
    const shut = () => setCtx(null)
    addEventListener('keydown', esc); addEventListener('resize', shut)
    return () => { removeEventListener('keydown', esc); removeEventListener('resize', shut) }
  }, [ctx, screen])

  useEffect(() => {
    let stop = false, timer
    const ask = () => fetch('/api/health').then(r => r.json())
      .then(h => !stop && setCount(h.cameras || 1))
      .catch(() => { timer = setTimeout(ask, 2000) })
    ask()
    return () => { stop = true; clearTimeout(timer) }
  }, [])

  const shown = view === 'all' && count > 2 ? [1, 2, 3] : view === 'both' && count > 1 ? [1, 2] : [Number(view) <= count ? Number(view) || 1 : 1]

  const items = [
    { label: 'Main Menu', run: () => setScreen('menu') }, '-',
    ...Array.from({ length: count }, (_, i) => ({ label: `Channel ${i + 1}`, on: shown.length === 1 && shown[0] === i + 1, run: () => setView(String(i + 1)) })),
    ...(count > 1 ? [{ label: 'Channels 1 + 2', on: shown.length === 2, run: () => setView('both') }] : []),
    ...(count > 2 ? [{ label: 'All channels (1 + 2 + 3)', on: shown.length === 3, run: () => setView('all') }] : []), '-',
    { label: 'Full screen', run: () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen() },
  ]

  return (
    <main className={shown.length > 2 ? 'fit' : ''} onContextMenu={onContext} onClick={() => ctx && setCtx(null)}>
      <h1>BackTrack Posture Assessment</h1>
      {count > 1 && (
        <div className="tabs">
          {Array.from({ length: count }, (_, i) => (
            <button key={i} className={shown.length === 1 && shown[0] === i + 1 ? 'on' : ''}
              onClick={() => setView(String(i + 1))}>Channel {i + 1}</button>
          ))}
          <button className={shown.length === 2 ? 'on' : ''} onClick={() => setView('both')}>Channels 1 + 2</button>
          {count > 2 && <button className={shown.length === 3 ? 'on' : ''} onClick={() => setView('all')}>Channels 1 + 2 + 3</button>}
        </div>
      )}
      <div className={shown.length > 2 ? 'grid2 grid3' : shown.length > 1 ? 'grid2' : ''}>
        {shown.map(n => <CameraPanel key={n} cam={n} compact={shown.length > 2} title={count > 1 ? `Channel ${n}` : ''} />)}
      </div>
      {ctx && createPortal(<ContextMenu at={ctx} items={items} close={() => setCtx(null)} />, document.body)}
      {screen && createPortal(<MainMenu section={screen === 'menu' ? null : screen} setSection={setScreen} back={() => setScreen(screen === 'menu' ? null : 'menu')} />, document.body)}
    </main>
  )
}