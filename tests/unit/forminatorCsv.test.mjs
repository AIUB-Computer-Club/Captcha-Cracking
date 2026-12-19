import test from 'node:test'
import assert from 'node:assert/strict'
import { parseForminatorCsv, formatStudentId, formatPhone } from '../../frontend/src/utils/forminatorCsv.js'

test('parses exact AIUBCC Jarvis Forminator CSV columns accurately', () => {
  const sampleCsv = [
    'Submission ID,Submission Time,Name - First Name,Name - Last Name,ID,Email,Phone,Contest',
    '76,"Dec 8, 2026 @ 8:41 PM",Alice,Rahman,24-00001-1,alice@example.com,01700000001,Captcha Cracking',
    '75,"Dec 8, 2026 @ 7:09 PM",Bob,Chowdhury,24000022,bob@example.com,1700000002,Captcha Cracking',
    '74,"Dec 8, 2026 @ 6:15 PM",Other,Player,24-11111-1,other@example.com,01700000000,Treasure Hunt',
  ].join('\n')

  const res = parseForminatorCsv(sampleCsv, { filterCaptchaContest: true })
  assert.equal(res.hasContestCol, true)
  assert.equal(res.filteredOut, 1)
  assert.equal(res.rejected.length, 0)
  assert.equal(res.valid.length, 2)

  assert.equal(res.valid[0].name, 'Alice Rahman')
  assert.equal(res.valid[0].student_id, '24-00001-1')
  assert.equal(res.valid[0].email, 'alice@example.com')
  assert.equal(res.valid[0].phone, '01700000001')
  assert.equal(res.valid[0].extra['Submission ID'], '76')
  assert.equal(res.valid[0].extra['Contest'], 'Captcha Cracking')

  // Verify 8-digit ID normalization and Excel leading-zero phone restoration
  assert.equal(res.valid[1].name, 'Bob Chowdhury')
  assert.equal(res.valid[1].student_id, '24-00002-2')
  assert.equal(res.valid[1].phone, '01700000002')
})

test('imports all rows when filterCaptchaContest is disabled', () => {
  const sampleCsv = [
    'Submission ID,Submission Time,Name - First Name,Name - Last Name,ID,Email,Phone,Contest',
    '76,"Dec 8, 2026 @ 8:41 PM",Alice,Rahman,24-00001-1,alice@example.com,01700000001,Captcha Cracking',
    '74,"Dec 8, 2026 @ 6:15 PM",Other,Player,24-11111-1,other@example.com,01700000000,Treasure Hunt',
  ].join('\n')

  const res = parseForminatorCsv(sampleCsv, { filterCaptchaContest: false })
  assert.equal(res.filteredOut, 0)
  assert.equal(res.valid.length, 2)
})

test('handles "Don\'t have" last name placeholder cleanly', () => {
  const sampleCsv = [
    'Submission ID,Name - First Name,Name - Last Name,ID,Email',
    '10,Tanvir,Don\'t have,24-12345-1,tanvir@example.com',
  ].join('\n')

  const res = parseForminatorCsv(sampleCsv)
  assert.equal(res.valid.length, 1)
  assert.equal(res.valid[0].name, 'Tanvir')
  assert.equal(formatStudentId('24123451'), '24-12345-1')
  assert.equal(formatPhone('1712345678'), '01712345678')
})

test('strips UTF-8 BOM, excludes submission/row/serial columns, and filters by contestOptions', () => {
  const bomCsv = [
    '\uFEFFSubmission,Entry ID,Response ID,Serial,Row,Name - First Name,Name - Last Name,AIUB ID,Segment',
    '101,55,999,1,2,Nadia,Islam,24-55555-2,Captcha Cracking',
    '102,56,998,2,3,Rafi,Hasan,23-44444-1,Web Dev',
  ].join('\n')

  const res = parseForminatorCsv(bomCsv, { contestFilter: 'all' })
  assert.deepEqual(res.contestOptions, ['Captcha Cracking', 'Web Dev'])
  assert.equal(res.valid.length, 2)
  assert.equal(res.valid[0].student_id, '24-55555-2')
  assert.equal(res.valid[0].name, 'Nadia Islam')

  const filtered = parseForminatorCsv(bomCsv, { contestFilter: 'Web Dev' })
  assert.equal(filtered.valid.length, 1)
  assert.equal(filtered.valid[0].student_id, '23-44444-1')
})
