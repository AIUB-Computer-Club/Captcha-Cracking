// localStorage demo database mirroring backend/private/migrations/001-init.sql (v2).
import { hashPassword } from './sha256.js'

const KEY = 'ccp_db_v2'
export const SESSION_KEY = 'ccp_session_v2'
export const DEVICE_TOKEN_KEY = 'ccp_device_tok_v2' // per-tab sessionStorage so opening a 2nd tab simulates a 2nd device!

const DEFAULT_ROUNDS = [
  [1, 'Preliminary Team Qualifier', 'easy', true, 'mixed', 1, 20, 15, 30, 20, 4, 30, 20],
  [2, 'Team Semifinal', 'medium', true, 'mixed', 2, 30, 20, 20, 25, 4, 30, 10],
  [3, 'Team Finale', 'hard', true, 'mixed', 2, 40, 30, 10, 30, 3, 30, 3],
]

function fresh() {
  const now = Date.now()
  return {
    version: 2,
    seq: { admins: 1, participants: 3, teams: 1, captchas: 0 },
    admins: [
      {
        id: 1,
        username: 'admin',
        name: 'Administrator',
        role: 'super',
        password_hash: hashPassword('admin123'),
        created_at: now,
      },
    ],
    teams: [
      {
        id: 1,
        team_code: 'CCP-01',
        name: 'Team 01',
        password_hash: hashPassword('team01'),
        password_plain: 'team01',
        locked_session_hash: null,
        device_locked_at: null,
        created_at: now,
      },
    ],
    participants: [
      {
        id: 1,
        student_id: '25-62869-2',
        name: 'Parthib Datta Ray',
        email: 'parthibdattaray7@gmail.com',
        phone: '01316524859',
        department: null,
        extra: { 'Submission ID': '76', Contest: 'Captcha Cracking' },
        team_id: 1,
        created_at: now,
      },
      {
        id: 2,
        student_id: '23-52314-2',
        name: 'Farhan Chowdhury',
        email: 'farhanchowdhury73@gmail.com',
        phone: '01310041172',
        department: null,
        extra: { 'Submission ID': '75', Contest: 'Captcha Cracking' },
        team_id: 1,
        created_at: now,
      },
      {
        id: 3,
        student_id: '24-59312-3',
        name: 'Ayesha Rahman',
        email: 'ayesha@student.aiub.edu',
        phone: '01711111111',
        department: null,
        extra: { 'Submission ID': '74', Contest: 'Captcha Cracking' },
        team_id: 1,
        created_at: now,
      },
    ],
    rounds: DEFAULT_ROUNDS.map(
      ([no, name, difficulty, progressive, captcha_mode, stages_per_captcha, duration_min, target, max_teams, skip_penalty_s, max_wrong, lockout_s, qualify_top]) => ({
        no,
        name,
        difficulty,
        progressive,
        captcha_mode,
        stages_per_captcha,
        duration_min,
        target,
        max_teams,
        skip_penalty_s,
        max_wrong,
        lockout_s,
        qualify_top,
        status: 'pending',
        started_at: null,
        ends_at: null,
        ended_at: null,
      }),
    ),
    round_teams: [],
    captchas: [],
    settings: {
      default_team_size: 3,
      team_prefix: 'CCP-',
    },
  }
}

export function load() {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) {
      const db = JSON.parse(raw)
      if (db?.version === 2) return db
    }
  } catch {
    /* create fresh */
  }
  const db = fresh()
  save(db)
  return db
}

export function save(db) {
  try {
    localStorage.setItem(KEY, JSON.stringify(db))
  } catch (e) {
    throw Object.assign(new Error('Browser storage is full or blocked. Reset demo data in Settings.'), {
      status: 507,
      cause: e,
    })
  }
}

export function resetAll() {
  localStorage.removeItem(KEY)
  sessionStorage.removeItem(SESSION_KEY)
  sessionStorage.removeItem(DEVICE_TOKEN_KEY)
}

export function exportJson() {
  return JSON.stringify(load(), null, 2)
}

export function importJson(text) {
  const db = JSON.parse(text)
  if (db?.version !== 2 || !Array.isArray(db.participants)) throw new Error('Not a valid v2 backup file')
  save(db)
}

export const nextId = (db, table) => ++db.seq[table]
