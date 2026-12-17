import { useEffect, useRef, useState } from 'react'

const get = async url => {
  const r = await fetch(url), j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.detail || `Error ${r.status}`)
  return j
}
const post = async (url, body) => {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.detail || `Error ${r.status}`)
}

// Shows a DVR setting as an editable table. names = one or more setting names to pick from.
export function ConfigTab({ names }) {
  const [name, setName] = useState(names[0])
  const [rows, setRows] = useState(null), [edit, setEdit] = useState({}), [msg, setMsg] = useState('Loading…')
  const [filter, setFilter] = useState('')
  const load = n => { setRows(null); setEdit({}); setMsg('Loading…')
    get(`/api/dvr/config/${n}`).then(r => { setRows(r); setMsg('') }).catch(e => setMsg(e.message)) }
  useEffect(() => { setName(names[0]) }, [names.join()])
  useEffect(() => load(name), [name])
  const changed = Object.keys(edit).filter(k => edit[k] !== rows?.[k])
  const save = async () => {
    if (name === 'Network' && !confirm('Changing network settings can make the DVR unreachable. Continue?')) return
    setMsg('Saving…')
    try { await post('/api/dvr/config', { name, changes: Object.fromEntries(changed.map(k => [k, edit[k]])), confirm_network: name === 'Network' }); setMsg('Saved'); load(name) }
    catch (e) { setMsg(e.message) }
  }
  return (
    <div className="cfg">
      <div className="row">
        {names.length > 1 && <select value={name} onChange={e => setName(e.target.value)}>{names.map(n => <option key={n}>{n}</option>)}</select>}
        <input placeholder="Filter…" value={filter} onChange={e => setFilter(e.target.value)} style={{ width: 200 }} />
        <button onClick={() => load(name)}>Refresh</button>
        <button disabled={!changed.length} onClick={save}>Save ({changed.length})</button>
        <span className="note">{msg}</span>
      </div>
      {rows && <div className="cfgtable"><table><tbody>
        {Object.entries(rows).filter(([k]) => k.toLowerCase().includes(filter.toLowerCase())).map(([k, v]) => (
          <tr key={k}><td>{k}</td><td><input value={edit[k] ?? v} className={edit[k] !== undefined && edit[k] !== v ? 'dirty' : ''}
            onChange={e => setEdit({ ...edit, [k]: e.target.value })} /></td></tr>))}
      </tbody></table></div>}
    </div>
  )
}

const pad = n => String(n).padStart(2, '0')
const asMs = t => { const m = /(\d+)-(\d+)-(\d+) (\d+):(\d+):(\d+)/.exec(t || ''); return m ? Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5], m[6]) : null }
const fmt = ms => { const d = new Date(ms); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}` }

export function TimeTab() {
  const [offset, setOffset] = useState(null)   // DVR clock minus this computer's clock, in ms
  const [now, setNow] = useState(Date.now()), [msg, setMsg] = useState('')
  const load = () => get('/api/dvr/time').then(r => { const ms = asMs(r.time); if (ms !== null) { setOffset(ms - Date.now()); setMsg('') } }).catch(e => setMsg(e.message))
  useEffect(() => {
    load()
    const tick = setInterval(() => setNow(Date.now()), 1000)   // the clock runs on its own every second
    const sync = setInterval(load, 30000)                      // and is re-checked against the DVR every 30 s
    return () => { clearInterval(tick); clearInterval(sync) }
  }, [])
  const setToComputer = async () => {
    const d = new Date()
    try { await post('/api/dvr/time', { time: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` }); setMsg('DVR time set'); load() }
    catch (e) { setMsg(e.message) }
  }
  return (
    <div>
      <div className="row"><strong className="clock">DVR time: {offset === null ? '…' : fmt(now + offset)}</strong>
        <button onClick={setToComputer}>Set to this computer's time</button><button onClick={load}>Refresh</button><span className="note">{msg}</span></div>
      <ConfigTab names={['NTP', 'Locales']} />
    </div>
  )
}

// Picture settings of one channel: sliders for the values the DVR reports. Names differ between models.
const FIELDS = [
  ['Brightness', ['VideoColor'], /\.Brightness$/i], ['Contrast', ['VideoColor'], /\.Contrast$/i],
  ['Saturation', ['VideoColor'], /\.Saturation$/i], ['Hue', ['VideoColor'], /\.Hue$/i],
  ['Sharpness', ['VideoInSharpness'], /\.Sharpness$/i, /\.Level$/i],
  ['Image enhancement', ['VideoInOptions', 'VideoImageControl', 'VideoColor'], /Enhanc/i],
  ['2D NR (noise reduction)', ['VideoInDenoise'], /2D.*Level|Level.*2D/i, /2D/i],
]
const CONFIGS = ['VideoColor', 'VideoInSharpness', 'VideoInDenoise', 'VideoInOptions', 'VideoImageControl']

