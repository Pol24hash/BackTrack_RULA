import { useEffect, useRef, useState } from 'react'
import useAssessment from './useAssessment.js'
import Overlay from './Overlay.jsx'
import ScorePanel from './ScorePanel.jsx'

const pad = n => String(n).padStart(2, '0')
const stamp = d => `${d.getFullYear()} ${pad(d.getMonth() + 1)} ${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
const level = s => (s <= 2 ? 'good' : s <= 4 ? 'watch' : s <= 6 ? 'soon' : 'now')

// One camera on the monitoring wall: a CCTV-style frame with the live picture, the posture score and a clock.
// Click the frame to show or hide the full score table.
export default function Tile({ cam, onZoom }) {
  const video = useRef(null)
  const { data, status, source } = useAssessment(video, cam, 'view')
  const [open, setOpen] = useState(false), [now, setNow] = useState(new Date())
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(t) }, [])
  const connected = data !== null
  const ar = data?.size ? data.size[0] / data.size[1] : 16 / 9   // the frame takes the camera's own shape, so the picture touches the border
  const combined = data?.combined?.final, final = combined ?? data?.rula?.final
  const message = data?.camera && data.camera !== 'ok' ? data.camera
    : !connected ? status
    : !data?.calibrated ? 'Waiting for an administrator to calibrate this camera' : ''
  return (
    <div className="cell">
      <div className={`frame ${open ? 'open' : ''}`} style={{ '--ar': ar }} onClick={() => setOpen(!open)} onDoubleClick={onZoom} title="Click: score details. Double-click: fill the screen">
        <video ref={video} autoPlay playsInline muted style={{ display: source === 'rtsp' ? 'none' : 'block' }} />
        {data?.image && <img src={data.image} alt={`CCTV${pad(cam)}`} />}
        <Overlay data={data} />
        {['tl', 'tr', 'bl', 'br'].map(c => <i key={c} className={`corner ${c}`} />)}
        <span className="hud t-tl">CCTV{String(cam).padStart(3, '0')}</span>
        {final != null && <span className={`hud t-badge ${level(final)}`}>{combined != null ? 'BOTH CAMERAS' : 'RULA'} {final}</span>}
        {message && <div className="nosig">{message}</div>}
        <span className="hud t-bl">{connected && data?.calibrated ? data.posture || '' : ''}</span>
        <span className="hud t-br">{stamp(now)}</span>
        {open && <div className="detail fit" onClick={e => e.stopPropagation()}><ScorePanel data={data} /></div>}
      </div>
    </div>
  )
}
