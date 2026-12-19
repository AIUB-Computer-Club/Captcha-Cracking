// Local preview competition engine mirroring backend/private/game.php.
import { nextId } from './store.js'
import { hashPassword } from './sha256.js'
import { CAPTCHA_MODES, generateCaptcha, verifyCaptchaSubmission } from './captcha.js'

export class GameError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}

const now = () => Date.now()

export const getRound = (db, no) => db.rounds.find((r) => r.no === no)
const liveRound = (db) => db.rounds.find((r) => r.status === 'live')
export const anyRoundLive = (db) => !!liveRound(db)
export const roundTeamIds = (db, no) => db.round_teams.filter((x) => x.round_no === no).map((x) => x.team_id)
const teamRow = (db, no, teamId) => db.round_teams.find((x) => x.round_no === no && x.team_id === teamId)

export function tickRounds(db) {
  const t = now()
  for (const r of db.rounds) if (r.status === 'live' && r.ends_at <= t) closeRound(db, r, r.ends_at)
}

function closeRound(db, r, at) {
  r.status = 'ended'
  r.ended_at = at
  for (const c of db.captchas)
    if (c.round_no === r.no && c.status === 'active') {
      c.status = 'void'
      c.resolved_at = at
    }
}

const NUM_FIELDS = ['stages_per_captcha', 'duration_min', 'target', 'max_teams', 'skip_penalty_s', 'max_wrong', 'lockout_s', 'qualify_top']

export function createRound(db, cfg = {}) {
  const nextNo = db.rounds.length ? Math.max(...db.rounds.map((r) => r.no)) + 1 : 1
  if (nextNo > 20) throw new GameError('Maximum of 20 rounds reached')
  const diff = ['easy', 'medium', 'hard'].includes(cfg.difficulty) ? cfg.difficulty : 'hard'
  const r = {
    no: nextNo,
    name: String(cfg.name || `Round ${nextNo}`).trim() || `Round ${nextNo}`,
    difficulty: diff,
    progressive: cfg.progressive !== undefined ? !!cfg.progressive : true,
    captcha_mode: CAPTCHA_MODES.includes(cfg.captcha_mode) ? cfg.captcha_mode : 'mixed',
    stages_per_captcha: Math.max(1, Math.min(5, Number(cfg.stages_per_captcha) || (diff === 'easy' ? 1 : 2))),
    duration_min: Math.max(1, Number(cfg.duration_min) || 25),
    target: Math.max(1, Number(cfg.target) || 15),
    max_teams: Math.max(0, Number(cfg.max_teams ?? 0)),
    skip_penalty_s: Math.max(0, Number(cfg.skip_penalty_s ?? 25)),
    max_wrong: Math.max(1, Number(cfg.max_wrong) || 4),
    lockout_s: Math.max(0, Number(cfg.lockout_s ?? 30)),
    qualify_top: Math.max(0, Number(cfg.qualify_top ?? 10)),
    status: 'pending',
    started_at: null,
    ends_at: null,
    ended_at: null,
  }
  db.rounds.push(r)
  return r
}

export function deleteRound(db, no) {
  const r = getRound(db, no)
  if (!r) throw new GameError('Round not found', 404)
  if (r.status === 'live') throw new GameError('Cannot delete a live round')
  if (db.rounds.length <= 1) throw new GameError('At least one round must exist')
  const maxNo = Math.max(...db.rounds.map((x) => x.no))
  if (no !== maxNo) throw new GameError('Only the last round can be deleted')
  db.rounds = db.rounds.filter((x) => x.no !== no)
  db.round_teams = db.round_teams.filter((x) => x.round_no !== no)
  db.captchas = db.captchas.filter((x) => x.round_no !== no)
}

