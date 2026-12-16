import WristCalc from './WristCalc.jsx'

const level = s => (s <= 2 ? 'good' : s <= 4 ? 'watch' : s <= 6 ? 'soon' : 'now')
const deg = v => (v === null ? 'ASSUMED' : `${v.toFixed(0)}°`)

const Row = ({ name, value, score }) => (
  <tr><td>{name}</td><td>{value}</td><td>{score}</td></tr>
)

export default function ScorePanel({ data }) {
  const r = data?.rula
  return (
    <section>
      <h2>Posture: {data?.posture?.replace('_', ' ') ?? '—'}
        {data?.confidence != null && <small> {(data.confidence * 100).toFixed(0)}%</small>}</h2>
      {data?.combined && (
        <div className={`score ${level(data.combined.final)}`}>
          <strong>{data.combined.final}</strong>
          <span>Both cameras<br />{data.combined.action}</span>
        </div>
      )}
      {r && data?.combined && <p className="note">Below: this camera only.</p>}
      {!r && <p>Calibrate and keep your head, shoulders and at least one arm visible.</p>}
      {r && <>
        <div className={`score ${level(r.final)}`}>
          <strong>{r.final}</strong><span>RULA score<br />{r.action}</span>
        </div>
        <table>
          <thead><tr><th>Part</th><th>Angle</th><th>Score</th></tr></thead>
          <tbody>
            {Object.entries(r.arms).map(([side, a]) => {
              const n = side === 'L' ? 'Left' : 'Right'
              return [
                <Row key={side + 'u'} name={`${n} upper arm`} value={deg(a.ua)} score={a.ua_s} />,
                <Row key={side + 'l'} name={`${n} lower arm`} value={deg(a.la)} score={a.la_s} />,
                <Row key={side + 'w'} name={`${n} wrist`} value={deg(a.wr)} score={a.wr_s} />,
                <Row key={side + 'a'} name={`${n} Table A`} value={side === r.worst ? 'used' : ''} score={a.a} />,
              ]
            })}
            <Row name="Neck" value={deg(r.neck)} score={r.nk_s} />
            <Row name="Trunk" value={deg(r.trunk)} score={r.tr_s} />
            <Row name="Shoulder tilt" value={deg(r.side)} score="" />
            <Row name="Table B" value="" score={r.b} />
          </tbody>
        </table>
        <pre>{`Wrist/arm      = ${r.arms[r.worst].a} + ${r.arm_extra} = ${r.wa}
Neck/trunk/leg = ${r.b} + ${r.body_extra} = ${r.ntl}
Table C (${r.wa}, ${r.ntl}) = ${r.final}`}</pre>
        <WristCalc arms={r.arms} />
      </>}
    </section>
  )
}