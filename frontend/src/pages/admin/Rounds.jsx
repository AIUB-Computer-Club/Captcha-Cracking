import { useEffect, useState } from 'react'
import { api, downloadText } from '../../api.js'
import { usePoll, useNow, fmtClock, DIFF_LABEL } from '../../lib.js'
import Icon from '../../components/Icon.jsx'
import Leaderboard from '../../components/Leaderboard.jsx'
import { useAction } from './useAction.js'

export default function Rounds({ isSuper = true }) {
  const { data: ov, reload: reloadOv } = usePoll('/admin.php?action=overview', 3000)
  const [no, setNo] = useState(1)
  const { busy, run } = useAction(reloadOv)

  useEffect(() => {
    if (ov?.rounds?.length && !ov.rounds.some((r) => r.no === no)) {
      setNo(ov.rounds[0].no)
    }
  }, [ov, no])

  if (!ov) return <div className="loader" />
  const maxRoundNo = Math.max(...ov.rounds.map((r) => r.no))

  const addRound = () =>
    run(
      async () => {
        const created = await api.post('/admin.php?action=round-create', {})
        setNo(created.no)
      },
      { confirm: `Add Round ${maxRoundNo + 1}?` },
    )

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Control room</h1>
          <p className="muted">Configure rounds, launch timers, monitor single-device stations, and advance qualifiers.</p>
        </div>
        {isSuper && (
          <div className="page-head__actions">
            <button className="btn btn--ghost btn--sm" disabled={busy} onClick={addRound}>
              <Icon name="plus" size={16} /> Add round
            </button>
          </div>
        )}
      </div>

      <div className="stats">
        <Stat label="Participants" value={ov.participants} />
        <Stat label="Teams" value={ov.teams} />
        <Stat label="Active devices" value={ov.locked_devices ?? 0} />
        <Stat label="Live round" value={ov.rounds.find((r) => r.status === 'live')?.no ?? '—'} />
      </div>

      {ov.photo_pack && !ov.photo_pack.available && (
        <p className="alert alert--warn">
          Photo pack not installed on the server — Photo Grid captchas are skipped (Mixed rounds use the other types).
          See docs/BACKEND.md → “Photo pack”.
        </p>
      )}

      <div className="round-tabs">
        {ov.rounds.map((r) => (
          <button key={r.no} className={`round-tab ${no === r.no ? 'is-active' : ''}`} onClick={() => setNo(r.no)}>
            <span className={`dot dot--${r.status}`} />
            <span>
              <strong>Round {r.no}</strong>
              <small>
                {r.name} · {DIFF_LABEL[r.difficulty]} · {r.target > 0 ? `${r.target} captchas` : 'Unlimited'} · {r.duration_min}m
              </small>
            </span>
            <span className={`badge badge--${r.status}`}>{r.status}</span>
          </button>
        ))}
      </div>

      {ov.rounds.some((r, i) => r.status !== 'pending' && ov.rounds.slice(0, i).some((p) => p.status === 'pending')) && (
        <p className="alert alert--warn">
          Round order looks inconsistent: a later round has started while an earlier round is still pending. Rounds must
          be run in order — reset the out-of-order round(s) before continuing.
        </p>
      )}

      <RoundPanel
        key={no}
        no={no}
        totalTeams={ov.teams}
        prevStatus={ov.rounds.find((r) => r.no === no - 1)?.status ?? null}
        isSuper={isSuper}
        canDelete={isSuper && ov.rounds.length > 1 && no === maxRoundNo}
        onDeleted={() => {
          setNo(Math.max(1, no - 1))
          reloadOv()
        }}
        onChange={reloadOv}
      />
    </>
  )
}

function Stat({ label, value, warn }) {
  return (
    <div className={`stat ${warn ? 'stat--warn' : ''}`}>
      <span className="stat__value">{value}</span>
      <span className="stat__label">{label}</span>
    </div>
  )
}