export function updateRoundConfig(db, no, cfg) {
  const r = getRound(db, no)
  if (!r) throw new GameError('Round not found', 404)
  if (r.status === 'live') throw new GameError('Cannot change settings while the round is live')
  const next = { ...r }
  for (const f of ['name', 'difficulty', ...NUM_FIELDS]) if (cfg[f] !== undefined && cfg[f] !== '') next[f] = cfg[f]
  if (cfg.progressive !== undefined) next.progressive = !!cfg.progressive
  if (cfg.captcha_mode !== undefined && !CAPTCHA_MODES.includes(cfg.captcha_mode)) throw new GameError('Invalid captcha mode')
  if (!['easy', 'medium', 'hard'].includes(next.difficulty)) throw new GameError('Invalid difficulty')
  next.name = String(next.name).trim()
  if (!next.name) throw new GameError('Round name is required')
  for (const f of NUM_FIELDS) {
    next[f] = Number(next[f])
    if (!Number.isInteger(next[f]) || next[f] < 0) throw new GameError(`Invalid value for ${f}`)
  }
  if (next.stages_per_captcha < 1 || next.stages_per_captcha > 5)
    throw new GameError('Stages per captcha must be between 1 and 5')
  if (next.duration_min < 1 || next.target < 1 || next.max_wrong < 1)
    throw new GameError('Duration, target, and max wrong tries must be at least 1')
  Object.assign(r, next)
  return r
}

const emptyRoundTeam = (round_no, team_id) => ({
  round_no,
  team_id,
  solved: 0,
  skipped: 0,
  wrong: 0,
  lockouts: 0,
  locked_until: 0,
  skip_penalty_s: 0,
  lockout_penalty_s: 0,
  last_action: null,
  last_action_at: null,
  last_solved_at: null,
  finished_at: null,
})

export function setEligible(db, no, teamId, eligible) {
  const r = getRound(db, no)
  if (!r) throw new GameError('Round not found', 404)
  if (r.status !== 'pending') throw new GameError('Eligibility can only change before the round starts')
  const exists = teamRow(db, no, teamId)
  if (eligible && !exists) db.round_teams.push(emptyRoundTeam(no, teamId))
  if (!eligible) db.round_teams = db.round_teams.filter((x) => !(x.round_no === no && x.team_id === teamId))
}

export function qualifyTeams(db, no, info = {}) {
  info.excluded_empty = 0
  const r = getRound(db, no)
  if (!r) throw new GameError('Round not found', 404)
  if (r.status !== 'pending') throw new GameError('Round already started')
  let ids
  if (no === 1) {
    ids = [...new Set(db.participants.filter((p) => p.team_id).map((p) => p.team_id))]
    if (!ids.length) ids = db.teams.map((t) => t.id)
    else info.excluded_empty = db.teams.length - ids.length
    if (r.max_teams > 0) ids = ids.slice(0, r.max_teams)
  } else {
    const prev = getRound(db, no - 1)
    if (prev.status !== 'ended') throw new GameError(`Round ${no - 1} has not ended yet`)
    let limit = r.max_teams > 0 ? r.max_teams : prev.qualify_top > 0 ? prev.qualify_top : 9999
    if (prev.qualify_top > 0 && r.max_teams > 0) limit = Math.min(prev.qualify_top, r.max_teams)
    ids = leaderboard(db, no - 1, true)
      .slice(0, limit)
      .map((x) => x.team_id)
  }
  db.round_teams = db.round_teams.filter((x) => x.round_no !== no)
  for (const id of ids) db.round_teams.push(emptyRoundTeam(no, id))
  return ids.length
}

