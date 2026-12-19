import { fmtClock, statusClass } from '../lib.js'
import Icon from './Icon.jsx'

// Shared leaderboard table for both Participant Portal and Organizer Control Room.
export default function Leaderboard({ rows, target, highlight, qualifyTop, admin = false, onUnlockDevice }) {
  if (!rows?.length) return <p className="empty">No teams in this round yet.</p>
  return (
    <div className="table-wrap">
      <table className="table table--cards lb">
        <thead>
          <tr>
            <th>#</th>
            <th>Team</th>
            <th>Status</th>
            <th>Solved</th>
            <th>Penalty</th>
            <th title="Time of the team's latest solve plus penalties">{target > 0 ? 'Effective' : 'Time to last solve'}</th>
            {target > 0 && <th title="Order in which teams completed the target">Finished</th>}
            {admin && onUnlockDevice && <th>Device</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.team_id}
              className={`${r.team_id === highlight ? 'is-me' : ''} ${qualifyTop && r.rank <= qualifyTop ? 'is-qualified' : ''}`}
            >
              <td className="lb__rank" data-label="Rank">
                {r.rank <= 3 ? <span className={`medal medal--${r.rank}`}>{r.rank}</span> : r.rank}
              </td>
              <td className="lb__teamcell">
                <div className="lb__team">
                  {r.team_name}{' '}
                  {r.team_code && <code className="tiny">{r.team_code}</code>}
                </div>
                <div className="lb__members">
                  {r.members.map((m, idx) => (
                    <span key={m.id ?? `${m.name}-${idx}`} className="lb__member">
                      {m.name}
                      {admin && m.student_id && <small>{` (${m.student_id})`}</small>}
                    </span>
                  ))}
                </div>
              </td>
              <td data-label="Status">
                <span className={statusClass(r.status || 'Idle')}>{r.status || 'Idle'}</span>
              </td>
              <td className="mono" data-label="Solved">
                <strong>{r.solved}</strong>
                {target > 0 ? <span className="muted">/{target}</span> : null}
                {r.skipped > 0 && <div className="tiny muted">{r.skipped} skipped</div>}
              </td>
              <td className="mono" data-label="Penalty">
                +{r.skip_penalty_s + r.lockout_penalty_s}s
                {(r.skip_penalty_s > 0 || r.lockout_penalty_s > 0) && (
                  <div className="tiny muted">
                    skip {r.skip_penalty_s}s · lock {r.lockout_penalty_s}s
                  </div>
                )}
              </td>
              <td className="mono" data-label="Effective">{fmtClock(r.effective_ms)}</td>
              {target > 0 && (
                <td data-label="Finished">
                  {r.finish_order ? (
                    <span className="finish-badge">
                      <Icon name="flag" size={14} /> #{r.finish_order}
                    </span>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
              )}
              {admin && onUnlockDevice && (
                <td data-label="Device">
                  {r.device_locked ? (
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      title="Unlock team device so they can log in on another station"
                      onClick={() => onUnlockDevice(r)}
                    >
                      <Icon name="unlock" size={14} /> Unlock
                    </button>
                  ) : (
                    <span className="muted tiny">Offline</span>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