export function ImageTab() {
  const [cams, setCams] = useState(3), [ch, setCh] = useState(1)
  const [data, setData] = useState({}), [edit, setEdit] = useState({}), [msg, setMsg] = useState('Loading…'), [all, setAll] = useState(false)
  useEffect(() => { get('/api/health').then(h => h.cameras && setCams(h.cameras)).catch(() => {}) }, [])
  const load = async () => {
    setMsg('Loading…'); setEdit({})
    const out = {}
    await Promise.all(CONFIGS.map(n => get(`/api/dvr/config/${n}`).then(r => { out[n] = r }).catch(() => {})))
    setData(out); setMsg(Object.keys(out).length ? '' : 'The DVR returned no picture settings (is the login working?)')
  }
  useEffect(() => { load() }, [ch])
  const idx = new RegExp(`^[A-Za-z]+\\[${ch - 1}\\]`)   // only this channel's keys: Name[channel]...
  const find = ([label, names, ...tests]) => {
    for (const t of tests) for (const n of names) {
      const k = Object.keys(data[n] || {}).find(k => idx.test(k) && t.test(k)); if (k) return { label, name: n, key: k, value: data[n][k] }
    }
    return { label }
  }
  const fields = FIELDS.map(find)
  const changed = fields.filter(f => f.key && edit[f.key] !== undefined && edit[f.key] !== f.value)
  const save = async () => {
    setMsg('Saving…')
    try {
      for (const n of new Set(changed.map(f => f.name)))
        await post('/api/dvr/config', { name: n, changes: Object.fromEntries(changed.filter(f => f.name === n).map(f => [f.key, edit[f.key]])) })
      setMsg('Saved'); load()
    } catch (e) { setMsg(e.message) }
  }
  const pic = useRef(null), [picErr, setPicErr] = useState(false)
  useEffect(() => { setPicErr(false); const el = pic.current; return () => { if (el) el.src = '' } }, [ch])   // stop the stream when leaving
  return (
    <div>
      <div className="row">{Array.from({ length: cams }, (_, i) => i + 1).map(n =>
        <button key={n} className={n === ch ? 'cur' : ''} onClick={() => setCh(n)}>Channel {n}</button>)}</div>
      <div className="imgtab">
      <div>
      <div className="sliders">
        {fields.map(f => {
          if (!f.key) return <div key={f.label} className="slider missing"><span>{f.label}</span><em>not found on this DVR</em></div>
          const v = edit[f.key] ?? f.value, isBool = /^(true|false)$/i.test(f.value), n = Number(v)
          return (
            <div key={f.label} className="slider"><span>{f.label}</span>
              {isBool ? <input type="checkbox" checked={/^true$/i.test(v)} onChange={e => setEdit({ ...edit, [f.key]: String(e.target.checked) })} />
                : <><input type="range" min="0" max={Math.max(100, n)} value={isNaN(n) ? 0 : n} onChange={e => setEdit({ ...edit, [f.key]: e.target.value })} />
                  <input className={v !== f.value ? 'dirty num' : 'num'} value={v} onChange={e => setEdit({ ...edit, [f.key]: e.target.value })} /></>}
            </div>)
        })}
      </div>
      <div className="row"><button disabled={!changed.length} onClick={save}>Apply ({changed.length})</button>
        <button onClick={load}>Refresh</button><button onClick={() => setAll(!all)}>{all ? 'Hide' : 'Show'} all values</button><span className="note">{msg}</span></div>
      </div>
      <div>
        <img ref={pic} key={ch} className="livepic" src={`/api/live/${ch}`} onError={() => setPicErr(true)} onLoad={() => setPicErr(false)} />
        <p className="note">{picErr ? `No live video for channel ${ch}. Check CAMERA_URL${ch > 1 ? '_' + ch : ''} in .env and the DVR login.` : `Live picture of channel ${ch}, about 1 second behind. A change shows here after you press Apply.`}</p>
      </div>
      </div>
      {all && <ConfigTab names={CONFIGS} />}
    </div>
  )
}

export function SnapshotTab() {
  const [ch, setCh] = useState(1), [k, setK] = useState(0), [err, setErr] = useState('')
  return (
    <div>
      <div className="row">{[1, 2, 3].map(n => <button key={n} className={n === ch ? 'cur' : ''} onClick={() => { setCh(n); setErr('') }}>Channel {n}</button>)}
        <button onClick={() => { setK(k + 1); setErr('') }}>Take snapshot</button><span className="note">{err}</span></div>
      <img className="snap" src={`/api/dvr/snapshot/${ch}?k=${k}`} onError={async e => { try { await get(e.target.src) } catch (x) { setErr(x.message) } }} />
      <ConfigTab names={['Snap']} />
    </div>
  )
}

export function InfoTab() {
  const [d, setD] = useState(null), [err, setErr] = useState('')
  useEffect(() => { get('/api/dvr/info').then(setD).catch(e => setErr(e.message)) }, [])
  return (<div>{err && <p className="note">{err}</p>}{d && <table><tbody>{Object.entries(d).map(([k, v]) => <tr key={k}><td>{k}</td><td>{v}</td></tr>)}</tbody></table>}</div>)
}
