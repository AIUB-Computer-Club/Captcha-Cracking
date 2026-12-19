import test from 'node:test'
import assert from 'node:assert/strict'
import * as g from '../../frontend/src/local/game.js'

function makeDb() {
  const round = (no, extra = {}) => ({
    no, name: `R${no}`, difficulty: 'easy', progressive: true, captcha_mode: 'text', stages_per_captcha: 1,
    duration_min: 20, target: 0, max_teams: 0, skip_penalty_s: 20, max_wrong: 3, lockout_s: 30, qualify_top: 10,
    status: 'pending', started_at: null, ends_at: null, ended_at: null, ...extra,
  })
  return {
    seq: { captchas: 0 },
    rounds: [round(1), round(2)],
    teams: [{ id: 1, team_code: 'CCP-01', name: 'T1' }, { id: 2, team_code: 'CCP-02', name: 'T2' }],
    participants: [{ id: 1, name: 'A', student_id: '1', team_id: 1 }],
    round_teams: [],
    captchas: [],
  }
}

function startedDb() {
  const db = makeDb()
  g.qualifyTeams(db, 1)
  g.startRound(db, 1)
  return db
}

test('round N cannot start before round N-1 has ended', () => {
  const db = makeDb()
  assert.throws(() => g.startRound(db, 2), /must be ended/)
})

test('a live round cannot be reset', () => {
  const db = startedDb()
  assert.throws(() => g.resetRound(db, 1), /End the round/)
})

test('round 1 auto-enroll reports teams skipped for having no members', () => {
  const db = makeDb()
  const info = {}
  assert.equal(g.qualifyTeams(db, 1, info), 1)
  assert.equal(info.excluded_empty, 1)
})

test('skipping freezes the team for the penalty', () => {
  const db = startedDb()
  const state = g.teamPlayState(db, 1)
  g.skipTeamCaptcha(db, 1, state.captcha.id)
  const after = g.teamPlayState(db, 1)
  assert.equal(after.player.lock_reason, 'skip')
  assert.ok(after.player.locked_until > Date.now())
})

test('wrong answers survive a skip (no brute-forcing by skipping)', () => {
  const db = startedDb()
  const first = g.teamPlayState(db, 1).captcha
  assert.equal(g.submitTeamAnswer(db, 1, first.id, 'definitely-wrong').result, 'wrong')
  assert.equal(g.submitTeamAnswer(db, 1, first.id, 'definitely-wrong').wrong_streak, 2)
  g.skipTeamCaptcha(db, 1, first.id)
  db.round_teams.find((x) => x.team_id === 1).locked_until = 0 // skip it past the freeze
  const next = g.teamPlayState(db, 1)
  assert.equal(next.player.wrong_streak, 2)
  assert.equal(g.submitTeamAnswer(db, 1, next.captcha.id, 'wrong-again').result, 'locked')
})

test('leaderboard breaks ties by wrong tries, skipped, lockouts, and shares rank on exact ties', () => {
  const db = makeDb()
  db.teams.push({ id: 3, team_code: 'CCP-03', name: 'T3' }, { id: 4, team_code: 'CCP-04', name: 'T4' })
  db.rounds[0].status = 'live'
  db.rounds[0].started_at = 1000
  db.round_teams = [
    { round_no: 1, team_id: 1, solved: 5, skipped: 0, wrong: 2, lockouts: 0, locked_until: 0, skip_penalty_s: 0, lockout_penalty_s: 0, last_solved_at: 11000, finished_at: null },
    { round_no: 1, team_id: 2, solved: 5, skipped: 0, wrong: 0, lockouts: 0, locked_until: 0, skip_penalty_s: 0, lockout_penalty_s: 0, last_solved_at: 11000, finished_at: null },
    { round_no: 1, team_id: 3, solved: 5, skipped: 0, wrong: 0, lockouts: 0, locked_until: 0, skip_penalty_s: 0, lockout_penalty_s: 0, last_solved_at: 11000, finished_at: null },
    { round_no: 1, team_id: 4, solved: 4, skipped: 0, wrong: 0, lockouts: 0, locked_until: 0, skip_penalty_s: 0, lockout_penalty_s: 0, last_solved_at: 11000, finished_at: null },
  ]
  const rows = g.leaderboard(db, 1)
  assert.equal(rows[0].team_id, 2)
  assert.equal(rows[0].rank, 1)
  assert.equal(rows[1].team_id, 3)
  assert.equal(rows[1].rank, 1) // shared rank 1
  assert.equal(rows[2].team_id, 1) // fewer wrong tries beat team 1
  assert.equal(rows[2].rank, 3) // competition ranking skips rank 2
  assert.equal(rows[3].team_id, 4)
  assert.equal(rows[3].rank, 4)
})
