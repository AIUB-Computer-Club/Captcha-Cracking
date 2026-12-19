import { useEffect, useRef, useState } from 'react'
import { api } from '../api.js'
import { usePoll, useNow, fmtClock, DIFF_LABEL } from '../lib.js'
import Brand from '../components/Brand.jsx'
import Icon from '../components/Icon.jsx'

function mergePlayState(next, prev) {
  if (!next || !prev) return next
  const out = { ...next }
  if (out.team && !out.team.members && prev.team?.id === out.team.id && prev.team?.members) {
    out.team = { ...out.team, members: prev.team.members }
  }
  if (out.captcha?.unchanged && prev.captcha?.id === out.captcha.id && prev.captcha?.image) {
    out.captcha = {
      ...prev.captcha,
      ...out.captcha,
      prompt: out.captcha.prompt ?? prev.captcha.prompt,
      meta: out.captcha.meta ?? prev.captcha.meta,
      image: prev.captcha.image,
    }
    delete out.captcha.unchanged
  }
  return out
}

export default function Play({ user, onLogout }) {
  const { data: s, error, reload, offset, reconnecting } = usePoll(
    (prev) => {
      const knownCap = prev?.captcha?.id && prev?.captcha?.image && !prev?.captcha?.locked ? prev.captcha.id : 0
      const knownTeam = prev?.team?.id === user.id && prev?.team?.members ? 1 : 0
      return `/play.php?action=state&known_captcha_id=${knownCap}&known_team=${knownTeam}`
    },
    3000,
    {
      cacheKey: user?.id ? `ccp_play_cache_${user.id}` : null,
      transform: mergePlayState,
    },
  )
  const now = useNow(offset)

  // If organizer unlocks/resets this team's device session, sign out cleanly
  useEffect(() => {
    if (error?.status === 401) {
      if (user?.id) localStorage.removeItem(`ccp_play_cache_${user.id}`)
      onLogout()
    }
  }, [error, onLogout, user?.id])

  return (
    <div className="app">
      <header className="topbar">
        <Brand subtitle={s?.team ? `${s.team.name} · ${s.team.team_code}` : `${user.name} · ${user.team_code || ''}`} />
        <div className="topbar__right">
          <button
            className="icon-btn"
            onClick={() => {
              if (window.confirm('Log out? Your team stays bound to this device until an organizer unlocks it.')) onLogout()
            }}
            title="Log out"
            aria-label="Log out"
          >
            <Icon name="logout" />
          </button>
        </div>
      </header>

      <main className="page">
        {reconnecting && (
          <p className="alert alert--warn" role="status">
            Network unstable — reconnecting in the background…
          </p>
        )}
        {error && !s && <p className="alert alert--error">{error.message}</p>}
        {!s ? <div className="loader" /> : <Arena s={s} now={now} reload={reload} />}
      </main>
    </div>
  )
}

function RoundSteps({ rounds, current }) {
  return (
    <ol className="steps">
      {rounds.map((r) => (
        <li key={r.no} className={`step step--${r.status} ${r.no === current ? 'is-current' : ''}`}>
          <span className="step__no">{r.status === 'ended' ? <Icon name="check" size={14} /> : r.no}</span>
          <span className="step__name">
            Round {r.no}
            <small>{DIFF_LABEL[r.difficulty]}</small>
          </span>
        </li>
      ))}
    </ol>
  )
}