export function startRound(db, no) {
  const r = getRound(db, no)
  if (!r) throw new GameError('Round not found', 404)
  if (r.status !== 'pending') throw new GameError('Round already started — reset it first')
  const live = liveRound(db)
  if (live) throw new GameError(`Round ${live.no} is still live`)
  const prevRound = no > 1 ? getRound(db, no - 1) : null
  if (prevRound && prevRound.status !== 'ended')
    throw new GameError(`Round ${no - 1} must be ended before Round ${no} can start.`)
  if (!roundTeamIds(db, no).length) {
    if (no === 1) qualifyTeams(db, 1)
    if (!roundTeamIds(db, no).length) throw new GameError('No teams are enrolled in this round')
  }
  const t = now()
  Object.assign(r, { status: 'live', started_at: t, ends_at: t + r.duration_min * 60_000, ended_at: null })
}

export function endRound(db, no) {
  const r = getRound(db, no)
  if (r?.status !== 'live') throw new GameError('Round is not live')
  closeRound(db, r, now())
}

export function extendRound(db, no, minutes) {
  const r = getRound(db, no)
  if (r?.status !== 'live') throw new GameError('Round is not live')
  const m = Number(minutes)
  if (!Number.isFinite(m) || m === 0) throw new GameError('Invalid minutes')
  r.ends_at = Math.max(now() + 5000, r.ends_at + m * 60_000)
}

export function resetRound(db, no) {
  const r = getRound(db, no)
  if (!r) throw new GameError('Round not found', 404)
  if (r.status === 'live') throw new GameError('End the round before resetting it.')
  db.captchas = db.captchas.filter((c) => c.round_no !== no)
  for (const rt of db.round_teams) if (rt.round_no === no) Object.assign(rt, emptyRoundTeam(no, rt.team_id))
  Object.assign(r, { status: 'pending', started_at: null, ends_at: null, ended_at: null })
}

