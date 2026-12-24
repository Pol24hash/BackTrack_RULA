// The floor plan of the room: seats 1 to 17. Used to choose a station and to see who sits where.
// Seat positions follow the floor plan: rows A to D hold four seats, row E holds one (seats 1 to 17).
const ROW_Y = [62, 191, 320, 450, 563], COL_X = [38, 113, 188, 263]
export const pos = n => ({ x: COL_X[(n - 1) % 4], y: ROW_Y[Math.floor((n - 1) / 4)] })

export function FloorPlan({ seats, selected, onPick }) {
  const line = '#d4d4d8'
  return (
    <svg viewBox="0 0 412 612" className="plan" role="group" aria-label="Floor plan">
      <rect x="4" y="4" width="404" height="604" fill="none" stroke={line} strokeWidth="2" />
      {[[377, 89, 27, 144], [377, 239, 27, 141], [377, 408, 27, 107]].map((r, i) => <rect key={i} x={r[0]} y={r[1]} width={r[2]} height={r[3]} fill="none" stroke={line} />)}
      {ROW_Y.map((y, i) => <line key={y} x1="4" x2={i === 4 ? 80 : 306} y1={y - 60} y2={y - 60} stroke={line} strokeWidth="2" />)}
      {seats.map(s => {
        const { x, y } = pos(s.id), sel = selected === s.id, taken = s.user_id != null
        const tip = `Seat ${s.id} (${s.code}) – ${!s.available ? 'not available' : taken ? (s.full_name || s.username) : 'free'}`
        return (
          <g key={s.id} className="seat" tabIndex="0" role="button" aria-label={tip} onClick={() => onPick(s.id)} onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && onPick(s.id)}>
            <title>{tip}</title>
            {!s.available ? (
              <>
                <rect x={x - 31} y={y - 54} width="62" height="72" rx="6" fill="#f3f4f6" stroke={sel ? '#0a0a0a' : '#9ca3af'} strokeWidth={sel ? 2 : 1} strokeDasharray="3 2" />
                <text x={x} y={y - 16} textAnchor="middle" fontSize="9" fill="#9ca3af">{s.code}</text>
              </>
            ) : (
              <>
                <rect x={x - 31} y={y - 51} width="62" height="28" rx="3" fill="#fafafa" stroke={line} />
                <rect x={x - 14} y={y - 39} width="28" height="4" rx="2" fill={taken || sel ? '#111' : line} />
                <rect x={x - 25} y={y - 18} width="50" height="37" rx="12" fill={sel ? '#0a0a0a' : taken ? '#d4d4d8' : '#fff'} stroke={line} />
                <text x={x} y={y + 2} textAnchor="middle" fontSize="15" fontWeight="700" fill={sel ? '#fff' : '#111'}>{s.id}</text>
                <text x={x} y={y + 13} textAnchor="middle" fontSize="8" fill={sel ? '#e5e7eb' : '#9ca3af'}>{s.code}</text>
              </>
            )}
          </g>)
      })}
    </svg>
  )
}