function Arena({ s, now, reload }) {
  const r = s.round
  const [feedback, setFeedback] = useState(null)
  const fbTimer = useRef(null)

  useEffect(() => () => clearTimeout(fbTimer.current), [])

  const showFeedback = (fb) => {
    clearTimeout(fbTimer.current)
    setFeedback(fb)
    fbTimer.current = setTimeout(() => setFeedback(null), 2600)
  }

  if (!r) {
    return (
      <Notice icon="clock" title="Waiting for rounds">
        The organizers haven’t configured any rounds yet. Stay tuned!
      </Notice>
    )
  }

  const header = (
    <>
      <RoundSteps rounds={s.rounds} current={r.no} />
      <TeamCard s={s} />
    </>
  )

  if (!s.eligible) {
    return (
      <>
        {header}
        <Notice icon="flag" title={`Your team is not enrolled in Round ${r.no}`}>
          {r.no > 1
            ? 'Only the qualifying teams from the previous round advance. Wait for organizer announcements!'
            : 'Wait for the organizers to enroll teams into Round 1.'}
        </Notice>
      </>
    )
  }

  if (r.status === 'pending') {
    return (
      <>
        {header}
        <Notice icon="clock" title={`Round ${r.no} — ${r.name}`}>
          Your station is connected and ready! The round will appear here automatically the moment organizers start the
          timer.
        </Notice>
        <RulesCard r={r} />
      </>
    )
  }

  const finished = !!s.progress?.finished_at
  const live = r.status === 'live'
  const timeUp = live && r.ends_at - now <= 0

  return (
    <>
      <RoundSteps rounds={s.rounds} current={r.no} />
      <div className="arena">
        <div className="arena__main">
          <div className="timer-bar">
            <div>
              <span className="kicker">
                Round {r.no} · {r.name}
              </span>
              <div className="muted small">
                {DIFF_LABEL[r.difficulty]} {r.progressive ? '· progressive difficulty' : ''} ·{' '}
                {r.target > 0 ? `target ${r.target} captchas` : 'unlimited captchas'}
              </div>
            </div>
            <div className={`timer ${live && r.ends_at - now < 60_000 ? 'timer--low' : ''}`}>
              <Icon name="clock" size={18} />
              {live ? (timeUp ? 'Time’s up' : fmtClock(r.ends_at - now)) : 'Ended'}
            </div>
          </div>

          {feedback && (
            <p className={`alert alert--${feedback.type}`} role="status">
              {feedback.text}
            </p>
          )}

          {timeUp && !finished ? (
            <div className="done-card">
              <Icon name="clock" size={40} />
              <h2>Time’s up!</h2>
              <p>Syncing final results…</p>
            </div>
          ) : live && !finished && s.captcha ? (
            <CaptchaBox key={s.captcha.id} s={s} now={now} reload={reload} onOutcome={showFeedback} />
          ) : live && !finished ? (
            <div className="done-card">
              <div className="loader" />
              <p className="muted">Loading your next captcha…</p>
            </div>
          ) : finished ? (
            <div className="done-card">
              <Icon name="trophy" size={40} />
              <h2>Your team cracked all {r.target} captchas!</h2>
              <p>
                Effective time <strong className="mono">{fmtClock(s.progress.effective_ms)}</strong>.
              </p>
              <p className="muted small">Official standings will be announced by the organizers.</p>
            </div>
          ) : (
            <div className="done-card">
              <Icon name="flag" size={40} />
              <h2>Round {r.no} has ended</h2>
              <p>
                Your team solved <strong>{s.progress.solved}</strong>
                {r.target > 0 ? ` / ${r.target}` : ''} captchas (effective time{' '}
                <strong className="mono">{fmtClock(s.progress.effective_ms)}</strong>).
              </p>
              <p className="muted small">Wait for the organizers to announce qualifiers for the next round.</p>
            </div>
          )}
        </div>

        <aside className="arena__side">
          <TeamProgress s={s} />
          <TeamCard s={s} />
        </aside>
      </div>
    </>
  )
}

