import { useCallback, useEffect, useRef, useState } from 'react'

/* Connects to the backend. The backend decides the mode:
   "rtsp"    - it reads the CCTV stream and sends back frames and results
   "browser" - this page opens the webcam and sends frames to it */
export default function useAssessment(videoRef, cam = 1, mode_ = 'view') {
  const [data, setData] = useState(null)
  const [status, setStatus] = useState('Connecting to the backend...')
  const [source, setSource] = useState(null)
  const sock = useRef(null)

  useEffect(() => {
    let stream, timer, mode = null, stopped = false
    const grab = document.createElement('canvas')
    const waiting = 'Waiting for the backend (first start downloads the models)...'

    const sendFrame = () => {
      const v = videoRef.current, ws = sock.current
      if (stopped || ws?.readyState !== WebSocket.OPEN) return
      if (!v?.videoWidth) { timer = setTimeout(sendFrame, 100); return }
      const k = Math.min(1, 960 / v.videoWidth)   // smaller frames are faster
      grab.width = Math.round(v.videoWidth * k)
      grab.height = Math.round(v.videoHeight * k)
      grab.getContext('2d').drawImage(v, 0, 0, grab.width, grab.height)
      grab.toBlob(b => b && ws.readyState === WebSocket.OPEN && ws.send(b), 'image/jpeg', 0.8)
    }

    const connect = () => {
      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?cam=${cam}&mode=${mode_}`)
      sock.current = ws
      ws.onopen = () => { setStatus('Connected'); if (mode === 'browser') sendFrame() }
      ws.onmessage = e => {
        setData(JSON.parse(e.data))
        if (mode === 'browser') timer = setTimeout(sendFrame, 30)
        else requestAnimationFrame(() => {   // tell the backend this picture is on screen
          if (ws.readyState === WebSocket.OPEN) ws.send('{"cmd":"ack"}')
        })
      }
      ws.onclose = e => {
        if (stopped) return
        if (e.code === 4401) { stopped = true; window.dispatchEvent(new Event('auth-lost')); return }   // login ended
        setData(null)
        setStatus(waiting)
        timer = setTimeout(connect, 2000)
      }
    }

    const start = async () => {
      try {
        const res = await fetch('/api/health')
        if (!res.ok) throw new Error('not ready')
        mode = (await res.json()).source
      } catch {
        if (!stopped) { setStatus(waiting); timer = setTimeout(start, 2000) }
        return
      }
      if (stopped) return
      setSource(mode)
      if (mode === 'rtsp') return connect()
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 } })
        if (stopped) return s.getTracks().forEach(t => t.stop())
        stream = s
        videoRef.current.srcObject = s
        connect()
      } catch (e) {
        setStatus(`Camera error: ${e.message}. Close other camera apps and allow access.`)
      }
    }
    start()

    return () => {
      stopped = true
      clearTimeout(timer)
      sock.current?.close()
      stream?.getTracks().forEach(t => t.stop())
    }
  }, [videoRef, cam])

  const send = useCallback(msg => {
    if (sock.current?.readyState === WebSocket.OPEN) sock.current.send(JSON.stringify(msg))
  }, [])

  return { data, status, source, send }
}