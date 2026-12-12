import { useEffect, useRef } from 'react'

const BONES = [[5,6],[5,7],[7,9],[6,8],[8,10],[5,11],[6,12],[11,12]]
const HAND = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[0,9],[9,10],[10,11],[11,12],
              [0,13],[13,14],[14,15],[15,16],[0,17],[17,18],[18,19],[19,20]]

export default function Overlay({ data }) {
  const ref = useRef(null)

  useEffect(() => {
    const cv = ref.current, g = cv.getContext('2d')
    if (!data?.size) return g.clearRect(0, 0, cv.width, cv.height)
    cv.width = data.size[0]
    cv.height = data.size[1]
    const line = (a, b, color) => {
      if (!a || !b) return
      g.strokeStyle = color; g.lineWidth = 3
      g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.stroke()
    }
    const dot = (p, color, r) => {
      if (!p) return
      g.fillStyle = color
      g.beginPath(); g.arc(p[0], p[1], r, 0, Math.PI * 2); g.fill()
    }
    const text = (t, p) => {
      g.font = '600 20px system-ui'; g.lineWidth = 4
      g.strokeStyle = '#000'; g.strokeText(t, p[0] + 8, p[1] - 8)
      g.fillStyle = '#fff'; g.fillText(t, p[0] + 8, p[1] - 8)
    }
    const pts = data.points
    BONES.forEach(([a, b]) => line(pts[a], pts[b], '#22c55e'))
    pts.forEach(p => dot(p, '#facc15', 6))
        // stickman neck: middle of the shoulders -> middle of the head
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
    const neck = pts[5] && pts[6] ? mid(pts[5], pts[6]) : null
    const head = pts[3] && pts[4] ? mid(pts[3], pts[4]) : pts[3] || pts[4] || pts[0]
    line(neck, head, '#22c55e')
    line(head, pts[0], '#22c55e')
    dot(neck, '#f97316', 7)
    dot(head, '#f97316', 7)
    Object.values(data.hands).forEach(h => {
      HAND.forEach(([a, b]) => line(h[a], h[b], '#38bdf8'))
      h.forEach(p => dot(p, '#e879f9', 3))
    })
    Object.entries(data.rula?.arms ?? {}).forEach(([side, a]) => {
      const [elbow, wrist] = side === 'L' ? [7, 9] : [8, 10]
      const h = data.hands[side]
      if (h && a.calc) {
        // dashed = straight wrist (forearm extended), pink = actual hand direction
        const k = a.calc.len_h / a.calc.len_f
        g.setLineDash([8, 6])
        line(h[0], [h[0][0] + a.calc.forearm[0] * k, h[0][1] + a.calc.forearm[1] * k], '#fff')
        g.setLineDash([])
        line(h[0], h[9], '#f472b6')
      }
      if (pts[elbow]) text(`${side} elbow ${a.la.toFixed(0)}°`, pts[elbow])
      if (pts[wrist] && a.wr !== null) text(`wrist ${a.wr.toFixed(0)}°`, pts[wrist])
    })
  }, [data])

  return <canvas ref={ref} />
}