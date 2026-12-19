// Forminator CSV Parser & AIUB Student ID / BD Phone Normalizer
// Tailored directly to the AIUBCC Jarvis Forminator export format:
//   Submission ID | Submission Time | Name - First Name | Name - Last Name | ID | Email | Phone | Contest

function normalizeKey(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
}

export function formatStudentId(rawId) {
  if (!rawId) return ''
  const cleaned = String(rawId).trim()
  if (/^\d{2}-\d{5}-\d{1}$/.test(cleaned)) return cleaned
  const digitsOnly = cleaned.replace(/\D/g, '')
  if (digitsOnly.length === 8) {
    return `${digitsOnly.slice(0, 2)}-${digitsOnly.slice(2, 7)}-${digitsOnly.slice(7, 8)}`
  }
  return cleaned
}

export function formatPhone(rawPhone) {
  if (!rawPhone) return ''
  const cleaned = String(rawPhone).trim()
  // Restore leading 0 if Excel stripped it from a 10-digit BD mobile number (e.g. 1316524859 -> 01316524859)
  if (/^1[3-9]\d{8}$/.test(cleaned)) return `0${cleaned}`
  return cleaned
}

function normalizeLastName(value) {
  const normalized = String(value || '').trim()
  return /^(?:do\s*n['’]?t|does\s*n['’]?t|do\s*not)\s+have$/i.test(normalized) ? '' : normalized
}

// RFC-4180 compliant CSV tokenizer (supports quoted commas and newlines inside Forminator fields)
export function parseCsvMatrix(text) {
  const rows = []
  let row = []
  let cur = ''
  let inQuotes = false
  const src = String(text || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')

  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (ch === '"') {
      if (inQuotes && src[i + 1] === '"') {
        cur += '"'
        i++
      } else {
        inQuotes = !inQuotes
      }
    } else if (ch === ',' && !inQuotes) {
      row.push(cur.trim())
      cur = ''
    } else if (ch === '\n' && !inQuotes) {
      row.push(cur.trim())
      if (row.some((cell) => cell !== '')) rows.push(row)
      row = []
      cur = ''
    } else {
      cur += ch
    }
  }
  row.push(cur.trim())
  if (row.some((cell) => cell !== '')) rows.push(row)
  return rows
}

const ALIASES = {
  submission_id: ['submissionid', 'submission', 'subid', 'entryid', 'responseid', 'serial', 'row'],
  submission_time: ['submissiontime', 'submittedat', 'timestamp', 'date'],
  student_id: ['studentid', 'aiubid', 'universityid', 'academicid', 'id', 'roll', 'registrationid'],
  first_name: ['namefirstname', 'firstname', 'first', 'firstnameaiubformat', 'nameaiubformatfirst'],
  last_name: ['namelastname', 'lastname', 'last', 'lastnameaiubformat', 'nameaiubformatlast'],
  full_name: [
    'name',
    'fullname',
    'participantname',
    'studentname',
    'applicantname',
    'nameaiubformat',
    'nameaiubformatfirstnamelast',
    'nameaiubformatfirstnamenameaiubformatlast',
  ],
  email: ['email', 'emailaddress', 'mail', 'aiubemail', 'studentemail'],
  phone: ['phone', 'phonenumber', 'contactnumber', 'contact', 'mobile', 'mobilenumber', 'whatsapp'],
  contest: ['contest', 'contests', 'event', 'events', 'segment', 'category', 'game'],
  department: ['department', 'dept', 'program', 'faculty', 'major'],
}

function matchColumnIndex(normHeaders, patterns, { exclude = [], allowSubstring = true } = {}) {
  const excluded = new Set(exclude)
  // 1. Exact normalized match
  for (const p of patterns) {
    const idx = normHeaders.findIndex((h, i) => !excluded.has(i) && h === p)
    if (idx !== -1) return idx
  }
  // 2. Substring fallback (only for patterns >= 4 chars, avoiding false hits)
  if (!allowSubstring) return -1
  for (const p of patterns) {
    if (p.length < 4) continue
    const idx = normHeaders.findIndex((h, i) => !excluded.has(i) && h.includes(p))
    if (idx !== -1) return idx
  }
  return -1
}