function CaptchaBox({ s, now, reload, onOutcome }) {
  const cType = s.captcha.type || 'text'
  const [answer, setAnswer] = useState('')
  const [selectedTiles, setSelectedTiles] = useState([])
  const [dialDeg, setDialDeg] = useState(0)
  const [sliderX, setSliderX] = useState(0)
  const [seqClicks, setSeqClicks] = useState([])
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const [shake, setShake] = useState(false)
  const inputRef = useRef(null)
  const p = s.player
  const lockedLeft = Math.max(0, p.locked_until - now)
  const locked = lockedLeft > 0
  const stepNo = s.captcha.step_no || p.solved + 1
  const gridCols = s.captcha.meta?.cols || 3
  const gridRows = s.captcha.meta?.rows || (cType === 'odd' ? 2 : 3)
  const reqClicks = s.captcha.meta?.requiredClicks || 4
  const isBoxLayout = ['grid', 'odd', 'dial', 'photo', 'slider', 'sequence', 'sum'].includes(cType)

  useEffect(() => {
    if (!locked && (cType === 'text' || cType === 'math')) inputRef.current?.focus()
  }, [locked, cType])

  useEffect(() => {
    if (s.captcha.locked && !locked) reload()
  }, [s.captcha.locked, locked, reload])

  const computedAnswer = () => {
    if (cType === 'grid' || cType === 'photo' || cType === 'sum') return [...selectedTiles].sort((a, b) => a - b).join(',')
    if (cType === 'odd') return selectedTiles.length ? String(selectedTiles[0]) : ''
    if (cType === 'dial') return String(dialDeg)
    if (cType === 'slider') return String(sliderX)
    if (cType === 'sequence') return seqClicks.map((pt) => `${pt.x},${pt.y}`).join(';')
    return answer
  }

  const canSubmit = () => {
    if (locked || busy) return false
    if (cType === 'grid' || cType === 'odd' || cType === 'photo' || cType === 'sum') return selectedTiles.length > 0
    if (cType === 'dial' || cType === 'slider') return true
    if (cType === 'sequence') return seqClicks.length === reqClicks
    return !!answer.trim()
  }

  const act = async (kind) => {
    if (busy || locked) return
    setBusy(true)
    setMsg(null)
    try {
      const payload = kind === 'skip' ? { captcha_id: s.captcha.id } : { captcha_id: s.captcha.id, answer: computedAnswer() }
      const res =
        kind === 'skip'
          ? await api.post('/play.php?action=skip', payload)
          : await api.post('/play.php?action=submit', payload)
      if (res.result === 'correct') {
        onOutcome?.({ type: 'success', text: `Solved! (${res.solved} total)` })
      } else if (res.result === 'skipped') {
        onOutcome?.({ type: 'warn', text: `Skipped (+${res.penalty_s}s penalty & freeze)` })
      } else if (res.result === 'wrong') {
        setMsg({ type: 'error', text: `Incorrect — ${res.max_wrong - res.wrong_streak} tries left before lockout.` })
        setShake(true)
        setTimeout(() => setShake(false), 400)
        setAnswer('')
        setSelectedTiles([])
        setSeqClicks([])
        if (cType === 'text' || cType === 'math') {
          setTimeout(() => inputRef.current?.focus(), 0)
        }
      } else if (res.result === 'locked') {
        setMsg({ type: 'error', text: `Too many wrong answers — team locked out for ${res.lockout_s}s.` })
        setAnswer('')
        setSelectedTiles([])
        setSeqClicks([])
      }
      await reload()
    } catch (e) {
      setMsg({ type: 'error', text: e.message })
      await reload()
    } finally {
      setBusy(false)
    }
  }

  const toggleGridTile = (idx) => {
    if (locked || busy) return
    if (cType === 'odd') {
      setSelectedTiles([idx])
    } else {
      setSelectedTiles((prev) => (prev.includes(idx) ? prev.filter((x) => x !== idx) : [...prev, idx]))
    }
  }

  const handleSeqClick = (e) => {
    if (locked || busy || seqClicks.length >= reqClicks) return
    const rect = e.currentTarget.getBoundingClientRect()
    const w = s.captcha.meta?.w || 360
    const h = s.captcha.meta?.h || 240
    const x = Math.round(((e.clientX - rect.left) / rect.width) * w)
    const y = Math.round(((e.clientY - rect.top) / rect.height) * h)
    setSeqClicks((prev) => [...prev, { x, y }])
  }

  const typeBadge =
    {
      text: 'Text',
      math: 'Visual Math',
      grid: gridCols === 4 ? '4×4 Grid' : '3×3 Grid',
      photo: 'Photo Grid',
      slider: 'Jigsaw Slider',
      sequence: 'Click Order',
      sum: 'Subset Sum',
      odd: 'Odd One Out',
      dial: 'Angle Match',
    }[cType] || 'Challenge'

  return (
    <div className="captcha">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexWrap: 'wrap', gap: 6 }}>
        <span className="pill">
          Captcha #{stepNo}
          {s.round.target > 0 ? ` of ${s.round.target}` : ''} · {typeBadge}
        </span>
        <span className="muted tiny mono">
          {s.captcha.caseSensitive ? 'CASE-SENSITIVE' : cType === 'text' ? 'Case-insensitive' : 'Interactive'}
        </span>
      </div>

      {!locked && s.captcha.prompt && <p style={{ fontWeight: 600, marginBottom: 10, fontSize: '0.98rem' }}>{s.captcha.prompt}</p>}

      <div className={`captcha__img ${isBoxLayout ? 'captcha__img--box' : ''} ${locked ? 'captcha__img--locked' : ''} ${shake ? 'is-shake' : ''}`}>
        {s.captcha.image && !locked ? (
          cType === 'grid' || cType === 'odd' || cType === 'photo' || cType === 'sum' ? (
            <div style={{ position: 'relative', width: '100%' }}>
              <img
                src={s.captcha.image}
                alt={`Captcha ${stepNo}`}
                draggable="false"
                style={{ display: 'block', width: '100%', height: 'auto', borderRadius: 8 }}
              />
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  display: 'grid',
                  gridTemplateColumns: `repeat(${gridCols}, 1fr)`,
                  gridTemplateRows: `repeat(${gridRows}, 1fr)`,
                  gap: 4,
                  padding: 3,
                }}
              >
                {Array.from({ length: gridCols * gridRows }, (_, idx) => {
                  const active = selectedTiles.includes(idx)
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => toggleGridTile(idx)}
                      aria-label={`Tile ${idx + 1}${active ? ' selected' : ''}`}
                      style={{
                        background: active ? 'rgba(253, 199, 19, 0.28)' : 'transparent',
                        border: active ? '3px solid #fdc713' : '1px solid rgba(15, 23, 42, 0.18)',
                        boxShadow: active ? 'inset 0 0 0 1px rgba(0,0,0,0.25)' : 'none',
                        borderRadius: 6,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'flex-start',
                        justifyContent: 'flex-end',
                        padding: 4,
                      }}
                    >
                      {active && (
                        <span
                          style={{
                            background: '#fdc713',
                            color: '#15110a',
                            borderRadius: '50%',
                            width: 22,
                            height: 22,
                            display: 'grid',
                            placeItems: 'center',
                            fontWeight: 800,
                            fontSize: 12,
                          }}
                        >
                          ✓
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>
          ) : cType === 'slider' ? (
            <div className="captcha__slider-stage">
              <img className="captcha__slider-bg" src={s.captcha.image} alt={`Slider ${stepNo}`} draggable="false" />
              {s.captcha.meta?.piece && (
                <img
                  className="captcha__slider-piece"
                  src={s.captcha.meta.piece}
                  alt=""
                  draggable="false"
                  style={{
                    left: `${(sliderX / (s.captcha.meta.w || 360)) * 100}%`,
                    top: `${((s.captcha.meta.pieceY || 40) / (s.captcha.meta.h || 200)) * 100}%`,
                    width: `${((s.captcha.meta.pieceW || 52) / (s.captcha.meta.w || 360)) * 100}%`,
                  }}
                />
              )}
            </div>
          ) : cType === 'sequence' ? (
            <div className="captcha__seq-stage">
              <img
                src={s.captcha.image}
                alt={`Sequence ${stepNo}`}
                draggable="false"
                onClick={handleSeqClick}
                style={{ display: 'block', width: '100%', height: 'auto', borderRadius: 8 }}
              />
              {seqClicks.map((pt, i) => (
                <span
                  key={i}
                  className="captcha__seq-pin"
                  style={{
                    left: `${(pt.x / (s.captcha.meta?.w || 360)) * 100}%`,
                    top: `${(pt.y / (s.captcha.meta?.h || 240)) * 100}%`,
                  }}
                >
                  {i + 1}
                </span>
              ))}
            </div>
          ) : cType === 'dial' ? (
            <div className="captcha__dial-dual">
              {s.captcha.meta?.refImage && (
                <div className="captcha__dial-ref">
                  <span className="tiny mono muted">REFERENCE</span>
                  <img src={s.captcha.meta.refImage} alt="Reference angle" draggable="false" />
                </div>
              )}
              <div className="captcha__dial-wrap">
                <span className="tiny mono" style={{ color: 'var(--yellow)', letterSpacing: '0.1em' }}>
                  {s.captcha.meta?.dialLabel || '▲ TARGET ▲'}
                </span>
                <div className="captcha__dial-frame" style={{ position: 'relative' }}>
                  <img
                    src={s.captcha.image}
                    alt={`Dial ${stepNo}`}
                    draggable="false"
                    style={{
                      width: '100%',
                      height: '100%',
                      transform: `rotate(${dialDeg}deg)`,
                      transition: 'transform 0.08s linear',
                    }}
                  />
                  {s.captcha.meta?.ringImage && (
                    <img
                      src={s.captcha.meta.ringImage}
                      alt=""
                      draggable="false"
                      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
                    />
                  )}
                </div>
              </div>
            </div>
          ) : (
            <img src={s.captcha.image} alt={`Captcha ${stepNo}`} draggable="false" />
          )
        ) : (
          <div className="captcha__ph" />
        )}
        {locked && (
          <div className="captcha__lock" role="status">
            <Icon name="lock" size={30} />
            <span>{p.lock_reason === 'skip' ? 'Skip penalty — hold on' : 'Team locked out'}</span>
            <strong className="mono">{Math.ceil(lockedLeft / 1000)}s</strong>
          </div>
        )}
      </div>

      <div className="captcha__meta">
        <span className="tries" title="Wrong tries on this captcha">
          {Array.from({ length: p.max_wrong }, (_, i) => (
            <i key={i} className={i < p.wrong_streak ? 'is-used' : ''} />
          ))}
          <small>wrong tries</small>
        </span>
        <span className="muted small">
          Solved: {p.solved} · Skipped: {p.skipped}
        </span>
      </div>

      {cType === 'dial' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <input
              type="range"
              min="0"
              max="359"
              value={dialDeg}
              onChange={(e) => setDialDeg(Number(e.target.value))}
              disabled={locked}
              style={{ padding: 0 }}
            />
            <span className="mono small" style={{ minWidth: 44, textAlign: 'right' }}>
              {dialDeg}°
            </span>
          </div>
          <div className="captcha__dial-controls">
            <div className="captcha__dial-btns">
              {[-15, -5, 5, 15].map((delta) => (
                <button
                  key={delta}
                  type="button"
                  className="btn btn--ghost btn--sm"
                  disabled={locked}
                  onClick={() => setDialDeg((d) => (((d + delta) % 360) + 360) % 360)}
                >
                  {delta > 0 ? `+${delta}°` : `${delta}°`}
                </button>
              ))}
            </div>
            <button type="button" className="btn btn--primary" disabled={!canSubmit()} onClick={() => act('submit')}>
              Submit
            </button>
          </div>
        </div>
      ) : cType === 'slider' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <input
              type="range"
              min="0"
              max={s.captcha.meta?.maxX || 308}
              value={sliderX}
              onChange={(e) => setSliderX(Number(e.target.value))}
              disabled={locked}
              style={{ padding: 0 }}
            />
            <span className="mono small" style={{ minWidth: 48, textAlign: 'right' }}>
              {sliderX}px
            </span>
          </div>
          <div className="captcha__dial-controls">
            <div className="captcha__dial-btns">
              {[-5, -1, 1, 5].map((dx) => (
                <button
                  key={dx}
                  type="button"
                  className="btn btn--ghost btn--sm"
                  disabled={locked}
                  onClick={() => setSliderX((x) => Math.max(0, Math.min(s.captcha.meta?.maxX || 308, x + dx)))}
                >
                  {dx > 0 ? `+${dx}` : dx}
                </button>
              ))}
            </div>
            <button type="button" className="btn btn--primary" disabled={!canSubmit()} onClick={() => act('submit')}>
              Submit
            </button>
          </div>
        </div>
      ) : cType === 'sequence' ? (
        <div className="captcha__dial-controls">
          <div className="captcha__dial-btns" style={{ alignItems: 'center' }}>
            <span className="muted small">
              Placed {seqClicks.length} / {reqClicks}
            </span>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              disabled={locked || !seqClicks.length}
              onClick={() => setSeqClicks((prev) => prev.slice(0, -1))}
            >
              Undo
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              disabled={locked || !seqClicks.length}
              onClick={() => setSeqClicks([])}
            >
              Clear
            </button>
          </div>
          <button type="button" className="btn btn--primary" disabled={!canSubmit()} onClick={() => act('submit')}>
            Submit
          </button>
        </div>
      ) : cType === 'grid' || cType === 'odd' || cType === 'photo' || cType === 'sum' ? (
        <div className="captcha__form" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <span className="muted small">
            {locked
              ? 'Locked out — wait for timer'
              : selectedTiles.length
                ? `Selected ${selectedTiles.length} tile${selectedTiles.length === 1 ? '' : 's'}`
                : cType === 'odd'
                  ? 'Tap the outlier tile above'
                  : 'Tap all matching tiles above'}
          </span>
          <button type="button" className="btn btn--primary" disabled={!canSubmit()} onClick={() => act('submit')}>
            Submit
          </button>
        </div>
      ) : (
        <form
          className="captcha__form"
          onSubmit={(e) => {
            e.preventDefault()
            if (canSubmit()) act('submit')
          }}
        >
          <input
            ref={inputRef}
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
            placeholder={
              cType === 'math'
                ? 'Enter the integer result'
                : s.captcha.caseSensitive
                  ? 'Type exact characters (case-sensitive)'
                  : 'Type the characters'
            }
            inputMode={cType === 'math' ? 'numeric' : 'text'}
            aria-label="Captcha answer"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck="false"
            disabled={locked}
          />
          <button className="btn btn--primary" disabled={!canSubmit()}>
            Submit
          </button>
        </form>
      )}

      <div className="captcha__actions">
        {msg && <p className={`alert alert--${msg.type}`}>{msg.text}</p>}
        <button className="btn btn--ghost btn--sm" onClick={() => act('skip')} disabled={locked || busy}>
          <Icon name="skip" size={16} /> Skip ({s.round.skip_penalty_s}s freeze + penalty)
        </button>
      </div>
    </div>
  )
}

