const n = v => v.toFixed(1)

export default function WristCalc({ arms }) {
  return Object.entries(arms).map(([side, a]) => {
    const c = a.calc
    const name = side === 'L' ? 'Left' : 'Right'
    if (!c) return (
      <div key={side}>
        <h3>{name} wrist calculation</h3>
        <p>Hand not detected, so score {a.wr_s} is ASSUMED, not measured.</p>
      </div>
    )
    const rule = a.wr <= c.tol ? `0° to ${c.tol}° (neutral) = +1`
      : a.wr <= 15 ? `above ${c.tol}° up to 15° = +2` : 'above 15° = +3'
    return (
      <div key={side}>
        <h3>{name} wrist calculation</h3>
        <pre>{`F (elbow→wrist)   = (${n(c.forearm[0])}, ${n(c.forearm[1])})
H (wrist→knuckle) = (${n(c.hand[0])}, ${n(c.hand[1])})
F · H = ${n(c.dot)}
|F| = ${n(c.len_f)}   |H| = ${n(c.len_h)}
angle = arccos(F·H / (|F|×|H|))
      = ${n(a.wr)}°
rule:  ${rule}
bent from midline (manual): +${c.midline}
wrist score = ${a.wr_s}
wrist twist (manual) = ${c.twist}`}</pre>
      </div>
    )
  })
}