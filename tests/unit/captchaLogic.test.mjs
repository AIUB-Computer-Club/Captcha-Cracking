import test from 'node:test'
import assert from 'node:assert/strict'
import { generateCaptcha, verifyCaptchaSubmission } from '../../frontend/src/local/captcha.js'

test('all 8 local captcha types generate valid images and verify accurately', () => {
  for (const diff of ['easy', 'medium', 'hard', 'very_hard', 'extreme']) {
    for (const mode of ['text', 'math', 'grid', 'odd', 'dial', 'slider', 'sequence', 'sum']) {
      for (let step = 1; step <= 5; step++) {
        const c = generateCaptcha(diff, step, 0, true, mode)
        assert.equal(c.type, mode)
        assert.ok(c.image.startsWith('data:image/svg+xml'), `Expected image for ${mode}`)
        assert.ok(verifyCaptchaSubmission(c, diff, c.text), `Exact answer failed for ${mode}/${diff}`)

        if (mode === 'grid') {
          const idxs = c.text.split(',').map(Number)
          assert.ok(idxs.length >= 3 && idxs.length <= 6)
          assert.ok(verifyCaptchaSubmission(c, diff, [...idxs].reverse().join(',')), 'Order should not matter for grid')
          assert.equal(verifyCaptchaSubmission(c, diff, '99'), false)
        } else if (mode === 'odd') {
          const maxCount = diff === 'easy' ? 9 : 12
          const idx = Number(c.text)
          assert.ok(idx >= 0 && idx < maxCount)
          assert.equal(verifyCaptchaSubmission(c, diff, String((idx + 1) % maxCount)), false)
        } else if (mode === 'dial') {
          const exp = Number(c.text)
          assert.ok(verifyCaptchaSubmission(c, diff, String((exp + 2) % 360)), 'Within tolerance should pass')
          assert.equal(verifyCaptchaSubmission(c, diff, String((exp + 90) % 360)), false)
        } else if (mode === 'slider') {
          const targetX = Number(c.text)
          assert.ok(c.meta.piece.startsWith('data:image/svg+xml'))
          assert.ok(verifyCaptchaSubmission(c, diff, String(targetX + 2)))
          assert.equal(verifyCaptchaSubmission(c, diff, String(targetX + 45)), false)
        } else if (mode === 'sequence') {
          const pts = c.text.split(';')
          assert.ok(pts.length >= 4 && pts.length <= 6)
          assert.equal(verifyCaptchaSubmission(c, diff, [...pts].reverse().join(';')), false)
          assert.equal(verifyCaptchaSubmission(c, diff, '0,0'), false)
        } else if (mode === 'sum') {
          const idxs = c.text.split(',').map(Number)
          assert.ok(idxs.length >= 3 && idxs.length <= 4)
          assert.ok(verifyCaptchaSubmission(c, diff, [...idxs].reverse().join(',')), 'Order should not matter for sum')
          assert.equal(verifyCaptchaSubmission(c, diff, '99'), false)
        } else if (mode === 'math') {
          assert.equal(verifyCaptchaSubmission(c, diff, String(Number(c.text) + 1)), false)
        } else if (mode === 'text') {
          if (['hard', 'very_hard', 'extreme'].includes(diff)) {
            assert.equal(verifyCaptchaSubmission(c, diff, c.text.toLowerCase() === c.text ? c.text.toUpperCase() : c.text.toLowerCase()), false)
          } else {
            assert.ok(verifyCaptchaSubmission(c, diff, c.text.toLowerCase()))
          }
        }
      }
    }
  }
})

test('multi-stage mixed sequence rotates distinctly across stages', () => {
  const s1 = generateCaptcha('medium', 1, 15, true, 'mixed', 1, 2)
  const s2 = generateCaptcha('medium', 1, 15, true, 'mixed', 2, 2)
  assert.notEqual(s1.type, s2.type)
  assert.equal(s2.stage, 2)
  assert.equal(s2.total_stages, 2)
})