function RoundPanel({ no, totalTeams, prevStatus, isSuper, canDelete, onDeleted, onChange }) {
  const { data, reload, offset } = usePoll(`/admin.php?action=round&no=${no}`, 5000)
  const now = useNow(offset)
  const refresh = async () => {
    await reload()
    await onChange()
  }
  const { busy, flash, run } = useAction(refresh)

  if (!data) return <div className="loader" />
  const r = data.round
  const rows = data.leaderboard
  const live = r.status === 'live'
  const finishedCount = rows.filter((x) => x.finished_at).length
  const blockedByPrev = no > 1 && prevStatus && prevStatus !== 'ended'
  const notAllEnrolled = r.status === 'pending' && rows.length > 0 && rows.length < totalTeams

  return (
    <div className="round-panel">
      <div className="card control">
        <div className="control__status">
          <span className="kicker">Round {r.no}</span>
          <h2>{r.name}</h2>
          <div className="control__facts">
            <span>
              <Icon name="clock" size={15} /> {r.duration_min} min
            </span>
            <span>{r.target > 0 ? `Target ${r.target} captchas` : 'Unlimited captchas'}</span>
            {r.target > 0 && <span>~{Math.round((r.duration_min * 60) / Math.max(1, r.target))}s pace</span>}
            <span>
              {DIFF_LABEL[r.difficulty]} {r.progressive ? '(progressive)' : '(flat)'}
            </span>
            <span>
              {rows.length} / {r.max_teams || '∞'} teams
            </span>
            {r.status !== 'pending' && (
              <span>
                <Icon name="flag" size={15} /> {finishedCount} finished
              </span>
            )}
          </div>
        </div>
        <div className="control__timer">
          {live ? (
            <>
              <span className={`timer ${r.ends_at - now < 60_000 ? 'timer--low' : ''}`}>{fmtClock(r.ends_at - now)}</span>
              <small className="muted">remaining</small>
            </>
          ) : r.status === 'ended' ? (
            <span className="badge badge--ended">Ended</span>
          ) : (
            <span className="badge badge--pending">Not started</span>
          )}
        </div>
        <div className="control__actions">
          {r.status === 'pending' && isSuper && (
            <>
              <button
                className="btn btn--ghost btn--sm"
                disabled={busy}
                onClick={() =>
                  run(() => api.post('/admin.php?action=round-qualify', { no }), {
                    confirm:
                      no === 1
                        ? `Enroll teams into Round 1 (up to ${r.max_teams || 'all'} teams)?`
                        : `Replace Round ${no} team list with top qualifiers from Round ${no - 1}?`,
                    success: (o) =>
                      `${o.count} teams enrolled.${o.excluded_empty > 0 ? ` ${o.excluded_empty} team(s) skipped because they have no members.` : ''}`,
                  })
                }
              >
                <Icon name="trophy" size={16} /> {no === 1 ? 'Auto-enroll teams' : `Qualify from Round ${no - 1}`}
              </button>
              <button
                className="btn btn--primary btn--sm"
                disabled={busy || blockedByPrev}
                title={blockedByPrev ? `Round ${no - 1} must be ended first` : undefined}
                onClick={() =>
                  run(() => api.post('/admin.php?action=round-start', { no }), {
                    confirm: `Start Round ${no} now for ${rows.length || 'all'} of ${totalTeams} teams? The ${r.duration_min}-minute timer starts immediately.`,
                    success: 'Round started!',
                  })
                }
              >
                <Icon name="play" size={16} /> Start round
              </button>
              {canDelete && (
                <button
                  className="btn btn--danger btn--sm"
                  disabled={busy}
                  onClick={() =>
                    run(
                      async () => {
                        await api.post('/admin.php?action=round-delete', { no })
                        onDeleted()
                      },
                      { confirm: `Delete Round ${no}?` },
                    )
                  }
                >
                  <Icon name="trash" size={16} />
                </button>
              )}
            </>
          )}
          {live && (
            <>
              <button
                className="btn btn--ghost btn--sm"
                disabled={busy}
                onClick={() =>
                  run(() => api.post('/admin.php?action=round-extend', { no, minutes: 1 }), { success: 'Added 1 minute.' })
                }
              >
                +1 min
              </button>
              <button
                className="btn btn--ghost btn--sm"
                disabled={busy}
                onClick={() =>
                  run(() => api.post('/admin.php?action=round-extend', { no, minutes: 5 }), { success: 'Added 5 minutes.' })
                }
              >
                +5 min
              </button>
              {isSuper && (
                <button
                  className="btn btn--danger btn--sm"
                  disabled={busy}
                  onClick={() =>
                    run(() => api.post('/admin.php?action=round-end', { no }), {
                      confirm: `End Round ${no} immediately?`,
                      success: 'Round ended.',
                    })
                  }
                >
                  <Icon name="stop" size={16} /> End now
                </button>
              )}
            </>
          )}
          {r.status !== 'pending' && (
            <>
              <button
                className="btn btn--ghost btn--sm"
                disabled={busy}
                onClick={() =>
                  run(async () =>
                    downloadText(`round-${no}-results.csv`, await api.get(`/admin.php?action=round-export-csv&no=${no}`)),
                  )
                }
              >
                <Icon name="download" size={16} /> CSV
              </button>
              {isSuper && r.status === 'ended' && (
                <button
                  className="btn btn--ghost btn--sm"
                  disabled={busy}
                  onClick={() =>
                    run(() => api.post('/admin.php?action=round-reset', { no }), {
                      confirm: `Reset Round ${no}? ALL solves, timers, and penalties for Round ${no} will be erased. Teams already enrolled in later rounds are NOT updated — re-run “Qualify” for them afterwards. Download the CSV first if you need the results.`,
                      success: 'Round reset.',
                    })
                  }
                >
                  <Icon name="reset" size={16} /> Reset
                </button>
              )}
            </>
          )}
        </div>
        {blockedByPrev && r.status === 'pending' && (
          <p className="alert alert--warn">Round {no - 1} must be ended before Round {no} can start.</p>
        )}
        {notAllEnrolled && (
          <p className="alert alert--warn">
            Only {rows.length} of {totalTeams} teams are enrolled in this round.
            {r.max_teams > 0 && totalTeams > r.max_teams ? ` The round cap is ${r.max_teams} teams — raise it in Round settings to include everyone.` : ''}
          </p>
        )}
        {flash && <p className={`alert alert--${flash.type}`}>{flash.text}</p>}
      </div>

      <div className="round-grid">
        <div className="card">
          <div className="card__head">
            <h3>{live ? 'Live leaderboard' : r.status === 'ended' ? 'Final standings' : 'Teams in this round'}</h3>
            {r.qualify_top > 0 && r.status !== 'pending' && (
              <span className="muted small">
                Highlighted: top {r.qualify_top}
              </span>
            )}
          </div>
          {r.status === 'pending' ? (
            <EligibleList no={no} maxTeams={r.max_teams} isSuper={isSuper} rows={rows} onChange={reload} />
          ) : (
            <Leaderboard
              rows={rows}
              target={r.target}
              qualifyTop={r.qualify_top}
              admin
              onUnlockDevice={(teamRow) =>
                run(() => api.post('/admin.php?action=team-unlock', { id: teamRow.team_id }), {
                  confirm: `Unlock device session for ${teamRow.team_name} (${teamRow.team_code})?`,
                  success: `${teamRow.team_name} device unlocked.`,
                })
              }
            />
          )}
        </div>

        <div className="stack">
          <ConfigForm r={r} isSuper={isSuper} onSaved={refresh} />
          <CaptchaPreview
            difficulty={r.difficulty}
            target={r.target}
            progressive={r.progressive}
            mode={r.captcha_mode || 'mixed'}
          />
        </div>
      </div>
    </div>
  )
}