export function teamMembers(db, teamId, isAdmin = true) {
  return db.participants
    .filter((p) => p.team_id === teamId)
    .map((p) => (isAdmin ? { id: p.id, name: p.name, student_id: p.student_id, department: p.department } : { name: p.name }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

function teamStatus(rt, r, t) {
  if (rt.locked_until > t) return 'Locked Out'
  if (rt.finished_at) return 'Finished'
  if (r.status !== 'live') return 'Idle'
  if ((rt.last_action === 'solved' || rt.last_action === 'skipped') && t - rt.last_action_at < 4000)
    return rt.last_action === 'solved' ? 'Solved' : 'Skipped'
  return 'Active'
}

export function leaderboard(db, no, isAdmin = false) {
  const r = getRound(db, no)
  if (!r) throw new GameError('Round not found', 404)
  const t = now()
  const clock = r.status === 'live' ? t : (r.ended_at ?? t)

  const out = db.round_teams
    .filter((rt) => rt.round_no === no)
    .map((row) => {
      const team = db.teams.find((x) => x.id === row.team_id)
      let elapsedMs = 0
      if (r.started_at) elapsedMs = Math.max(0, (row.finished_at ?? row.last_solved_at ?? clock) - r.started_at)
      const penaltyS = row.skip_penalty_s + row.lockout_penalty_s
      return {
        team_id: row.team_id,
        team_code: team?.team_code ?? '?',
        team_name: team?.name ?? '?',
        status: teamStatus(row, r, t),
        solved: row.solved,
        skipped: row.skipped,
        wrong: row.wrong,
        lockouts: row.lockouts,
        locked_until: row.locked_until,
        skip_penalty_s: row.skip_penalty_s,
        lockout_penalty_s: row.lockout_penalty_s,
        elapsed_ms: elapsedMs,
        effective_ms: elapsedMs + penaltyS * 1000,
        finished_at: row.finished_at,
        finish_order: null,
        members: teamMembers(db, row.team_id, isAdmin),
        ...(isAdmin ? { device_locked: !!team?.locked_session_hash } : {}),
      }
    })

  out
    .filter((x) => x.finished_at)
    .sort((a, b) => a.finished_at - b.finished_at)
    .forEach((x, i) => (x.finish_order = i + 1))

  out.sort(
    (a, b) =>
      b.solved - a.solved ||
      a.effective_ms - b.effective_ms ||
      a.wrong - b.wrong ||
      a.skipped - b.skipped ||
      a.lockouts - b.lockouts ||
      (a.finished_at ?? Infinity) - (b.finished_at ?? Infinity) ||
      a.team_code.localeCompare(b.team_code, undefined, { numeric: true }) ||
      a.team_id - b.team_id,
  )
  out.forEach((x, i) => {
    if (i > 0) {
      const p = out[i - 1]
      const tied =
        x.solved === p.solved &&
        x.effective_ms === p.effective_ms &&
        x.wrong === p.wrong &&
        x.skipped === p.skipped &&
        x.lockouts === p.lockouts &&
        x.finished_at === p.finished_at
      x.rank = tied ? p.rank : i + 1
    } else {
      x.rank = 1
    }
  })
  return out
}

function currentRound(db) {
  return liveRound(db) || [...db.rounds].reverse().find((r) => r.status === 'ended') || db.rounds[0] || null
}

const activeCaptcha = (db, no, teamId) =>
  db.captchas.find((c) => c.round_no === no && c.team_id === teamId && c.status === 'active')

function issueCaptcha(db, r, teamId, stepNo, stageNo = 1, totalStages = null) {
  const used = new Set(db.captchas.map((c) => c.dup_key))
  const total = totalStages ?? Math.max(1, Number(r.stages_per_captcha) || 1)
  let gen
  let guard = 0
  do gen = generateCaptcha(r.difficulty, stepNo, r.target, r.progressive, r.captcha_mode || 'mixed', stageNo, total)
  while (used.has(gen.dup_key) && guard++ < 50)
  // A skip must not wash away wrong answers: inherit the streak of a just-skipped captcha
  const prevCap = [...db.captchas].reverse().find((x) => x.round_no === r.no && x.team_id === teamId)
  const carry = prevCap && prevCap.status === 'skipped' ? prevCap.wrong_streak : 0
  const c = {
    id: nextId(db, 'captchas'),
    round_no: r.no,
    team_id: teamId,
    step_no: stepNo,
    stage_no: stageNo,
    total_stages: total,
    type: gen.type,
    prompt: gen.prompt,
    meta: gen.meta,
    text: gen.text,
    image: gen.image,
    dup_key: gen.dup_key,
    caseSensitive: gen.caseSensitive,
    status: 'active',
    wrong_streak: carry,
    issued_at: now(),
    resolved_at: null,
  }
  db.captchas.push(c)
  return c
}

export function teamPlayState(db, teamId, knownCaptchaId = 0, includeTeam = true) {
  tickRounds(db)
  const t = now()
  const team = db.teams.find((x) => x.id === teamId)
  if (!team) throw new GameError('Team not found', 404)

  const rounds = db.rounds.map(({ no, name, status, difficulty }) => ({ no, name, status, difficulty }))
  const r = currentRound(db)
  const teamOut = { id: team.id, team_code: team.team_code, name: team.name }
  if (includeTeam) teamOut.members = teamMembers(db, team.id, true)
  const base = {
    serverNow: t,
    rounds,
    round: r,
    team: teamOut,
    eligible: false,
  }
  if (!r) return base

  const tr = teamRow(db, r.no, team.id)
  if (!tr) return base
  base.eligible = true

  const board = leaderboard(db, r.no, false)
  const mine = board.find((x) => x.team_id === team.id)
  base.board = { rank: mine.rank, total: board.length, finish_order: mine.finish_order }
  base.progress = {
    solved: tr.solved,
    target: r.target,
    skipped: tr.skipped,
    wrong: tr.wrong,
    lockouts: tr.lockouts,
    skip_penalty_s: tr.skip_penalty_s,
    lockout_penalty_s: tr.lockout_penalty_s,
    elapsed_ms: mine.elapsed_ms,
    effective_ms: mine.effective_ms,
    finished_at: tr.finished_at,
  }
  if (r.status !== 'live' || tr.finished_at) return base

  const stepNo = r.target > 0 ? Math.min(r.target, tr.solved + 1) : tr.solved + 1
  const c = activeCaptcha(db, r.no, team.id) || issueCaptcha(db, r, team.id, stepNo, 1, 1)

  base.player = {
    locked_until: tr.locked_until,
    wrong_streak: c.wrong_streak,
    max_wrong: r.max_wrong,
    lock_reason: tr.locked_until > t && tr.last_action === 'skipped' ? 'skip' : 'wrong',
    solved: tr.solved,
    skipped: tr.skipped,
  }
  base.captcha =
    tr.locked_until > t
      ? { id: c.id, step_no: c.step_no, stage_no: c.stage_no || 1, total_stages: c.total_stages || 1, type: c.type || 'text', locked: true }
      : knownCaptchaId > 0 && c.id === knownCaptchaId
        ? {
            id: c.id,
            step_no: c.step_no,
            stage_no: c.stage_no || 1,
            total_stages: c.total_stages || 1,
            type: c.type || 'text',
            target: r.target,
            caseSensitive: !!c.caseSensitive,
            unchanged: true,
          }
        : {
            id: c.id,
            step_no: c.step_no,
            stage_no: c.stage_no || 1,
            total_stages: c.total_stages || 1,
            type: c.type || 'text',
            prompt: c.prompt || null,
            meta: c.meta || null,
            target: r.target,
            caseSensitive: !!c.caseSensitive,
            image: c.image,
          }
  return base
}

function guardTeamPlay(db, teamId, captchaId) {
  tickRounds(db)
  const r = liveRound(db)
  if (!r) throw new GameError('No round is live right now')
  const tr = teamRow(db, r.no, teamId)
  if (!tr) throw new GameError('Your team is not enrolled in this round')
  if (tr.finished_at) throw new GameError('Your team has already completed this round')
  if (tr.locked_until > now()) throw new GameError('Your team is currently locked out', 423)
  const c = activeCaptcha(db, r.no, teamId)
  if (!c || c.id !== Number(captchaId)) throw new GameError('This captcha is no longer active — reloading', 409)
  return { r, tr, c }
}

export function submitTeamAnswer(db, teamId, captchaId, answer) {
  const { r, tr, c } = guardTeamPlay(db, teamId, captchaId)
  const t = now()

  if (verifyCaptchaSubmission(c, r.difficulty, answer)) {
    Object.assign(c, { status: 'solved', resolved_at: t })
    tr.solved += 1
    tr.last_solved_at = t
    tr.last_action = 'solved'
    tr.last_action_at = t
    if (r.target > 0 && tr.solved >= r.target) {
      tr.finished_at = t
      for (const x of db.captchas)
        if (x.round_no === r.no && x.team_id === teamId && x.status === 'active') Object.assign(x, { status: 'void', resolved_at: t })
    }
    return { result: 'correct', finished: !!tr.finished_at, solved: tr.solved }
  }

  tr.wrong += 1
  const streak = c.wrong_streak + 1
  if (streak >= r.max_wrong) {
    c.wrong_streak = 0
    tr.locked_until = t + r.lockout_s * 1000
    tr.lockouts += 1
    tr.lockout_penalty_s += r.lockout_s
    tr.last_action = 'locked'
    tr.last_action_at = t
    return { result: 'locked', lockout_s: r.lockout_s }
  }
  c.wrong_streak = streak
  return { result: 'wrong', wrong_streak: streak, max_wrong: r.max_wrong }
}

export function skipTeamCaptcha(db, teamId, captchaId) {
  const { r, tr, c } = guardTeamPlay(db, teamId, captchaId)
  const t = now()
  Object.assign(c, { status: 'skipped', resolved_at: t })
  tr.skipped += 1
  tr.skip_penalty_s += r.skip_penalty_s
  tr.locked_until = t + r.skip_penalty_s * 1000 // a skip freezes the team, not just a tie-break
  tr.last_action = 'skipped'
  tr.last_action_at = t
  return { result: 'skipped', penalty_s: r.skip_penalty_s }
}

function generateReadablePassword(len = 6) {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789'
  const buf = crypto.getRandomValues(new Uint32Array(len))
  let out = ''
  for (let i = 0; i < len; i++) out += chars[buf[i] % chars.length]
  return out
}

function nextTeamIdentifiers(db) {
  const prefix = db.settings.team_prefix || 'CCP-'
  const codes = new Set(db.teams.map((t) => t.team_code.toUpperCase()))
  const names = new Set(db.teams.map((t) => t.name.toLowerCase()))
  for (let i = 1; ; i++) {
    const pad = String(i).padStart(2, '0')
    const code = `${prefix}${pad}`.toUpperCase()
    const name = `Team ${pad}`
    if (!codes.has(code) && !names.has(name.toLowerCase())) return [code, name]
  }
}

export function createTeam(db, name, memberIds = [], customPassword = null, members = null) {
  if (anyRoundLive(db)) throw new GameError('Cannot create teams while a round is live')
  const [autoCode, autoName] = nextTeamIdentifiers(db)
  const finalName = String(name || '').trim() || autoName
  if (db.teams.some((t) => t.name.toLowerCase() === finalName.toLowerCase()))
    throw new GameError('A team with that name already exists')
  const plain = String(customPassword || '').trim() || generateReadablePassword(6)
  const id = nextId(db, 'teams')
  db.teams.push({
    id,
    team_code: autoCode,
    name: finalName,
    password_hash: hashPassword(plain),
    password_plain: plain,
    locked_session_hash: null,
    device_locked_at: null,
    created_at: now(),
  })
  if (Array.isArray(members)) setTeamMembersInput(db, id, members)
  else setTeamMembers(db, id, memberIds)
  return { id, team_code: autoCode, name: finalName, password: plain }
}

export function setTeamMembers(db, teamId, memberIds) {
  for (const p of db.participants) if (p.team_id === teamId) p.team_id = null
  const ids = new Set(memberIds.map(Number))
  for (const p of db.participants) if (ids.has(p.id)) p.team_id = teamId
}

export function setTeamMembersInput(db, teamId, members) {
  const cleaned = []
  const seen = new Set()
  for (const m of members) {
    if (!m) continue
    const sid = String(m.student_id ?? '').trim()
    const name = String(m.name ?? '').trim()
    if (!sid && !name) continue
    if (!/^[A-Za-z0-9-]{3,32}$/.test(sid)) throw new GameError(`Invalid Student ID '${sid}'`)
    if (!name) throw new GameError(`Member name is required for Student ID ${sid}`)
    const key = sid.toLowerCase()
    if (seen.has(key)) throw new GameError(`Duplicate Student ID '${sid}' in team`)
    seen.add(key)
    const ex = db.participants.find((p) => p.student_id.toLowerCase() === key)
    if (ex && ex.team_id !== null && ex.team_id !== teamId) {
      throw new GameError(`Student ID ${sid} is already assigned to another team`)
    }
    cleaned.push({ student_id: sid, name })
  }
  for (const p of db.participants) if (p.team_id === teamId) p.team_id = null
  for (const item of cleaned) {
    const ex = db.participants.find((p) => p.student_id.toLowerCase() === item.student_id.toLowerCase())
    if (ex) {
      ex.name = item.name
      ex.team_id = teamId
    } else {
      db.participants.push({
        id: nextId(db, 'participants'),
        student_id: item.student_id,
        name: item.name,
        email: null,
        phone: null,
        department: null,
        extra: null,
        team_id: teamId,
        created_at: now(),
      })
    }
  }
}

export function deleteTeam(db, teamId) {
  if (anyRoundLive(db)) throw new GameError('Cannot delete teams while a round is live')
  for (const p of db.participants) if (p.team_id === teamId) p.team_id = null
  db.teams = db.teams.filter((t) => t.id !== teamId)
  db.round_teams = db.round_teams.filter((m) => m.team_id !== teamId)
  db.captchas = db.captchas.filter((c) => c.team_id !== teamId)
}

export function bulkDeleteTeams(db, ids) {
  if (anyRoundLive(db)) throw new GameError('Cannot delete teams while a round is live')
  const clean = [...new Set((ids || []).map(Number).filter((id) => id > 0))]
  if (!clean.length) throw new GameError('Select at least one team to delete')
  for (const id of clean) deleteTeam(db, id)
  return clean.length
}

export function exportTeamsBackup(db) {
  return {
    version: 1,
    exported_at: new Date().toISOString(),
    settings: { ...db.settings },
    participants: db.participants.map((p) => ({
      student_id: p.student_id,
      name: p.name,
      email: p.email ?? null,
      phone: p.phone ?? null,
      department: p.department ?? null,
      extra: p.extra ?? null,
    })),
    teams: listTeams(db).map((t) => ({
      team_code: t.team_code,
      name: t.name,
      password_plain: t.password_plain,
      member_student_ids: t.members.map((m) => m.student_id),
    })),
  }
}

export function restoreTeamsBackup(db, backup) {
  if (anyRoundLive(db)) throw new GameError('Cannot restore backup while a round is live')
  if (!backup || !Array.isArray(backup.teams) || !Array.isArray(backup.participants)) {
    throw new GameError('Invalid backup JSON file: missing teams or participants')
  }
  if (backup.settings) {
    if (backup.settings.default_team_size) db.settings.default_team_size = Number(backup.settings.default_team_size)
    if (backup.settings.team_prefix) db.settings.team_prefix = String(backup.settings.team_prefix)
  }
  db.captchas = []
  db.round_teams = []
  for (const r of db.rounds) {
    r.status = 'pending'
    r.started_at = null
    r.ends_at = null
    r.ended_at = null
  }
  db.teams = []
  db.participants = []
  const pMap = new Map()
  for (const p of backup.participants) {
    const sid = String(p.student_id || '').trim()
    if (!sid || pMap.has(sid.toLowerCase())) continue
    const np = {
      id: nextId(db, 'participants'),
      student_id: sid,
      name: String(p.name || '').trim(),
      email: p.email ?? null,
      phone: p.phone ?? null,
      department: p.department ?? null,
      extra: p.extra ?? null,
      team_id: null,
      created_at: now(),
    }
    db.participants.push(np)
    pMap.set(sid.toLowerCase(), np)
  }
  for (const t of backup.teams) {
    const pw = String(t.password_plain || '').trim() || generateReadablePassword(6)
    const tid = nextId(db, 'teams')
    db.teams.push({
      id: tid,
      team_code: String(t.team_code || '').toUpperCase().trim(),
      name: String(t.name || '').trim(),
      password_hash: hashPassword(pw),
      password_plain: pw,
      locked_session_hash: null,
      device_locked_at: null,
      created_at: now(),
    })
    for (const rawSid of t.member_student_ids || []) {
      const p = pMap.get(String(rawSid || '').trim().toLowerCase())
      if (p) p.team_id = tid
    }
  }
  return { ok: true, teams: db.teams.length, participants: db.participants.length }
}

function shuffle(a) {
  const arr = [...a]
  const buf = crypto.getRandomValues(new Uint32Array(arr.length))
  for (let i = arr.length - 1; i > 0; i--) {
    const j = buf[i] % (i + 1)
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}

export function randomTeams(db, { size = 3, mode = 'unassigned', remainder_rule = 'distribute' } = {}) {
  size = Number(size)
  if (!Number.isInteger(size) || size < 1 || size > 15) throw new GameError('Team size must be between 1 and 15')
  if (anyRoundLive(db)) throw new GameError('Cannot regroup while a round is live')
  db.settings.default_team_size = size

  if (mode === 'all') {
    if (db.rounds.some((r) => r.status !== 'pending')) throw new GameError('Reset all rounds before regrouping everyone')
    for (const t of [...db.teams]) deleteTeam(db, t.id)
  }

  const pool = shuffle(db.participants.filter((p) => !p.team_id).map((p) => p.id))
  const totalPool = pool.length
  if (!totalPool) return { created: 0, assigned: 0, topped_up: 0, leftover: 0 }

  let toppedUp = 0
  if (mode === 'unassigned') {
    for (const t of db.teams) {
      let curCount = db.participants.filter((p) => p.team_id === t.id).length
      while (curCount < size && pool.length > 0) {
        const pid = pool.shift()
        const p = db.participants.find((x) => x.id === pid)
        if (p) p.team_id = t.id
        curCount++
        toppedUp++
      }
    }
  }

  let created = 0
  let leftover = 0
  const remCount = pool.length
  if (remCount > 0) {
    let numTeams = Math.floor(remCount / size)
    const rem = remCount % size
    if (numTeams === 0) {
      numTeams = 1
      leftover = rem
    } else if (rem > 0 && remainder_rule === 'separate') {
      numTeams += 1
      leftover = rem
    }
    const buckets = Array.from({ length: numTeams }, () => [])
    if (remainder_rule === 'distribute' && remCount >= size) {
      pool.forEach((pid, idx) => buckets[idx % numTeams].push(pid))
    } else {
      pool.forEach((pid, idx) => buckets[Math.min(numTeams - 1, Math.floor(idx / size))].push(pid))
    }
    for (const group of buckets) {
      createTeam(db, '', group)
      created++
    }
  }
  return { created, assigned: totalPool, topped_up: toppedUp, leftover }
}

export function listTeams(db) {
  return [...db.teams]
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
    .map((t) => ({
      id: t.id,
      team_code: t.team_code,
      name: t.name,
      password_plain: t.password_plain,
      device_locked: !!t.locked_session_hash,
      device_locked_at: t.device_locked_at,
      created_at: t.created_at,
      members: teamMembers(db, t.id, true),
      rounds: db.round_teams.filter((x) => x.team_id === t.id).map((x) => x.round_no),
    }))
}

export function exportTeamsCsv(db) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const teams = listTeams(db)
  return [
    ['Team ID', 'Team Name', 'Password', 'Member Count', 'Members'].map(esc).join(','),
    ...teams.map((t) =>
      [
        t.team_code,
        t.name,
        t.password_plain || '(hidden)',
        t.members.length,
        t.members.map((m) => `${m.name} (${m.student_id})`).join('; '),
      ]
        .map(esc)
        .join(','),
    ),
  ].join('\n')
}

export function exportRoundCsv(db, no) {
  const rows = leaderboard(db, no, true)
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
  return [
    [
      'Rank',
      'Team ID',
      'Team Name',
      'Members',
      'Solved',
      'Skipped',
      'Lockouts',
      'Skip Penalty (s)',
      'Lockout Penalty (s)',
      'Elapsed (s)',
      'Effective (s)',
      'Finish Order',
    ]
      .map(esc)
      .join(','),
    ...rows.map((r) =>
      [
        r.rank,
        r.team_code,
        r.team_name,
        r.members.map((m) => `${m.name} (${m.student_id})`).join('; '),
        r.solved,
        r.skipped,
        r.lockouts,
        r.skip_penalty_s,
        r.lockout_penalty_s,
        (r.elapsed_ms / 1000).toFixed(1),
        (r.effective_ms / 1000).toFixed(1),
        r.finish_order ?? '',
      ]
        .map(esc)
        .join(','),
    ),
  ].join('\n')
}

export { generateReadablePassword }