function TeamProgress({ s }) {
  const pr = s.progress
  const pct = pr.target > 0 ? Math.min(100, (pr.solved / pr.target) * 100) : 100
  return (
    <div className="card">
      <div className="card__head">
        <h3>Team progress</h3>
        <span className="pill mono">{pr.solved} solved</span>
      </div>
      {pr.target > 0 && (
        <div className="progress">
          <div className="progress__bar" style={{ width: `${pct}%` }} />
        </div>
      )}
      <div className="progress__label mono">
        {pr.target > 0 ? `${pr.solved} / ${pr.target} solved` : `${pr.solved} solved (unlimited)`}
      </div>
      <dl className="kv">
        <div>
          <dt title="Time from round start to your team's latest solve">Elapsed (to last solve)</dt>
          <dd className="mono">{fmtClock(pr.elapsed_ms)}</dd>
        </div>
        <div>
          <dt>Skip penalty</dt>
          <dd className="mono">+{pr.skip_penalty_s}s</dd>
        </div>
        <div>
          <dt>Lockout penalty</dt>
          <dd className="mono">+{pr.lockout_penalty_s}s</dd>
        </div>
        <div className="kv__total">
          <dt>Effective time</dt>
          <dd className="mono">{fmtClock(pr.effective_ms)}</dd>
        </div>
      </dl>
    </div>
  )
}