function EligibleList({ no, maxTeams, isSuper, rows, onChange }) {
  const [teams, setTeams] = useState(null)
  const { busy, flash, run } = useAction(onChange)
  useEffect(() => {
    api.get('/admin.php?action=teams').then(setTeams)
  }, [rows.length])

  if (!teams) return <div className="loader" />
  if (!teams.length) return <p className="empty">No teams yet — create them on the Teams page.</p>
  const inRound = new Set(rows.map((r) => r.team_id))

  return (
    <>
      <p className="muted small">
        {no === 1
          ? `Tick teams for Round 1 (configured cap: ${maxTeams || 'all'} teams), or press “Auto-enroll teams”.`
          : `Use “Qualify from Round ${no - 1}” to take the top teams automatically, or adjust eligibility below.`}
      </p>
      {flash && <p className={`alert alert--${flash.type}`}>{flash.text}</p>}
      <ul className="check-list">
        {teams.map((t) => (
          <li key={t.id}>
            <label>
              <input
                type="checkbox"
                checked={inRound.has(t.id)}
                disabled={busy || !isSuper}
                onChange={(e) =>
                  run(() =>
                    api.post('/admin.php?action=round-eligible', {
                      no,
                      team_id: t.id,
                      eligible: e.target.checked,
                    }),
                  )
                }
              />
              <strong>
                {t.name} <code className="tiny">{t.team_code}</code>
              </strong>
              <span className="muted small">{t.members.map((m) => m.name).join(', ') || 'no members'}</span>
            </label>
          </li>
        ))}
      </ul>
    </>
  )
}