export function parseForminatorCsv(csvText, { filterCaptchaContest = true, contestFilter = null } = {}) {
  const matrix = parseCsvMatrix(csvText)
  if (!matrix.length) {
    return { valid: [], rejected: [], filteredOut: 0, hasContestCol: false, contestOptions: [], headers: [] }
  }

  const firstRow = matrix[0]
  const normFirst = firstRow.map(normalizeKey)

  const hasHeader = normFirst.some((h) =>
    ['id', 'student', 'name', 'email', 'phone', 'contact', 'contest', 'segment', 'category', 'submission'].some((kw) =>
      h.includes(kw),
    ),
  )

  const headers = hasHeader ? firstRow : ['ID', 'Name', 'Email', 'Phone']
  const normHeaders = headers.map(normalizeKey)
  const startRow = hasHeader ? 1 : 0

  const subIdIdx = hasHeader ? matchColumnIndex(normHeaders, ALIASES.submission_id) : -1
  const subTimeIdx = hasHeader ? matchColumnIndex(normHeaders, ALIASES.submission_time) : -1
  const excludedIdCols = hasHeader
    ? normHeaders
        .map((h, i) => (ALIASES.submission_id.some((p) => h === p || (p.length >= 4 && h.includes(p))) ? i : -1))
        .filter((i) => i >= 0)
    : []

  // Match First Name & Last Name BEFORE Full Name so "Name - First Name" is never mistaken for Full Name!
  const firstIdx = hasHeader ? matchColumnIndex(normHeaders, ALIASES.first_name) : -1
  const lastIdx = hasHeader
    ? matchColumnIndex(normHeaders, ALIASES.last_name, { exclude: [firstIdx] })
    : -1
  const fullIdx = hasHeader
    ? matchColumnIndex(normHeaders, ALIASES.full_name, {
        exclude: [firstIdx, lastIdx],
        allowSubstring: false, // prevent 'name' from matching 'namefirstname' or 'teamname'
      })
    : 1

  // Exclude Submission ID / Entry ID / Serial / Row columns so 'Student ID' or 'ID' matches the actual AIUB ID column
  const idIdx = hasHeader
    ? matchColumnIndex(normHeaders, ALIASES.student_id, { exclude: excludedIdCols })
    : 0

  const emailIdx = hasHeader ? matchColumnIndex(normHeaders, ALIASES.email) : 2
  const phoneIdx = hasHeader ? matchColumnIndex(normHeaders, ALIASES.phone) : 3
  const contestIdx = hasHeader ? matchColumnIndex(normHeaders, ALIASES.contest) : -1
  const deptIdx = hasHeader ? matchColumnIndex(normHeaders, ALIASES.department) : -1

  const mappedIndices = new Set(
    [idIdx, fullIdx, firstIdx, lastIdx, emailIdx, phoneIdx, deptIdx].filter((i) => i >= 0),
  )

  const valid = []
  const rejected = []
  let filteredOut = 0
  const seenIds = new Set()
  const contestOptionsSet = new Set()

  for (let r = startRow; r < matrix.length; r++) {
    const cols = matrix[r]

    const contestVal = contestIdx >= 0 ? String(cols[contestIdx] || '').trim() : ''
    if (contestVal) contestOptionsSet.add(contestVal)

    // Contest filter: explicit contestFilter ('all', 'captcha', or exact contest name) or legacy filterCaptchaContest
    if (contestIdx >= 0 && contestVal) {
      const effectiveFilter = contestFilter !== null ? contestFilter : filterCaptchaContest ? 'captcha' : 'all'
      if (effectiveFilter === 'captcha') {
        if (!contestVal.toLowerCase().includes('captcha')) {
          filteredOut++
          continue
        }
      } else if (effectiveFilter !== 'all') {
        if (contestVal.toLowerCase() !== String(effectiveFilter).toLowerCase()) {
          filteredOut++
          continue
        }
      }
    }

    const rawId = (idIdx >= 0 ? cols[idIdx] : cols[0]) || ''
    const student_id = formatStudentId(rawId)

    const idLower = student_id.toLowerCase()
    if (idLower.includes('deadline') || idLower.includes('total')) continue

    const first = firstIdx >= 0 ? String(cols[firstIdx] || '').trim() : ''
    const last = lastIdx >= 0 ? normalizeLastName(cols[lastIdx] || '') : ''
    let name = ''
    if (first || last) {
      name = [first, last].filter(Boolean).join(' ').trim()
    }
    if (!name && fullIdx >= 0) {
      name = String(cols[fullIdx] || '').trim()
    }
    if (!name && !hasHeader && cols[1]) {
      name = String(cols[1]).trim()
    }

    if (!student_id || !/^[A-Za-z0-9-]{3,32}$/.test(student_id)) {
      rejected.push({ row: r + 1, student_id: rawId || '—', name: name || '—', reason: 'Missing or invalid ID' })
      continue
    }
    if (!name) {
      rejected.push({ row: r + 1, student_id, name: '—', reason: 'Missing participant name' })
      continue
    }
    if (seenIds.has(idLower)) {
      rejected.push({ row: r + 1, student_id, name, reason: 'Duplicate ID in CSV' })
      continue
    }
    seenIds.add(idLower)

    const email = emailIdx >= 0 ? String(cols[emailIdx] || '').trim() : ''
    const phone = phoneIdx >= 0 ? formatPhone(cols[phoneIdx] || '') : ''
    const department = deptIdx >= 0 ? String(cols[deptIdx] || '').trim() : ''

    const extra = {}
    if (hasHeader) {
      if (subIdIdx >= 0 && cols[subIdIdx]) extra['Submission ID'] = cols[subIdIdx]
      if (subTimeIdx >= 0 && cols[subTimeIdx]) extra['Submission Time'] = cols[subTimeIdx]
      if (contestVal) extra['Contest'] = contestVal
      headers.forEach((h, cIdx) => {
        if (
          !mappedIndices.has(cIdx) &&
          cIdx !== subIdIdx &&
          cIdx !== subTimeIdx &&
          cIdx !== contestIdx &&
          h &&
          cols[cIdx]
        ) {
          extra[h] = cols[cIdx]
        }
      })
    }

    valid.push({
      student_id,
      name,
      email: email || null,
      phone: phone || null,
      department: department || null,
      extra: Object.keys(extra).length ? extra : null,
    })
  }

  return {
    valid,
    rejected,
    filteredOut,
    hasContestCol: contestIdx >= 0,
    contestOptions: [...contestOptionsSet],
    headers,
  }
}
