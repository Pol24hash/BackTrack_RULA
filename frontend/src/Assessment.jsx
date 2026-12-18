import { useEffect, useState } from 'react'
import CameraPanel from './CameraPanel.jsx'

// Admin only: pick channels, calibrate each camera, record examples and train the ML model.
export default function Assessment() {
  const [count, setCount] = useState(1), [view, setView] = useState('1')   // '1', '2', ..., 'both' or 'all'
  useEffect(() => {
    let stop = false, timer
    const ask = () => fetch('/api/health').then(r => r.json()).then(h => !stop && setCount(h.cameras || 1)).catch(() => { timer = setTimeout(ask, 2000) })
    ask()
    return () => { stop = true; clearTimeout(timer) }
  }, [])
  const shown = view === 'all' && count > 2 ? [1, 2, 3] : view === 'both' && count > 1 ? [1, 2] : [Number(view) <= count ? Number(view) || 1 : 1]
  return (
    <div>
      <p className="note">Calibrate each camera while the person sits upright. The live monitoring page uses this calibration. Only administrators can calibrate, record or train.</p>
      {count > 1 && (
        <div className="tabs">
          {Array.from({ length: count }, (_, i) => (
            <button key={i} className={shown.length === 1 && shown[0] === i + 1 ? 'on' : ''} onClick={() => setView(String(i + 1))}>Channel {i + 1}</button>))}
          <button className={shown.length === 2 ? 'on' : ''} onClick={() => setView('both')}>Channels 1 + 2</button>
          {count > 2 && <button className={shown.length === 3 ? 'on' : ''} onClick={() => setView('all')}>Channels 1 + 2 + 3</button>}
        </div>)}
      <div className={shown.length > 2 ? 'grid2 grid3' : shown.length > 1 ? 'grid2' : ''}>
        {shown.map(n => <CameraPanel key={n} cam={n} title={count > 1 ? `Channel ${n}` : ''} />)}
      </div>
    </div>
  )
}
