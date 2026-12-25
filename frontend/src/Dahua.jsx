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
  const key = SECTIONS.some(s => s.key === section) ? section : SECTIONS[0].key
  const sec = SECTIONS.find(s => s.key === key)
  const [tabAt, setTab] = useState(0), [slim, setSlim] = useState(() => { try { return localStorage.getItem('adminSlim') === '1' } catch { return false } })
  useEffect(() => setTab(0), [key])
  const tab = tabAt < sec.tabs.length ? tabAt : 0   // the old tab number can be too big for the new section for one render
  const toggle = () => setSlim(v => { try { localStorage.setItem('adminSlim', v ? '0' : '1') } catch {} return !v })
  const V = sec.tabs[tab][1]
  return (
    <div className="mainmenu">
      <header>
        <button className="burger" onClick={toggle} aria-label={slim ? 'Show the menu names' : 'Hide the menu names'} aria-pressed={slim}><i /><i /><i /></button>
        <strong>Admin Dashboard</strong>
        <span className="hint">Right-click = back to live</span>
        <button onClick={back}>‹ Live</button>
        <button onClick={logout}>Log out</button>
      </header>
      <div className={`adminbody ${slim ? 'slim' : ''}`}>
        <nav className="sidepanel" aria-label="Admin sections">
          {SECTIONS.map((s, i) => {
            const on = s.key === key, many = s.tabs.length > 1
            return (
              <div key={s.key} className={`navgroup ${on ? 'on' : ''}`} style={{ '--i': i }}>
                <button className={`navbtn ${on ? 'cur' : ''}`} title={s.name} aria-current={on ? 'page' : undefined} aria-expanded={many ? on : undefined} onClick={() => setSection(s.key)}>
                  <span className="ico">{s.icon}</span><span className="lbl">{s.name}</span>{many && <span className="chev" aria-hidden="true">›</span>}
                </button>
                {many && <div className="sub"><div>{s.tabs.map(([t], j) => <button key={t} tabIndex={on ? 0 : -1} className={on && j === tab ? 'cur' : ''} onClick={() => setTab(j)}>{t}</button>)}</div></div>}
              </div>)
          })}
        </nav>
        <section className="mainpanel">
          <div className="secpage" key={key + tab}><h2>{sec.tabs[tab][0]}</h2><V /></div>
        </section>
      </div>
    </div>
  )
}
