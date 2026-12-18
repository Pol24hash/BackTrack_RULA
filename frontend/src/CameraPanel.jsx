import { useEffect, useRef, useState } from 'react'
import useAssessment from './useAssessment.js'
import Overlay from './Overlay.jsx'
import ScorePanel from './ScorePanel.jsx'
import Settings from './Settings.jsx'

const CLASSES = [['upright', 'Upright'], ['leanback', 'Lean back'],
                 ['leaning_sideways', 'Leaning sideways'], ['slouching', 'Slouching']]

export default function CameraPanel({ cam, title, compact, viewer }) {
  const video = useRef(null)
  const { data, status, source, send } = useAssessment(video, cam, viewer ? 'view' : 'admin')
  const [person, setPerson] = useState('p1')
  const [report, setReport] = useState('')
  const [training, setTraining] = useState(false)
  const [settings, setSettings] = useState({})
  const connected = data !== null

  useEffect(() => { if (connected && !viewer) send({ cmd: 'settings', values: settings }) }, [connected, settings, send])

  // a reconnect starts a new session, so resend the participant ID
  useEffect(() => { if (connected && !viewer) send({ cmd: 'person', id: person }) }, [connected, send])

  const train = async () => {
    send({ cmd: 'record', label: null })
    setTraining(true)
    setReport('Training...')
    try {
      const res = await fetch('/api/train', { method: 'POST' })
      const body = await res.json()
      setReport(res.ok ? body.report : body.detail)
    } catch {
      setReport('Training failed. Check: docker compose logs backend')
    }
    setTraining(false)
  }

  const note = data?.camera && data.camera !== 'ok' ? data.camera
    : data?.calibrating != null ? `Calibrating ${(data.calibrating * 100).toFixed(0)}%`
    : data?.recording ? `Recording ${data.recording.replace('_', ' ')}: ${data.saved} frames`
    : data?.calibrated ? 'Calibrated' : connected ? (viewer ? 'Waiting for an administrator to calibrate this camera' : 'Sit upright, then press Calibrate') : status

  return (
    <div className="panel">
      <div>
        {title && <h2 className="camtitle">{title}</h2>}
        <div className="stage">
          <video ref={video} autoPlay playsInline muted
            style={{ display: source === 'rtsp' ? 'none' : 'block' }} />
          {data?.image && <img src={data.image} alt={title || 'CCTV live view'} />}
          <Overlay data={data} />
        </div>
        <p className="note">{note}{data?.ms && !viewer ? ` · analysis ${data.ms} ms · ${data.fps ?? '-'} fps · app delay ${data.delay ?? '-'} ms` : ''}</p>
        {!viewer && <>
        <div className="row">
          <label>Participant <input value={person} maxLength={20}
            onChange={e => { setPerson(e.target.value); send({ cmd: 'person', id: e.target.value }) }} /></label>
          <button onClick={() => send({ cmd: 'calibrate' })} disabled={!connected}>Calibrate</button>
        </div>
        <details className={compact ? 'more' : 'plain'} open={compact ? undefined : true}>
        <summary>Record and settings</summary>
        <div className="row">
          <span>Record:</span>
          {CLASSES.map(([id, name]) => (
            <button key={id} className={data?.recording === id ? 'on' : ''} disabled={!data?.calibrated}
              onClick={() => send({ cmd: 'record', label: id })}>{name}</button>
          ))}
          <button onClick={() => send({ cmd: 'record', label: null })} disabled={!data?.recording}>Stop</button>
          <button onClick={train} disabled={training}>Train MLP</button>
        </div>
        {report && <pre>{report}</pre>}
        <Settings values={settings} onChange={setSettings} notes={data?.rula?.notes} />
        </details>
        </>}
      </div>
      <ScorePanel data={data} />
    </div>
  )
}