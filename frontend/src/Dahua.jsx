import { useEffect, useRef, useState } from 'react'
import Assessment from './Assessment.jsx'
import { ScheduleTab, SeatsTab, UsersTab } from './AdminTabs.jsx'
import { ConfigTab, ImageTab, InfoTab, SnapshotTab, TimeTab } from './DvrTabs.jsx'

// Sections follow the layout of the Dahua XVR web menu. Setting names can differ between DVR models.
const cfg = (...names) => () => <ConfigTab names={names} />
export const SECTIONS = [
  { key: 'posture', icon: '🧍', name: 'Posture Assessment', tabs: [['Calibrate & train', Assessment]] },
  { key: 'users', icon: '👥', name: 'Users', tabs: [['Accounts', UsersTab]] },
  { key: 'schedule', icon: '🗓️', name: 'Schedule', tabs: [['Monitoring schedule', ScheduleTab]] },
  { key: 'seats', icon: '🪑', name: 'Seat plan', tabs: [['Floor plan', SeatsTab]] },
  { key: 'camera', icon: '🎥', name: 'Camera', tabs: [
    ['Encode (audio/video)', cfg('Encode')], ['Image (per channel)', ImageTab], ['Snapshot', SnapshotTab], ['Overlay', cfg('VideoWidget')]] },
  { key: 'network', icon: '🌐', name: 'Network', tabs: [
    ['TCP/IP (IP address)', cfg('Network')], ['Basic services', cfg('RTSP', 'Onvif', 'SSHD', 'Telnet')]] },
  { key: 'storage', icon: '💾', name: 'Storage', tabs: [['Record', cfg('Record')], ['Schedule', cfg('RecordMode')]] },
  { key: 'system', icon: '⚙️', name: 'System', tabs: [
    ['General (basic)', cfg('General')], ['Date & Time', TimeTab], ['Holiday', cfg('Holiday')]] },
  { key: 'info', icon: 'ℹ️', name: 'Info', tabs: [['Version', InfoTab]] },
]

export function ContextMenu({ at, items, close }) {
  const ref = useRef(null)
  const [pos, setPos] = useState(at)
  useEffect(() => {   // keep the menu inside the window
    const r = ref.current.getBoundingClientRect()
    setPos({ x: Math.min(at.x, innerWidth - r.width - 4), y: Math.min(at.y, innerHeight - r.height - 4) })
  }, [at])
  return (
    <div className="ctx" ref={ref} style={{ left: pos.x, top: pos.y }} onClick={e => e.stopPropagation()}>
      {items.map((it, i) => it === '-' ? <hr key={i} /> : (
        <button key={i} className={it.on ? 'cur' : ''} onClick={() => { close(); it.run() }}>{it.label}</button>
      ))}
    </div>
  )
}

export function MainMenu({ section, setSection, back, logout }) {
  const sec = SECTIONS.find(s => s.key === section)
  const [tab, setTab] = useState(0)
  useEffect(() => setTab(0), [section])
  return (
    <div className="mainmenu">
      <header>
        <button onClick={back}>{sec ? '‹ Back' : '‹ Live'}</button>
        <strong>{sec ? `Admin Dashboard › ${sec.name}` : 'Admin Dashboard'}</strong>
        <span className="hint">Right-click = back</span>
        <button onClick={logout}>Log out</button>
      </header>
      {!sec ? (
        <div className="tiles">
          {SECTIONS.map(s => <button key={s.key} onClick={() => setSection(s.key)}><span>{s.icon}</span>{s.name}</button>)}
        </div>
      ) : (
        <div className="secbody">
          <nav>{sec.tabs.map(([t], i) => <button key={t} className={i === tab ? 'cur' : ''} onClick={() => setTab(i)}>{t}</button>)}</nav>
          <div className="secpage"><h2>{sec.tabs[tab][0]}</h2>{(() => { const V = sec.tabs[tab][1]; return <V key={sec.key + tab} /> })()}</div>
        </div>
      )}
    </div>
  )
}
