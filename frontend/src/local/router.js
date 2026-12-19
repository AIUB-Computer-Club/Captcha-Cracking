// In-browser stand-in for backend/api/*.php when VITE_API_MODE=local.
import { load, save, nextId, SESSION_KEY, DEVICE_TOKEN_KEY } from './store.js'
import { hashPassword, verifyPassword, newToken, sha256 } from './sha256.js'
import { generateCaptcha } from './captcha.js'
import * as g from './game.js'

const E = (msg, status = 400) => new g.GameError(msg, status)
const ID_RE = /^[A-Za-z0-9-]{3,32}$/

function currentAuth(db) {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY)
    if (!raw) return null
    const auth = JSON.parse(raw)
    if (auth?.role === 'admin') {
      const a = db.admins.find((x) => x.id === auth.id)
      return a
        ? { id: a.id, username: a.username, name: a.name, role: 'admin', admin_role: a.role === 'operator' ? 'operator' : 'super' }
        : null
    }
    if (auth?.role === 'team') {
      const t = db.teams.find((x) => x.id === auth.id)
      const tok = sessionStorage.getItem(DEVICE_TOKEN_KEY)
      if (!t || !t.locked_session_hash || !tok || sha256(tok) !== t.locked_session_hash) {
        sessionStorage.removeItem(SESSION_KEY)
        return null
      }
      return { id: t.id, team_code: t.team_code, name: t.name, role: 'team' }
    }
  } catch {
    return null
  }
  return null
}

function cleanParticipant(b) {
  const student_id = String(b.student_id ?? '').trim()
  const name = String(b.name ?? '').trim()
  const email = String(b.email ?? '').trim() || null
  const phone = String(b.phone ?? '').trim() || null
  const department = String(b.department ?? '').trim() || null
  const extra = b.extra && typeof b.extra === 'object' ? b.extra : null
  if (!ID_RE.test(student_id)) throw E(`Invalid Student ID '${student_id}'`)
  if (!name) throw E('Participant name is required')
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw E(`Invalid email '${email}'`)
  return { student_id, name, email, phone, department, extra }
}

