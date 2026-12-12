const CHECKS = [
  ['arm_repeated', 'Arms/wrists repeated 4+ times a minute'],
  ['body_repeated', 'Neck/trunk repeated 4+ times a minute'],
  ['arm_supported', 'Arm supported'],
  ['back_supported', 'Back supported'],
  ['shoulder_raised', 'Shoulder raised'],
  ['neck_twist', 'Neck twisted'],
  ['trunk_twist', 'Trunk twisted'],
  ['wrist_midline', 'Wrist bent from midline'],
]
const SELECTS = [
  ['wrist_twist', 'Wrist twist', [[1, 'Mid-range'], [2, 'Near end of range']]],
  ['legs', 'Legs and feet', [[1, 'Supported'], [2, 'Not supported']]],
  ['load', 'Force/load', [[0, 'Under 4.4 lb, intermittent'], [1, '4.4-22 lb, intermittent'],
    [2, '4.4-22 lb, static or repeated'], [3, 'Over 22 lb, repeated or shock']]],
]

export default function Settings({ values, onChange, notes }) {
  const set = (key, v) => onChange({ ...values, [key]: v })
  return (
    <div>
      {notes?.length > 0 && <ul className="note">{notes.map(t => <li key={t}>{t}</li>)}</ul>}
      <h2>Task settings</h2>
      <div className="row">
        {CHECKS.map(([key, name]) => (
          <label key={key}><input type="checkbox" checked={!!values[key]}
            onChange={e => set(key, e.target.checked ? 1 : 0)} /> {name}</label>
        ))}
      </div>
      <div className="row">
        {SELECTS.map(([key, name, options]) => (
          <label key={key}>{name} <select value={values[key] ?? options[0][0]}
            onChange={e => set(key, Number(e.target.value))}>
            {options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
          </select></label>
        ))}
      </div>
    </div>
  )
}