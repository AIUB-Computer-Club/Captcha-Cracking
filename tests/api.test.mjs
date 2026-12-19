import test from 'node:test'
import assert from 'node:assert/strict'

const API_BASE = process.env.API_BASE || 'http://127.0.0.1:8000'

function extractCookies(res, jar = {}) {
  const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : []
  for (const raw of setCookies) {
    const [pair] = raw.split(';')
    const eq = pair.indexOf('=')
    if (eq > 0) {
      jar[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim()
    }
  }
  return jar
}

function cookieHeader(jar) {
  return Object.entries(jar)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ')
}

test('Full E2E competition flow: admin auth, Forminator import, random teams, 1-device lock, progressive PNG captcha & gameplay', async () => {
  // 1. Health check
  const healthRes = await fetch(`${API_BASE}/health.php`)
  assert.equal(healthRes.status, 200)
  const health = await healthRes.json()
  assert.equal(health.ok, true)
  assert.equal(health.db, true)

  // 2. Admin login
  const adminJar = {}
  const loginRes = await fetch(`${API_BASE}/auth.php?action=admin-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin12345' }),
  })
  assert.equal(loginRes.status, 200)
  extractCookies(loginRes, adminJar)
  const loginBody = await loginRes.json()
  assert.equal(loginBody.user.role, 'admin')

  const adminFetch = (path, opts = {}) =>
    fetch(`${API_BASE}${path}`, {
      ...opts,
      headers: {
        Cookie: cookieHeader(adminJar),
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
        ...(opts.headers || {}),
      },
    })

  // 3. Import 6 Forminator participants
  const participants = [
    { student_id: '25-62869-2', name: 'Parthib Datta Ray', email: 'p1@example.com', phone: '01316524859', extra: { 'Submission ID': '76' } },
    { student_id: '23-52314-2', name: 'Farhan Chowdhury', email: 'p2@example.com', phone: '01310041172', extra: { 'Submission ID': '75' } },
    { student_id: '24-10001-1', name: 'Member Three', email: 'p3@example.com', phone: '01700000003' },
    { student_id: '24-10002-1', name: 'Member Four', email: 'p4@example.com', phone: '01700000004' },
    { student_id: '24-10003-1', name: 'Member Five', email: 'p5@example.com', phone: '01700000005' },
    { student_id: '24-10004-1', name: 'Member Six', email: 'p6@example.com', phone: '01700000006' },
  ]
  const impRes = await adminFetch('/admin.php?action=participants-import', {
    method: 'POST',
    body: JSON.stringify({ rows: participants, mode: 'upsert' }),
  })
  assert.equal(impRes.status, 200)
  const imp = await impRes.json()
  assert.equal(imp.added, 6)

  // 4. Randomize into teams of 3
  const randRes = await adminFetch('/admin.php?action=teams-random', {
    method: 'POST',
    body: JSON.stringify({ size: 3, mode: 'all', remainder_rule: 'distribute' }),
  })
  assert.equal(randRes.status, 200)
  const rand = await randRes.json()
  assert.equal(rand.created, 2)

  const teamsRes = await adminFetch('/admin.php?action=teams')
  const teams = await teamsRes.json()
  assert.equal(teams.length, 2)
  const team1 = teams[0]
  assert.ok(team1.team_code.startsWith('CCP-'))
  assert.ok(team1.password_plain.length >= 6)

  // 5. Progressive raster PNG/JPEG preview check across all 9 captcha types
  for (const mode of ['text', 'grid', 'photo', 'slider', 'math', 'sequence', 'odd', 'sum', 'dial']) {
    const prev = await (
      await adminFetch(`/admin.php?action=captcha-preview&difficulty=easy&step=1&target=15&progressive=1&mode=${mode}`)
    ).json()
    assert.ok(/^data:image\/(png|jpeg);base64,/.test(prev.image), `Expected raster image for mode ${mode}`)
    assert.equal(prev.type, mode)
  }
  const prev15 = await (
    await adminFetch('/admin.php?action=captcha-preview&difficulty=easy&step=15&target=15&progressive=1&mode=text')
  ).json()
  assert.equal(prev15.text.length, 7)

  // 5b. Create a Moderator (operator) organizer and verify role boundaries
  const modCreate = await adminFetch('/admin.php?action=organizer-create', {
    method: 'POST',
    body: JSON.stringify({ username: 'mod_test', name: 'Floor Mod', admin_role: 'operator', password: 'modpassword1' }),
  })
  assert.equal(modCreate.status, 200)

  const modJar = {}
  const modLogin = await fetch(`${API_BASE}/auth.php?action=admin-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'mod_test', password: 'modpassword1' }),
  })
  assert.equal(modLogin.status, 200)
  extractCookies(modLogin, modJar)
  const modBody = await modLogin.json()
  assert.equal(modBody.user.admin_role, 'operator')

  // Moderator cannot start rounds or create organizers (403)
  const modForbidden = await fetch(`${API_BASE}/admin.php?action=round-start`, {
    method: 'POST',
    headers: { Cookie: cookieHeader(modJar), 'Content-Type': 'application/json' },
    body: JSON.stringify({ no: 1 }),
  })
  assert.equal(modForbidden.status, 403)

  // 6. Team login on Device 1 & Strict 1-Device Lock enforcement on Device 2
  const dev1Jar = {}
  const tLogin1 = await fetch(`${API_BASE}/auth.php?action=team-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ team_code: team1.team_code, password: team1.password_plain }),
  })
  assert.equal(tLogin1.status, 200)
  extractCookies(tLogin1, dev1Jar)

  // Device 2 (empty cookie jar) must be blocked with 423 Locked!
  const tLogin2Blocked = await fetch(`${API_BASE}/auth.php?action=team-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ team_code: team1.team_code, password: team1.password_plain }),
  })
  assert.equal(tLogin2Blocked.status, 423)

  // Organizer unlocks team1's device -> Device 2 can now log in and Device 1 is signed out
  const unlockRes = await adminFetch('/admin.php?action=team-unlock', {
    method: 'POST',
    body: JSON.stringify({ id: team1.id }),
  })
  assert.equal(unlockRes.status, 200)

  const dev2Jar = {}
  const tLogin2Ok = await fetch(`${API_BASE}/auth.php?action=team-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ team_code: team1.team_code, password: team1.password_plain }),
  })
  assert.equal(tLogin2Ok.status, 200)
  extractCookies(tLogin2Ok, dev2Jar)

  // 7. Start Round 1 and play on Device 2
  const startRes = await adminFetch('/admin.php?action=round-start', {
    method: 'POST',
    body: JSON.stringify({ no: 1 }),
  })
  assert.equal(startRes.status, 200)

  const stateRes = await fetch(`${API_BASE}/play.php?action=state`, {
    headers: { Cookie: cookieHeader(dev2Jar) },
  })
  assert.equal(stateRes.status, 200)
  const state = await stateRes.json()
  assert.equal(state.eligible, true)
  assert.equal(state.captcha.step_no, 1)
  assert.ok(state.captcha.image.startsWith('data:image/png;base64,'))

  // Delta poll with known_captcha_id + known_team omits image & members
  const deltaRes = await fetch(
    `${API_BASE}/play.php?action=state&known_captcha_id=${state.captcha.id}&known_team=1`,
    { headers: { Cookie: cookieHeader(dev2Jar) } },
  )
  assert.equal(deltaRes.status, 200)
  const delta = await deltaRes.json()
  assert.equal(delta.captcha.id, state.captcha.id)
  assert.equal(delta.captcha.unchanged, true)
  assert.equal(delta.captcha.image, undefined)
  assert.equal(delta.team.members, undefined)

  // Skip captcha #1 -> adds 20s penalty
  const skipRes = await fetch(`${API_BASE}/play.php?action=skip`, {
    method: 'POST',
    headers: { Cookie: cookieHeader(dev2Jar), 'Content-Type': 'application/json' },
    body: JSON.stringify({ captcha_id: state.captcha.id }),
  })
  assert.equal(skipRes.status, 200)
  const skipBody = await skipRes.json()
  assert.equal(skipBody.result, 'skipped')
  assert.equal(skipBody.penalty_s, 20)

  // 8. Export teams backup (.json), end round, and restore backup cleanly
  const backupRes = await adminFetch('/admin.php?action=teams-backup-export')
  assert.equal(backupRes.status, 200)
  const backup = await backupRes.json()
  assert.equal(backup.teams.length, 2)
  assert.equal(backup.participants.length, 6)

  const endRes = await adminFetch('/admin.php?action=round-end', {
    method: 'POST',
    body: JSON.stringify({ no: 1 }),
  })
  assert.equal(endRes.status, 200)

  const restoreRes = await adminFetch('/admin.php?action=teams-backup-restore', {
    method: 'POST',
    body: JSON.stringify(backup),
  })
  assert.equal(restoreRes.status, 200)
  const restored = await restoreRes.json()
  assert.equal(restored.teams, 2)
  assert.equal(restored.participants, 6)
})