export async function localRequest(method, path, body = {}) {
  await new Promise((r) => setTimeout(r, 25))
  const db = load()
  const user = currentAuth(db)
  const url = new URL(path, 'http://local')
  const endpoint = url.pathname
  const action = url.searchParams.get('action') || ''

  const requireAdmin = () => {
    if (!user) throw E('Please log in.', 401)
    if (user.role !== 'admin') throw E('Organizer permission required.', 403)
    return user
  }
  const requireSuper = () => {
    const u = requireAdmin()
    if (u.admin_role !== 'super') throw E('Super Admin permission required for this action.', 403)
    return u
  }
  const requireTeam = () => {
    if (!user) throw E('Team session expired or unlocked by organizer. Please log in again.', 401)
    if (user.role !== 'team') throw E('Team login required.', 403)
    return user
  }

  let out
  if (endpoint === '/auth.php') {
    if (action === 'me') {
      out = { ok: true, user }
    } else if (action === 'team-login' && method === 'POST') {
      const idf = String(body.team_code ?? '').trim().toLowerCase()
      const t = db.teams.find((x) => x.team_code.toLowerCase() === idf || x.name.toLowerCase() === idf)
      if (!t || !verifyPassword(body.password ?? '', t.password_hash)) throw E('Wrong Team ID or Password.', 401)

      let devTok = sessionStorage.getItem(DEVICE_TOKEN_KEY)
      if (t.locked_session_hash) {
        if (!devTok || sha256(devTok) !== t.locked_session_hash) {
          throw E(
            'This team is already logged in on another device. Ask an organizer to unlock your team device if you need to switch.',
            423,
          )
        }
      } else {
        devTok = newToken()
        t.locked_session_hash = sha256(devTok)
        t.device_locked_at = Date.now()
        sessionStorage.setItem(DEVICE_TOKEN_KEY, devTok)
      }
      const u = { id: t.id, team_code: t.team_code, name: t.name, role: 'team' }
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(u))
      out = { ok: true, user: u }
    } else if (action === 'admin-login' && method === 'POST') {
      const uname = String(body.username ?? '').trim().toLowerCase()
      const a = db.admins.find((x) => x.username.toLowerCase() === uname)
      if (!a || !verifyPassword(body.password ?? '', a.password_hash))
        throw E('Wrong organizer username or password.', 401)
      const u = { id: a.id, username: a.username, name: a.name, role: 'admin', admin_role: a.role === 'operator' ? 'operator' : 'super' }
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(u))
      out = { ok: true, user: u }
    } else if (action === 'logout' && method === 'POST') {
      sessionStorage.removeItem(SESSION_KEY)
      out = { ok: true }
    } else if (action === 'password' && method === 'POST') {
      const adm = requireAdmin()
      const a = db.admins.find((x) => x.id === adm.id)
      if (!verifyPassword(body.current ?? '', a.password_hash)) throw E('Current password is incorrect.')
      if (String(body.next ?? '').length < 6) throw E('New password must be at least 6 characters.')
      a.password_hash = hashPassword(body.next)
      out = { ok: true }
    } else {
      throw E('Unknown auth action', 404)
    }
  } else if (endpoint === '/play.php') {
    const tm = requireTeam()
    if (action === 'state') {
      const knownCaptchaId = Number(url.searchParams.get('known_captcha_id') || 0)
      const includeTeam = url.searchParams.get('known_team') !== '1'
      out = g.teamPlayState(db, tm.id, knownCaptchaId, includeTeam)
    } else if (action === 'submit') out = g.submitTeamAnswer(db, tm.id, body.captcha_id, body.answer)
    else if (action === 'skip') out = g.skipTeamCaptcha(db, tm.id, body.captcha_id)
    else throw E('Unknown play action', 404)
  } else if (endpoint === '/leaderboard.php') {
    if (!user) throw E('Please log in.', 401)
    g.tickRounds(db)
    const no = Number(url.searchParams.get('no') || 1)
    const r = g.getRound(db, no)
    if (!r) throw E('Round not found', 404)
    out =
      r.status === 'pending'
        ? { round: { no: r.no, name: r.name, status: r.status, target: r.target }, rows: [] }
        : { round: { no: r.no, name: r.name, status: r.status, target: r.target }, rows: g.leaderboard(db, no, user.role === 'admin') }
  } else if (endpoint === '/admin.php') {
    requireAdmin()
    if (action === 'overview') {
      g.tickRounds(db)
      out = {
        participants: db.participants.length,
        teams: db.teams.length,
        unassigned: db.participants.filter((p) => !p.team_id).length,
        locked_devices: db.teams.filter((t) => !!t.locked_session_hash).length,
        rounds: db.rounds.map((r) => ({ ...r, teams: g.roundTeamIds(db, r.no).length })),
        settings: db.settings,
        serverNow: Date.now(),
      }
    } else if (action === 'settings') {
      requireSuper()
      if (body.default_team_size !== undefined) db.settings.default_team_size = Math.max(1, Math.min(15, Number(body.default_team_size) || 3))
      if (body.team_prefix !== undefined) db.settings.team_prefix = String(body.team_prefix).trim() || 'CCP-'
      out = { ok: true, settings: db.settings }
    } else if (action === 'organizers') {
      requireSuper()
      out = db.admins.map((a) => ({
        id: a.id,
        username: a.username,
        name: a.name,
        admin_role: a.role === 'operator' ? 'operator' : 'super',
        created_at: a.created_at,
      }))
    } else if (action === 'organizer-create') {
      requireSuper()
      const uname = String(body.username ?? '').trim()
      const name = String(body.name ?? '').trim()
      const role = body.admin_role === 'super' ? 'super' : 'operator'
      const pw = String(body.password ?? '')
      if (!/^[A-Za-z0-9._-]{3,32}$/.test(uname)) throw E('Invalid username')
      if (!name) throw E('Display name is required')
      if (pw.length < 6) throw E('Password must be at least 6 characters')
      if (db.admins.some((a) => a.username.toLowerCase() === uname.toLowerCase())) throw E('Username already exists')
      const id = nextId(db, 'admins')
      db.admins.push({ id, username: uname, name, role, password_hash: hashPassword(pw), created_at: Date.now() })
      out = { ok: true, id }
    } else if (action === 'organizer-update') {
      const su = requireSuper()
      const a = db.admins.find((x) => x.id === Number(body.id))
      if (!a) throw E('Organizer not found', 404)
      const nextRole = body.admin_role === 'super' ? 'super' : 'operator'
      if (a.role === 'super' && nextRole !== 'super') {
        if (db.admins.filter((x) => x.role === 'super').length <= 1) throw E('Cannot demote the last Super Admin')
        if (a.id === su.id) throw E('Cannot demote yourself')
      }
      a.name = String(body.name || a.name).trim()
      a.role = nextRole
      if (body.password) a.password_hash = hashPassword(body.password)
      out = { ok: true }
    } else if (action === 'organizer-delete') {
      const su = requireSuper()
      const id = Number(body.id)
      if (id === su.id) throw E('Cannot delete your own account')
      const a = db.admins.find((x) => x.id === id)
      if (!a) throw E('Organizer not found', 404)
      if (a.role === 'super' && db.admins.filter((x) => x.role === 'super').length <= 1)
        throw E('Cannot delete the last Super Admin')
      db.admins = db.admins.filter((x) => x.id !== id)
      out = { ok: true }
    } else if (action === 'participants') {
      out = [...db.participants]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((p) => {
          const tm = db.teams.find((t) => t.id === p.team_id)
          return { ...p, team_code: tm?.team_code ?? null, team_name: tm?.name ?? null }
        })
    } else if (action === 'participant-create') {
      const v = cleanParticipant(body)
      if (db.participants.some((p) => p.student_id.toLowerCase() === v.student_id.toLowerCase()))
        throw E('A participant with this Student ID already exists.')
      const id = nextId(db, 'participants')
      db.participants.push({ id, ...v, team_id: null, created_at: Date.now() })
      out = { ok: true, id }
    } else if (action === 'participant-update') {
      const p = db.participants.find((x) => x.id === Number(body.id))
      if (!p) throw E('Participant not found', 404)
      const v = cleanParticipant({ ...p, ...body })
      if (db.participants.some((x) => x.id !== p.id && x.student_id.toLowerCase() === v.student_id.toLowerCase()))
        throw E('Another participant already uses this Student ID.')
      Object.assign(p, { student_id: v.student_id, name: v.name, email: v.email, phone: v.phone, department: v.department })
      out = { ok: true }
    } else if (action === 'participant-delete') {
      const p = db.participants.find((x) => x.id === Number(body.id))
      if (!p) throw E('Participant not found', 404)
      if (p.team_id && g.anyRoundLive(db)) throw E('Cannot delete an assigned team member while a round is live.')
      db.participants = db.participants.filter((x) => x.id !== p.id)
      out = { ok: true }
    } else if (action === 'participants-import') {
      const rows = Array.isArray(body.rows) ? body.rows : []
      const mode = body.mode === 'replace' ? 'replace' : 'upsert'
      if (mode === 'replace' && g.anyRoundLive(db)) throw E('Cannot replace list while a round is live.')
      let added = 0
      let updated = 0
      let removed = 0
      const errors = []
      const seen = new Set()
      rows.forEach((raw, idx) => {
        try {
          const v = cleanParticipant(raw)
          const key = v.student_id.toLowerCase()
          if (seen.has(key)) return
          seen.add(key)
          const ex = db.participants.find((p) => p.student_id.toLowerCase() === key)
          if (ex) {
            Object.assign(ex, {
              name: v.name,
              email: v.email ?? ex.email,
              phone: v.phone ?? ex.phone,
              department: v.department ?? ex.department,
              extra: v.extra ?? ex.extra,
            })
            updated++
          } else {
            db.participants.push({ id: nextId(db, 'participants'), ...v, team_id: null, created_at: Date.now() })
            added++
          }
        } catch (err) {
          errors.push(`Row ${idx + 1}: ${err.message}`)
        }
      })
      if (mode === 'replace' && seen.size > 0) {
        const before = db.participants.length
        db.participants = db.participants.filter((p) => seen.has(p.student_id.toLowerCase()))
        removed = before - db.participants.length
      }
      out = { added, updated, removed, errors }
    } else if (action === 'teams') {
      out = g.listTeams(db)
    } else if (action === 'team-create') {
      out = g.createTeam(db, body.name, body.member_ids || [], body.password, body.members || null)
    } else if (action === 'team-update') {
      const t = db.teams.find((x) => x.id === Number(body.id))
      if (!t) throw E('Team not found', 404)
      if (body.name !== undefined) {
        const nm = String(body.name).trim()
        if (!nm) throw E('Team name is required')
        if (db.teams.some((x) => x.id !== t.id && x.name.toLowerCase() === nm.toLowerCase()))
          throw E('A team with that name already exists')
        t.name = nm
      }
      if (body.team_code !== undefined) {
        const code = String(body.team_code).toUpperCase().trim()
        if (!ID_RE.test(code)) throw E('Invalid Team ID format.')
        if (db.teams.some((x) => x.id !== t.id && x.team_code.toLowerCase() === code.toLowerCase()))
          throw E('Another team already uses that Team ID.')
        t.team_code = code
      }
      if (body.regenerate_password || body.password) {
        const pw = String(body.password || '').trim() || g.generateReadablePassword(6)
        t.password_plain = pw
        t.password_hash = hashPassword(pw)
        t.locked_session_hash = null
        t.device_locked_at = null
      }
      if (Array.isArray(body.members)) {
        if (g.anyRoundLive(db)) throw E('Cannot change members while a round is live')
        g.setTeamMembersInput(db, t.id, body.members)
      } else if (Array.isArray(body.member_ids)) {
        if (g.anyRoundLive(db)) throw E('Cannot change members while a round is live')
        g.setTeamMembers(db, t.id, body.member_ids)
      }
      out = { ok: true }
    } else if (action === 'team-delete') {
      g.deleteTeam(db, Number(body.id))
      out = { ok: true }
    } else if (action === 'teams-delete-bulk') {
      out = { ok: true, deleted: g.bulkDeleteTeams(db, body.ids || []) }
    } else if (action === 'teams-backup-export') {
      requireSuper()
      out = g.exportTeamsBackup(db)
    } else if (action === 'teams-backup-restore') {
      requireSuper()
      out = g.restoreTeamsBackup(db, body)
    } else if (action === 'teams-random') {
      out = g.randomTeams(db, body)
    } else if (action === 'team-unlock') {
      if (body.all) {
        let count = 0
        for (const t of db.teams) {
          if (t.locked_session_hash) {
            t.locked_session_hash = null
            t.device_locked_at = null
            count++
          }
        }
        out = { ok: true, unlocked: count }
      } else {
        const t = db.teams.find((x) => x.id === Number(body.id))
        if (t) {
          t.locked_session_hash = null
          t.device_locked_at = null
        }
        out = { ok: true, unlocked: 1 }
      }
    } else if (action === 'teams-export-csv') {
      out = g.exportTeamsCsv(db)
    } else if (action === 'round') {
      g.tickRounds(db)
      const no = Number(url.searchParams.get('no') || 1)
      const r = g.getRound(db, no)
      if (!r) throw E('Round not found', 404)
      out = { round: r, leaderboard: g.leaderboard(db, no, true), serverNow: Date.now() }
    } else if (action === 'round-create') {
      out = g.createRound(db, body)
    } else if (action === 'round-update') {
      out = g.updateRoundConfig(db, Number(body.no), body)
    } else if (action === 'round-delete') {
      g.deleteRound(db, Number(body.no))
      out = { ok: true }
    } else if (action === 'round-qualify') {
      const info = {}
      const count = g.qualifyTeams(db, Number(body.no), info)
      out = { ok: true, count, excluded_empty: info.excluded_empty }
    } else if (action === 'round-eligible') {
      g.setEligible(db, Number(body.no), Number(body.team_id), !!body.eligible)
      out = { ok: true }
    } else if (action === 'round-start') {
      g.startRound(db, Number(body.no))
      out = { ok: true }
    } else if (action === 'round-end') {
      g.endRound(db, Number(body.no))
      out = { ok: true }
    } else if (action === 'round-extend') {
      g.extendRound(db, Number(body.no), body.minutes)
      out = { ok: true }
    } else if (action === 'round-reset') {
      g.resetRound(db, Number(body.no))
      out = { ok: true }
    } else if (action === 'round-export-csv') {
      out = g.exportRoundCsv(db, Number(url.searchParams.get('no') || 1))
    } else if (action === 'captcha-preview') {
      const diff = url.searchParams.get('difficulty') || 'easy'
      const step = Math.max(1, Number(url.searchParams.get('step') || 1))
      const target = Math.max(1, Number(url.searchParams.get('target') || 15))
      const prog = url.searchParams.get('progressive') !== '0'
      const mode = url.searchParams.get('mode') || 'mixed'
      const stage = Math.max(1, Number(url.searchParams.get('stage') || 1))
      const stages = Math.max(1, Number(url.searchParams.get('stages') || 1))
      out = generateCaptcha(diff, step, target, prog, mode, stage, stages)
    } else {
      throw E('Unknown admin action', 404)
    }
  } else {
    throw E('Not found', 404)
  }

  save(db)
  return out
}