function TeamCard({ s }) {
  const members = s.team.members || []
  return (
    <div className="card">
      <div className="card__head">
        <div>
          <h3>{s.team.name}</h3>
          <span className="muted tiny mono">{s.team.team_code}</span>
        </div>
        <span className="muted small">
          {members.length} member{members.length === 1 ? '' : 's'}
        </span>
      </div>
      <ul className="members">
        {members.map((m) => (
          <li key={m.id}>
            <span className="avatar">{m.name.slice(0, 1).toUpperCase()}</span>
            <span className="members__name">
              {m.name}
              <small>
                {m.student_id}
                {m.department ? ` · ${m.department}` : ''}
              </small>
            </span>
          </li>
        ))}
        {!members.length && <li className="muted small">No roster members listed</li>}
      </ul>
    </div>
  )
}

function RulesCard({ r }) {
  return (
    <div className="card rules-card">
      <h3>How this round works</h3>
      <ul>
        <li>
          <Icon name="clock" size={16} /> {r.duration_min} minutes ·{' '}
          {r.target > 0 ? (
            <>
              solve <strong>{r.target}</strong> captchas together on this shared device
            </>
          ) : (
            <>
              solve as many unique captchas as possible before time runs out
            </>
          )}
        </li>
        <li>
          <Icon name="monitor" size={16} />{' '}
          {r.progressive
            ? 'Progressive difficulty — each solved captcha advances your team to a tougher challenge'
            : 'Flat difficulty — every captcha is the same level'}
        </li>
        <li>
          <Icon name="skip" size={16} /> Skipping freezes your team for <strong>{r.skip_penalty_s}s</strong> and adds the
          same to your effective time. Wrong answers on a skipped captcha still count toward lockout.
        </li>
        <li>
          <Icon name="lock" size={16} /> {r.max_wrong} wrong answers in a row → <strong>{r.lockout_s}s</strong> lockout
          (also added as penalty)
        </li>
        <li>
          <Icon name="trophy" size={16} /> Ranked by captchas solved, then lowest effective time
        </li>
      </ul>
      <p className="muted small">
        OCR scripts, browser extensions, bots, AI solvers, and logging in from extra devices are strictly prohibited.
      </p>
    </div>
  )
}

function Notice({ icon, title, children }) {
  return (
    <div className="notice">
      <span className="notice__icon">
        <Icon name={icon} size={26} />
      </span>
      <div>
        <h2>{title}</h2>
        <p>{children}</p>
      </div>
    </div>
  )
}