const FIELDS = [
  ['max_teams', 'Max teams in round'],
  ['target', 'Target captchas (0 = Unlimited)'],
  ['duration_min', 'Duration (min)'],
  ['qualify_top', 'Teams advancing / winners'],
  ['skip_penalty_s', 'Skip penalty (s)'],
  ['max_wrong', 'Wrong tries before lockout'],
  ['lockout_s', 'Lockout (s)'],
]

function ConfigForm({ r, isSuper, onSaved }) {
  const [f, setF] = useState(r)
  const { busy, flash, run } = useAction(onSaved)
  const locked = r.status === 'live' || !isSuper

  useEffect(() => {
    setF(r)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r.no, r.status])

  return (
    <form
      className="card"
      onSubmit={(e) => {
        e.preventDefault()
        run(() => api.post('/admin.php?action=round-update', { ...f, no: r.no }), { success: 'Round settings saved.' })
      }}
    >
      <div className="card__head">
        <h3>Round settings</h3>
        {locked && <span className="muted small">Locked while live</span>}
      </div>
      <fieldset disabled={locked || busy} className="form-grid">
        <label className="field field--wide">
          <span className="field__label">Round name</span>
          <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </label>
        <label className="field field--wide">
          <span className="field__label">Difficulty band</span>
          <select value={f.difficulty} onChange={(e) => setF({ ...f, difficulty: e.target.value })}>
            <option value="easy">Easy — 6→7 safe chars, 3×3 grids, gentle warp (case-insensitive)</option>
            <option value="medium">Medium — 7→8 mixed chars, 4×4 grids, parenthesized math (case-insensitive)</option>
            <option value="hard">Hard — 8→10 confusing chars, symbol algebra, ±4° dial (case-sensitive)</option>
            <option value="very_hard">Very Hard — 9→11 chars, heavy distortion, ±3° dial / ±3px slider (case-sensitive)</option>
            <option value="extreme">Extreme — 10→12 chars, maximum clutter, ±2° dial / ±2px slider (case-sensitive)</option>
          </select>
        </label>
        <label className="field field--wide">
          <span className="field__label">Captcha types</span>
          <select value={f.captcha_mode || 'mixed'} onChange={(e) => setF({ ...f, captcha_mode: e.target.value })}>
            <option value="mixed">Mixed (All 9 types: Text, Grid, Photo, Slider, Math, Sequence, Odd, Sum, Angle)</option>
            <option value="text">Distorted Text only</option>
            <option value="grid">Visual Grid (3×3 / 4×4 compound) only</option>
            <option value="photo">Photo Grid (COCO real photos) only</option>
            <option value="slider">Jigsaw Slider (real photos) only</option>
            <option value="math">Visual Math / Symbol Algebra only</option>
            <option value="sequence">Click-in-Order Sequence only</option>
            <option value="odd">Odd-One-Out (9 / 12 tiles) only</option>
            <option value="sum">Dice / Subset Sum only</option>
            <option value="dial">Angle Match (Dot / Ref / Clock) only</option>
          </select>
        </label>
        <label className="switch field--wide" style={{ margin: '2px 0' }}>
          <input
            type="checkbox"
            checked={Number(f.target) === 0}
            onChange={(e) => setF({ ...f, target: e.target.checked ? 0 : 20 })}
          />
          <span className="small">Unlimited captchas (Time Attack — teams solve until timer ends)</span>
        </label>
        <label className="switch field--wide" style={{ margin: '2px 0' }}>
          <input
            type="checkbox"
            checked={!!f.progressive}
            onChange={(e) => setF({ ...f, progressive: e.target.checked })}
          />
          <span className="small">
            Progressive difficulty (Captcha #2 is harder than #1 up to #{Number(f.target) > 0 ? f.target : 25})
          </span>
        </label>
        {FIELDS.map(([k, label]) => (
          <label key={k} className="field">
            <span className="field__label">{label}</span>
            <input
              type="number"
              min="0"
              value={f[k] ?? ''}
              onChange={(e) => setF({ ...f, [k]: e.target.value })}
            />
          </label>
        ))}
      </fieldset>
      {flash && <p className={`alert alert--${flash.type}`}>{flash.text}</p>}
      <button className="btn btn--primary btn--sm" disabled={locked || busy}>
        Save settings
      </button>
    </form>
  )
}

function CaptchaPreview({ difficulty, target = 15, progressive = true, mode = 'mixed' }) {
  const maxStep = Number(target) > 0 ? Number(target) : 25
  const [step, setStep] = useState(1)
  const [previewMode, setPreviewMode] = useState(mode)
  const [c, setC] = useState(null)

  useEffect(() => {
    setPreviewMode(mode)
  }, [mode])

  useEffect(() => {
    if (step > maxStep) setStep(maxStep)
  }, [maxStep, step])

  const load = (s = step, m = previewMode) =>
    api
      .get(
        `/admin.php?action=captcha-preview&difficulty=${difficulty}&step=${s}&target=${maxStep}&progressive=${progressive ? 1 : 0}&mode=${m}`,
      )
      .then(setC)

  useEffect(() => {
    load(step, previewMode)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [difficulty, step, maxStep, progressive, previewMode])

  return (
    <div className="card">
      <div className="card__head">
        <h3>
          Sample captcha <span className="muted small">(#{step}/{maxStep})</span>
        </h3>
        <button className="btn btn--ghost btn--sm" onClick={() => load(step, previewMode)}>
          <Icon name="reset" size={14} /> New
        </button>
      </div>
      <div className="row-2" style={{ marginBottom: 10 }}>
        <select value={previewMode} onChange={(e) => setPreviewMode(e.target.value)} aria-label="Preview captcha type">
          <option value="mixed">Auto (Step schedule)</option>
          <option value="text">Text</option>
          <option value="grid">Visual Grid</option>
          <option value="photo">Photo Grid</option>
          <option value="slider">Jigsaw Slider</option>
          <option value="math">Math / Algebra</option>
          <option value="sequence">Click Order</option>
          <option value="odd">Odd-One-Out</option>
          <option value="sum">Subset Sum</option>
          <option value="dial">Angle Match</option>
        </select>
        {progressive && maxStep > 1 && (
          <label className="field" style={{ justifyContent: 'center' }}>
            <input
              type="range"
              min="1"
              max={maxStep}
              value={step}
              onChange={(e) => setStep(Number(e.target.value))}
              style={{ padding: 0 }}
              title={`Step ${step} of ${maxStep}`}
            />
          </label>
        )}
      </div>
      {c && (
        <>
          {c.prompt && (
            <p className="small" style={{ marginBottom: 6, fontWeight: 600 }}>
              {c.prompt}
            </p>
          )}
          <div
            className={`captcha__img captcha__img--sm ${['grid', 'odd', 'dial', 'photo', 'slider', 'sequence', 'sum'].includes(c.type) ? 'captcha__img--box' : ''}`}
          >
            {c.type === 'slider' ? (
              <div className="captcha__slider-stage">
                <img className="captcha__slider-bg" src={c.image} alt="Sample slider" />
                {c.meta?.piece && (
                  <img
                    className="captcha__slider-piece"
                    src={c.meta.piece}
                    alt=""
                    style={{
                      left: `${(Number(c.text || 0) / (c.meta.w || 360)) * 100}%`,
                      top: `${((c.meta.pieceY || 40) / (c.meta.h || 200)) * 100}%`,
                      width: `${((c.meta.pieceW || 52) / (c.meta.w || 360)) * 100}%`,
                    }}
                  />
                )}
              </div>
            ) : c.type === 'dial' && (c.meta?.refImage || c.meta?.ringImage) ? (
              <div className="captcha__dial-dual">
                {c.meta?.refImage && (
                  <div className="captcha__dial-ref">
                    <span className="tiny mono muted">REF</span>
                    <img src={c.meta.refImage} alt="Ref" />
                  </div>
                )}
                <div className="captcha__dial-frame" style={{ position: 'relative' }}>
                  <img src={c.image} alt="Sample dial" style={{ width: '100%', height: '100%' }} />
                  {c.meta?.ringImage && (
                    <img
                      src={c.meta.ringImage}
                      alt=""
                      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
                    />
                  )}
                </div>
              </div>
            ) : (
              <img src={c.image} alt="Sample captcha" />
            )}
          </div>
          <p className="muted small">
            Type: <code>{c.type}</code> · Answer: <code>{c.text}</code>{' '}
            {c.caseSensitive ? '· Case-sensitive' : ''}
          </p>
        </>
      )}
    </div>
  )
}
