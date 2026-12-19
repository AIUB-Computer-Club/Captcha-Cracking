// Local preview progressive captcha generator (mirrors backend/private/captcha.php).
// In production (`VITE_API_MODE=server`), captchas are rendered server-side via PHP GD as flattened raster PNGs.
import GLYPHS from './glyphs.json' with { type: 'json' }

const SAFE_UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const MIXED = 'ABCDEFGHJKLMNPQRSTUVWXYZabdefghjkmnpqrstuvwxyz23456789'
const CONFUSING = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz0123456789'

const lerp = (a, b, t) => a + (b - a) * t

export function getCaptchaSpec(difficulty, step = 1, target = 15, progressive = true) {
  const den = target > 1 ? target - 1 : 25
  const p = progressive ? Math.max(0, Math.min(1, (step - 1) / den)) : 0.5
  if (difficulty === 'extreme') {
    return {
      difficulty: 'extreme',
      progress: p,
      chars: CONFUSING,
      caseSensitive: true,
      length: Math.round(lerp(10, 12, p)),
      rotate: lerp(38, 52, p),
      skew: lerp(25, 36, p),
      scale: [0.66, 1.32],
      overlap: lerp(0.34, 0.44, p),
      jitterY: lerp(15, 20, p),
      lines: Math.round(lerp(9, 12, p)),
      occluders: Math.round(lerp(3, 4, p)),
      dots: Math.round(lerp(280, 380, p)),
      decoys: Math.round(lerp(10, 14, p)),
      hollow: lerp(0.3, 0.48, p),
      distort: Math.round(lerp(9, 14, p)),
      palette: 'similar',
    }
  }
  if (difficulty === 'very_hard') {
    return {
      difficulty: 'very_hard',
      progress: p,
      chars: CONFUSING,
      caseSensitive: true,
      length: Math.round(lerp(9, 11, p)),
      rotate: lerp(34, 48, p),
      skew: lerp(22, 32, p),
      scale: [0.68, 1.28],
      overlap: lerp(0.3, 0.4, p),
      jitterY: lerp(13, 18, p),
      lines: Math.round(lerp(8, 11, p)),
      occluders: Math.round(lerp(2, 4, p)),
      dots: Math.round(lerp(220, 320, p)),
      decoys: Math.round(lerp(8, 12, p)),
      hollow: lerp(0.24, 0.4, p),
      distort: Math.round(lerp(8, 13, p)),
      palette: 'similar',
    }
  }
  if (difficulty === 'hard') {
    return {
      difficulty: 'hard',
      progress: p,
      chars: CONFUSING,
      caseSensitive: true,
      length: Math.round(lerp(8, 10, p)),
      rotate: lerp(30, 44, p),
      skew: lerp(18, 28, p),
      scale: [0.72, 1.26],
      overlap: lerp(0.26, 0.36, p),
      jitterY: lerp(12, 17, p),
      lines: Math.round(lerp(7, 10, p)),
      occluders: Math.round(lerp(2, 3, p)),
      dots: Math.round(lerp(170, 260, p)),
      decoys: Math.round(lerp(6, 10, p)),
      hollow: lerp(0.18, 0.34, p),
      distort: Math.round(lerp(7, 12, p)),
      palette: 'similar',
    }
  }
  if (difficulty === 'medium') {
    return {
      difficulty: 'medium',
      progress: p,
      chars: MIXED,
      caseSensitive: false,
      length: Math.round(lerp(7, 8, p)),
      rotate: lerp(22, 34, p),
      skew: lerp(12, 20, p),
      scale: [0.8, 1.2],
      overlap: lerp(0.2, 0.3, p),
      jitterY: lerp(9, 14, p),
      lines: Math.round(lerp(5, 7, p)),
      occluders: Math.round(lerp(1, 2, p)),
      dots: Math.round(lerp(95, 170, p)),
      decoys: Math.round(lerp(4, 7, p)),
      hollow: lerp(0.08, 0.22, p),
      distort: Math.round(lerp(5, 9, p)),
      palette: 'mixed',
    }
  }
  return {
    difficulty: 'easy',
    progress: p,
    chars: SAFE_UPPER,
    caseSensitive: false,
    length: Math.round(lerp(6, 7, p)),
    rotate: lerp(12, 24, p),
    skew: lerp(6, 13, p),
    scale: [0.88, 1.12],
    overlap: lerp(0.1, 0.2, p),
    jitterY: lerp(5, 10, p),
    lines: Math.round(lerp(3, 5, p)),
    occluders: 1,
    dots: Math.round(lerp(45, 95, p)),
    decoys: Math.round(lerp(1, 3, p)),
    hollow: 0,
    distort: Math.round(lerp(2, 5, p)),
    palette: 'dark',
  }
}

const W = 380
const H = 130
const FONT_SIZE = 74

function rng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const f1 = (n) => Math.round(n * 10) / 10

export function randomSeed() {
  return crypto.getRandomValues(new Uint32Array(1))[0]
}

export function randomText(spec) {
  const buf = crypto.getRandomValues(new Uint32Array(16))
  let t = ''
  for (let i = 0; i < spec.length; i++) t += spec.chars[buf[i] % spec.chars.length]
  return t
}

function glyphPath(ch, size, { cx, cy, rot, skew, sx, sy }) {
  const g = GLYPHS[ch] || GLYPHS.A
  const k0 = size / 100
  const [x1, y1, x2, y2] = g.b
  const ox = ((x1 + x2) / 2) * k0
  const oy = ((y1 + y2) / 2) * k0
  const r = (rot * Math.PI) / 180
  const k = Math.tan((skew * Math.PI) / 180)
  const cos = Math.cos(r)
  const sin = Math.sin(r)
  const tf = (x, y) => {
    let X = (x * k0 - ox) * sx
    const Y = (y * k0 - oy) * sy
    X += k * Y
    return `${f1(cx + X * cos - Y * sin)} ${f1(cy + X * sin + Y * cos)}`
  }
  let d = ''
  for (const c of g.c) {
    if (c[0] === 'M' || c[0] === 'L') d += c[0] + tf(c[1], c[2])
    else if (c[0] === 'Q') d += `Q${tf(c[1], c[2])} ${tf(c[3], c[4])}`
    else if (c[0] === 'C') d += `C${tf(c[1], c[2])} ${tf(c[3], c[4])} ${tf(c[5], c[6])}`
    else d += 'Z'
  }
  return { d, width: (x2 - x1) * k0 * sx, height: (y2 - y1) * k0 * sy }
}

export function renderCaptchaImage(text, spec, seed) {
  const R = rng(seed)
  const rand = (a, b) => a + R() * (b - a)
  const randInt = (a, b) => Math.floor(rand(a, b + 1))
  const pick = (s) => s[Math.floor(R() * s.length)]
  const curve = (x0, x1) => {
    const y = () => f1(rand(10, H - 10))
    return `M${f1(x0)} ${y()} C${f1(rand(W * 0.2, W * 0.45))} ${y()} ${f1(rand(W * 0.55, W * 0.8))} ${y()} ${f1(x1)} ${y()}`
  }

  const hue = rand(0, 360)
  const pal =
    spec.palette === 'dark'
      ? {
          bg: ['#f4efe1', '#ebe4d2'],
          text: () => `hsl(${f1(rand(0, 360))},45%,${f1(rand(18, 30))}%)`,
          noise: () => `hsl(${f1(rand(0, 360))},35%,${f1(rand(35, 55))}%)`,
        }
      : spec.palette === 'mixed'
        ? {
            bg: [`hsl(${f1(hue)},35%,92%)`, `hsl(${f1((hue + 60) % 360)},35%,85%)`],
            text: () => `hsl(${f1(rand(0, 360))},60%,${f1(rand(22, 40))}%)`,
            noise: () => `hsl(${f1(rand(0, 360))},55%,${f1(rand(30, 60))}%)`,
          }
        : {
            bg: [`hsl(${f1(hue)},30%,88%)`, `hsl(${f1((hue + 25) % 360)},40%,76%)`],
            text: () => `hsl(${f1(hue + rand(-30, 30))},55%,${f1(rand(20, 38))}%)`,
            noise: () => `hsl(${f1(hue + rand(-35, 35))},50%,${f1(rand(22, 48))}%)`,
          }

  const parts = [
    `<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="${rand(0, 1).toFixed(2)}"><stop offset="0" stop-color="${pal.bg[0]}"/><stop offset="1" stop-color="${pal.bg[1]}"/></linearGradient></defs>`,
    `<rect width="${W}" height="${H}" fill="url(#bg)"/>`,
  ]
  if (spec.palette !== 'dark')
    for (let i = 0; i < 3; i++)
      parts.push(`<path d="${curve(-20, W + 20)}" stroke="${pal.noise()}" stroke-opacity="0.18" stroke-width="${randInt(14, 30)}" fill="none"/>`)

  for (let i = 0; i < spec.decoys; i++) {
    const g = glyphPath(pick(spec.chars), FONT_SIZE * rand(0.4, 0.7), {
      cx: rand(10, W - 10),
      cy: rand(15, H - 15),
      rot: rand(-60, 60),
      skew: rand(-20, 20),
      sx: 1,
      sy: 1,
    })
    parts.push(`<path d="${g.d}" fill="${pal.text()}" fill-opacity="${rand(0.18, 0.35).toFixed(2)}"/>`)
  }
  for (let i = 0; i < spec.dots; i++)
    parts.push(
      `<circle cx="${f1(rand(0, W))}" cy="${f1(rand(0, H))}" r="${f1(rand(0.6, 2.2))}" fill="${pal.noise()}" fill-opacity="${rand(0.3, 0.8).toFixed(2)}"/>`,
    )
  for (let i = 0; i < Math.ceil(spec.lines / 2); i++)
    parts.push(`<path d="${curve(0, W)}" stroke="${pal.noise()}" stroke-width="${f1(rand(1, 2.2))}" fill="none"/>`)

  const glyphs = [...text].map((ch) => {
    const s = rand(spec.scale[0], spec.scale[1])
    const t = { rot: rand(-spec.rotate, spec.rotate), skew: rand(-spec.skew, spec.skew), sx: s * rand(0.85, 1.15), sy: s * rand(0.9, 1.1) }
    const m = glyphPath(ch, FONT_SIZE, { cx: 0, cy: 0, ...t })
    return { ch, t, w: m.width, h: m.height }
  })
  const gap = (g) => g.w * (1 - spec.overlap)
  const total = glyphs.reduce((a, g) => a + gap(g), 0)
  const maxH = Math.max(...glyphs.map((g) => g.h))
  const fit = Math.min((W * 0.84) / total, (H * 0.62) / maxH)
  let x = (W - total * fit) / 2
  for (const g of glyphs) {
    const cx = x + (gap(g) * fit) / 2
    x += gap(g) * fit
    const t = { ...g.t, sx: g.t.sx * fit, sy: g.t.sy * fit }
    const { d: path } = glyphPath(g.ch, FONT_SIZE, { cx, cy: H / 2 + rand(-spec.jitterY, spec.jitterY), ...t })
    const color = pal.text()
    if (R() < spec.hollow) parts.push(`<path d="${path}" fill="none" stroke="${color}" stroke-width="${f1(2.4 * fit + 0.6)}"/>`)
    else parts.push(`<path d="${path}" fill="${color}"/>`)
  }
  for (let i = 0; i < Math.floor(spec.lines / 2); i++)
    parts.push(`<path d="${curve(0, W)}" stroke="${pal.noise()}" stroke-width="${f1(rand(1, 2.2))}" fill="none"/>`)
  for (let i = 0; i < spec.occluders; i++)
    parts.push(
      `<path d="${curve(rand(0, 40), W - rand(0, 40))}" stroke="${pal.text()}" stroke-width="${f1(rand(2, 3.2))}" stroke-linecap="round" fill="none"/>`,
    )

  let body = parts.join('')
  if (spec.distort) {
    const freq = rand(0.012, 0.022).toFixed(4)
    body = `<defs><filter id="w" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="turbulence" baseFrequency="${freq}" numOctaves="2" seed="${randInt(1, 9999)}"/><feDisplacementMap in="SourceGraphic" scale="${spec.distort}" xChannelSelector="R" yChannelSelector="G"/></filter></defs><g filter="url(#w)">${body}</g>`
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${body}</svg>`
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}

export const CAPTCHA_TYPES = ['text', 'grid', 'slider', 'math', 'sequence', 'odd', 'sum', 'dial']
export const CAPTCHA_MODES = ['mixed', 'text', 'math', 'grid', 'photo', 'odd', 'dial', 'slider', 'sequence', 'sum']

export function captchaTypeForStep(mode, step, stage = 1, totalStages = 1) {
  // Photo Grid needs the server photo pack; local preview mode uses the shape grid instead.
  if (mode === 'photo') return 'grid'
  if (mode && mode !== 'mixed' && CAPTCHA_TYPES.includes(mode)) return mode
  const slot = (step - 1) * Math.max(1, totalStages) + (stage - 1)
  return CAPTCHA_TYPES[slot % CAPTCHA_TYPES.length]
}

export function normalizeAnswer(difficulty, text) {
  const t = String(text ?? '').replace(/\s+/g, '')
  return ['hard', 'very_hard', 'extreme'].includes(difficulty) ? t : t.toLowerCase()
}

function generateMathLocal(spec, seed) {
  const R = rng(seed)
  const rInt = (a, b) => Math.floor(a + R() * (b - a + 1))
  const d = spec.difficulty
  if (['hard', 'very_hard', 'extreme'].includes(d)) {
    const xVal = rInt(4, 13)
    const yVal = rInt(3, 12)
    const k = rInt(2, 4)
    const ans = k * xVal + yVal
    const line1 = `2▲ + ■ = ${2 * xVal + yVal}`
    const line2 = `▲ + ■ = ${xVal + yVal}`
    const line3 = `${k}▲ + ■ = ?`
    const hue = Math.floor(R() * 360)
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="hsl(${hue},30%,90%)"/><text x="190" y="38" text-anchor="middle" font-family="monospace" font-size="22" font-weight="700" fill="hsl(${(hue + 180) % 360},55%,24%)">${line1}</text><text x="190" y="72" text-anchor="middle" font-family="monospace" font-size="22" font-weight="700" fill="hsl(${(hue + 180) % 360},55%,24%)">${line2}</text><text x="190" y="108" text-anchor="middle" font-family="monospace" font-size="24" font-weight="800" fill="#111">${line3}</text></svg>`
    return {
      type: 'math',
      text: String(ans),
      dup_key: `math:${seed}:${ans}`,
      prompt: 'Solve the symbol equations for ?',
      image: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`,
      meta: null,
      caseSensitive: false,
    }
  }
  let ans, expr
  if (d === 'easy') {
    const a = rInt(3, 11)
    const b = rInt(2, 9)
    const c = rInt(2, 16)
    const plus = R() > 0.5
    ans = plus ? a * b + c : a * b - c
    expr = `${a}x${b}${plus ? '+' : '-'}${c}`
  } else {
    const a = rInt(3, 11)
    const b = rInt(2, 9)
    const c = rInt(2, 7)
    const dVal = rInt(1, 14)
    const plus = R() > 0.5
    ans = plus ? (a + b) * c + dVal : (a + b) * c - dVal
    expr = `(${a}+${b})x${c}${plus ? '+' : '-'}${dVal}`
  }
  return {
    type: 'math',
    text: String(ans),
    dup_key: `math:${seed}:${ans}`,
    prompt: 'Solve the distorted math expression',
    image: renderCaptchaImage(expr, { ...spec, overlap: 0.04, hollow: 0 }, seed),
    meta: null,
    caseSensitive: false,
  }
}

function svgShape(shape, cx, cy, r, rotDeg, fill, hollow = false) {
  const rad = (rotDeg * Math.PI) / 180
  if (shape === 'circle') {
    return hollow
      ? `<circle cx="${cx}" cy="${cy}" r="${r * 0.9}" fill="none" stroke="${fill}" stroke-width="4"/>`
      : `<circle cx="${cx}" cy="${cy}" r="${r * 0.9}" fill="${fill}"/>`
  }
  const pts = []
  if (shape === 'star') {
    for (let i = 0; i < 10; i++) {
      const a = rad + (i * Math.PI) / 5 - Math.PI / 2
      const len = i % 2 === 0 ? r : r * 0.44
      pts.push(`${f1(cx + Math.cos(a) * len)},${f1(cy + Math.sin(a) * len)}`)
    }
  } else if (shape === 'triangle') {
    for (let i = 0; i < 3; i++) {
      const a = rad + (i * 2 * Math.PI) / 3 - Math.PI / 2
      pts.push(`${f1(cx + Math.cos(a) * r)},${f1(cy + Math.sin(a) * r)}`)
    }
  } else if (shape === 'square') {
    for (let i = 0; i < 4; i++) {
      const a = rad + (i * Math.PI) / 2 + Math.PI / 4
      pts.push(`${f1(cx + Math.cos(a) * r)},${f1(cy + Math.sin(a) * r)}`)
    }
  } else if (shape === 'hexagon') {
    for (let i = 0; i < 6; i++) {
      const a = rad + (i * Math.PI) / 3
      pts.push(`${f1(cx + Math.cos(a) * r)},${f1(cy + Math.sin(a) * r)}`)
    }
  } else if (shape === 'arrow') {
    const base = [
      [0, -r],
      [r * 0.72, -r * 0.15],
      [r * 0.3, -r * 0.15],
      [r * 0.3, r * 0.92],
      [-r * 0.3, r * 0.92],
      [-r * 0.3, -r * 0.15],
      [-r * 0.72, -r * 0.15],
    ]
    const cos = Math.cos(rad)
    const sin = Math.sin(rad)
    for (const [bx, by] of base) pts.push(`${f1(cx + bx * cos - by * sin)},${f1(cy + bx * sin + by * cos)}`)
  }
  return hollow
    ? `<polygon points="${pts.join(' ')}" fill="none" stroke="${fill}" stroke-width="4"/>`
    : `<polygon points="${pts.join(' ')}" fill="${fill}"/>`
}

function svgOrbitDots(cx, cy, ringR, count, fill, offsetDeg = 0) {
  let out = ''
  for (let i = 0; i < count; i++) {
    const a = ((i * 360) / count + offsetDeg) * (Math.PI / 180)
    out += `<circle cx="${f1(cx + Math.cos(a) * ringR)}" cy="${f1(cy + Math.sin(a) * ringR)}" r="3.2" fill="${fill}"/>`
  }
  return out
}

function generateGridLocal(spec, seed) {
  const R = rng(seed)
  const d = spec.difficulty
  const cols = d === 'easy' ? 3 : 4
  const total = cols * cols
  const S = d === 'easy' ? 116 : 92
  const indices = Array.from({ length: total }, (_, i) => i).sort(() => R() - 0.5)
  const count = d === 'easy' ? 3 + Math.floor(R() * 2) : 4 + Math.floor(R() * 3)
  const correct = indices.slice(0, count).sort((a, b) => a - b)
  const set = new Set(correct)

  const parts = [`<rect width="${S * cols}" height="${S * cols}" fill="#eeebe0"/>`]
  let prompt

  if (['hard', 'very_hard', 'extreme'].includes(d)) {
    const polySides = { triangle: 3, square: 4, hexagon: 6 }
    const polyNames = ['triangle', 'square', 'hexagon']
    prompt = 'Select all tiles where DOTS equal POLYGON SIDES'
    for (let i = 0; i < total; i++) {
      const x = (i % cols) * S
      const y = Math.floor(i / cols) * S
      const hue = Math.floor(R() * 360)
      const col = `hsl(${(hue + 170) % 360},58%,28%)`
      parts.push(`<rect x="${x + 2}" y="${y + 2}" width="${S - 4}" height="${S - 4}" rx="6" fill="hsl(${hue},26%,88%)"/>`)
      const sh = polyNames[Math.floor(R() * polyNames.length)]
      const sides = polySides[sh]
      const dots = set.has(i) ? sides : [3, 4, 5, 6].filter((n) => n !== sides)[Math.floor(R() * 3)]
      parts.push(svgShape(sh, x + S / 2, y + S / 2, 22, R() * 50 - 25, col, R() > 0.5))
      parts.push(svgOrbitDots(x + S / 2, y + S / 2, 34, dots, col, R() * 360))
    }
  } else {
    const shapes = ['star', 'triangle', 'square', 'hexagon', 'circle']
    const labels = { star: 'Star', triangle: 'Triangle', square: 'Square', hexagon: 'Hexagon', circle: 'Circle' }
    const target = shapes[Math.floor(R() * shapes.length)]
    const others = shapes.filter((s) => s !== target)
    const wantHollow = R() > 0.5
    prompt = `Select all tiles with a ${wantHollow ? 'HOLLOW' : 'FILLED'} ${labels[target]}`
    for (let i = 0; i < total; i++) {
      const x = (i % cols) * S
      const y = Math.floor(i / cols) * S
      const hue = Math.floor(R() * 360)
      const col = `hsl(${(hue + 170) % 360},58%,28%)`
      parts.push(`<rect x="${x + 2}" y="${y + 2}" width="${S - 4}" height="${S - 4}" rx="6" fill="hsl(${hue},26%,88%)"/>`)
      let sh, hol
      if (set.has(i)) {
        sh = target
        hol = wantHollow
      } else if (R() < 0.45) {
        sh = target
        hol = !wantHollow
      } else {
        sh = others[Math.floor(R() * others.length)]
        hol = R() > 0.5
      }
      parts.push(svgShape(sh, x + S / 2, y + S / 2, d === 'easy' ? 28 : 23, R() * 70 - 35, col, hol))
    }
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${S * cols}" height="${S * cols}" viewBox="0 0 ${S * cols} ${S * cols}">${parts.join('')}</svg>`
  return {
    type: 'grid',
    text: correct.join(','),
    dup_key: `grid:${seed}`,
    prompt,
    image: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`,
    meta: { cols, rows: cols, count: total },
    caseSensitive: false,
  }
}

function generateOddLocal(spec, seed) {
  const R = rng(seed)
  const d = spec.difficulty
  const cols = d === 'easy' ? 3 : 4
  const rows = 3
  const total = cols * rows
  const WCell = d === 'easy' ? 116 : 96
  const HCell = 104
  const oddIdx = Math.floor(R() * total)
  const baseHue = Math.floor(R() * 360)
  const parts = [`<rect width="${WCell * cols}" height="${HCell * rows}" fill="#ebeef4"/>`]

  if (['hard', 'very_hard', 'extreme'].includes(d)) {
    const polySides = { triangle: 3, square: 4, hexagon: 6 }
    const polyNames = ['triangle', 'square', 'hexagon']
    for (let i = 0; i < total; i++) {
      const x = (i % cols) * WCell
      const y = Math.floor(i / cols) * HCell
      const col = `hsl(${(baseHue + 180) % 360},58%,28%)`
      parts.push(`<rect x="${x + 3}" y="${y + 3}" width="${WCell - 6}" height="${HCell - 6}" rx="6" fill="hsl(${baseHue},25%,89%)"/>`)
      const sh = polyNames[Math.floor(R() * polyNames.length)]
      const sides = polySides[sh]
      const dots = i === oddIdx ? [3, 4, 5, 6].filter((n) => n !== sides)[Math.floor(R() * 3)] : sides
      parts.push(svgShape(sh, x + WCell / 2, y + HCell / 2, 22, R() * 40 - 20, col, R() > 0.5))
      parts.push(svgOrbitDots(x + WCell / 2, y + HCell / 2, 34, dots, col, R() * 360))
    }
  } else {
    const shapes = ['star', 'triangle', 'square', 'hexagon']
    const main = shapes[Math.floor(R() * shapes.length)]
    const other = shapes.filter((s) => s !== main)[Math.floor(R() * (shapes.length - 1))]
    const baseDots = 3 + Math.floor(R() * 3)
    const oddDots = baseDots === 5 ? 4 : baseDots + 1
    for (let i = 0; i < total; i++) {
      const x = (i % cols) * WCell
      const y = Math.floor(i / cols) * HCell
      const col = `hsl(${(baseHue + 180) % 360},58%,28%)`
      parts.push(`<rect x="${x + 3}" y="${y + 3}" width="${WCell - 6}" height="${HCell - 6}" rx="6" fill="hsl(${baseHue},25%,89%)"/>`)
      const sh = d === 'medium' && i === oddIdx ? other : main
      const dots = d === 'easy' ? (i === oddIdx ? oddDots : baseDots) : baseDots
      const hol = d === 'medium' ? i === oddIdx : false
      parts.push(svgShape(sh, x + WCell / 2, y + HCell / 2, 24, R() * 40 - 20, col, hol))
      if (d === 'easy') parts.push(svgOrbitDots(x + WCell / 2, y + HCell / 2, 35, dots, col, R() * 360))
    }
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WCell * cols}" height="${HCell * rows}" viewBox="0 0 ${WCell * cols} ${HCell * rows}">${parts.join('')}</svg>`
  return {
    type: 'odd',
    text: String(oddIdx),
    dup_key: `odd:${seed}`,
    prompt: d === 'hard' ? 'Find the one tile breaking the rule (dots vs sides)' : 'Click the odd tile out',
    image: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`,
    meta: { cols, rows, count: total },
    caseSensitive: false,
  }
}

function generateDialLocal(spec, seed, step = 1, stage = 1) {
  const R = rng(seed)
  const variants = ['dot', 'ref', 'clock']
  const variant = variants[(step + stage) % 3]
  const d = spec.difficulty
  const tol = d === 'extreme' ? 2 : d === 'very_hard' ? 3 : d === 'hard' ? 4 : d === 'medium' ? 5 : 8
  const hue = Math.floor(R() * 360)
  const ticks = [0, 90, 180, 270]
    .map((deg) => {
      const r = ((deg - 90) * Math.PI) / 180
      return `<line x1="${f1(110 + Math.cos(r) * 80)}" y1="${f1(110 + Math.sin(r) * 80)}" x2="${f1(110 + Math.cos(r) * 90)}" y2="${f1(110 + Math.sin(r) * 90)}" stroke="#a59e8e" stroke-width="3"/>`
    })
    .join('')

  const pickSeparated = (goal) => {
    let init = 15 + Math.floor(R() * 330)
    for (let t = 0; t < 30; t++) {
      const sep = Math.min(Math.abs(goal - init), 360 - Math.abs(goal - init))
      if (sep >= 45) break
      init = 15 + Math.floor(R() * 330)
    }
    return init
  }

  const meta = { tolerance: tol, variant }
  let goalAngle, initialAngle, prompt

  if (variant === 'dot') {
    goalAngle = 18 + Math.floor(R() * 324)
    initialAngle = pickSeparated(goalAngle)
    const r = ((goalAngle - 90) * Math.PI) / 180
    const dx = f1(110 + Math.cos(r) * 90)
    const dy = f1(110 + Math.sin(r) * 90)
    const ringSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="220" height="220" viewBox="0 0 220 220"><circle cx="${dx}" cy="${dy}" r="11" fill="#ff463a"/><circle cx="${dx}" cy="${dy}" r="5" fill="#fff0dc"/></svg>`
    meta.ringImage = `data:image/svg+xml;utf8,${encodeURIComponent(ringSvg)}`
    meta.dialLabel = 'AIM TIP AT RED DOT'
    prompt = `Rotate the dial so the arrow points at the RED target dot (±${tol}°)`
  } else if (variant === 'ref') {
    const bands = [
      [25, 68],
      [112, 158],
      [202, 248],
      [292, 335],
    ]
    const b = bands[Math.floor(R() * bands.length)]
    goalAngle = b[0] + Math.floor(R() * (b[1] - b[0] + 1))
    initialAngle = pickSeparated(goalAngle)
    const refSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="150" height="150" viewBox="0 0 150 150"><rect width="150" height="150" fill="#e8ecf4"/><circle cx="75" cy="75" r="60" fill="none" stroke="#919baf" stroke-width="2"/>${svgShape('arrow', 75, 75, 40, goalAngle, `hsl(${(hue + 140) % 360},65%,30%)`)}</svg>`
    meta.refImage = `data:image/svg+xml;utf8,${encodeURIComponent(refSvg)}`
    meta.dialLabel = 'MATCH REFERENCE'
    prompt = `Rotate your dial to match the REFERENCE angle (±${tol}°)`
  } else {
    const hour = 1 + Math.floor(R() * 11)
    const half = R() > 0.5 ? 30 : 0
    goalAngle = hour * 30 + (half === 30 ? 15 : 0)
    initialAngle = pickSeparated(goalAngle)
    meta.dialLabel = '▲ 12:00 ▲'
    prompt = `Point the arrow to ${hour}:${half === 30 ? '30' : '00'} on a clock face (±${tol}°)`
  }

  const targetUserDeg = (((goalAngle - initialAngle) % 360) + 360) % 360
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="220" height="220" viewBox="0 0 220 220"><rect width="220" height="220" fill="#f2efe6"/><circle cx="110" cy="110" r="90" fill="none" stroke="#a59e8e" stroke-width="3"/>${ticks}${svgShape('arrow', 110, 110, 56, initialAngle, `hsl(${hue},65%,28%)`)}</svg>`
  return {
    type: 'dial',
    text: String(targetUserDeg),
    dup_key: `dial:${seed}`,
    prompt,
    image: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`,
    meta,
    caseSensitive: false,
  }
}

function generateSliderLocal(spec, seed) {
  const R = rng(seed)
  const WSlider = 360
  const HSlider = 190
  const PW = 52
  const PH = 52
  const d = spec.difficulty
  const tol = d === 'extreme' ? 2 : d === 'very_hard' ? 3 : d === 'hard' ? 4 : d === 'medium' ? 5 : 7
  const targetX = 110 + Math.floor(R() * 181)
  const pieceY = 18 + Math.floor(R() * (HSlider - PH - 36))
  const hue = Math.floor(R() * 360)

  const tiles = []
  for (let i = 0; i < 16; i++) {
    const cx = Math.floor(R() * WSlider)
    const cy = Math.floor(R() * HSlider)
    const rr = 22 + Math.floor(R() * 44)
    tiles.push(`<circle cx="${cx}" cy="${cy}" r="${rr}" fill="hsl(${(hue + i * 33) % 360},55%,${42 + (i % 4) * 10}%)" fill-opacity="0.72"/>`)
  }
  const jPath = `M6,6 H21 A7,7 0 1,1 31,6 H46 V21 A7,7 0 1,1 46,31 V46 H6 V31 A7,7 0 1,0 6,21 Z`
  const bgSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WSlider}" height="${HSlider}" viewBox="0 0 ${WSlider} ${HSlider}"><rect width="${WSlider}" height="${HSlider}" fill="hsl(${hue},40%,30%)"/>${tiles.join('')}<path d="${jPath}" transform="translate(${targetX},${pieceY})" fill="rgba(10,12,18,0.68)" stroke="#ffffff" stroke-width="2"/></svg>`
  const pieceSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${PW}" height="${PH}" viewBox="0 0 ${PW} ${PH}"><defs><clipPath id="jc"><path d="${jPath}"/></clipPath></defs><g clip-path="url(#jc)"><g transform="translate(${-targetX},${-pieceY})"><rect width="${WSlider}" height="${HSlider}" fill="hsl(${hue},40%,30%)"/>${tiles.join('')}</g></g><path d="${jPath}" fill="none" stroke="#ffd84d" stroke-width="2.5"/></svg>`

  return {
    type: 'slider',
    text: String(targetX),
    dup_key: `slider:${seed}`,
    prompt: 'Slide the puzzle piece into its matching cutout',
    image: `data:image/svg+xml;utf8,${encodeURIComponent(bgSvg)}`,
    meta: {
      w: WSlider,
      h: HSlider,
      pieceW: PW,
      pieceH: PH,
      pieceY,
      maxX: WSlider - PW,
      tolerance: tol,
      piece: `data:image/svg+xml;utf8,${encodeURIComponent(pieceSvg)}`,
    },
    caseSensitive: false,
  }
}

function generateSequenceLocal(spec, seed) {
  const R = rng(seed)
  const WSeq = 360
  const HSeq = 240
  const d = spec.difficulty
  const hitRadius = d === 'extreme' ? 20 : d === 'very_hard' ? 22 : d === 'easy' ? 26 : 24
  const totalItems = d === 'extreme' ? 10 : d === 'very_hard' ? 9 : d === 'easy' ? 6 : 8
  const points = []
  for (let tries = 0; tries < 300 && points.length < totalItems; tries++) {
    const cx = 36 + Math.floor(R() * (WSeq - 72))
    const cy = 36 + Math.floor(R() * (HSeq - 72))
    if (points.every((p) => Math.hypot(p[0] - cx, p[1] - cy) >= 54)) points.push([cx, cy])
  }

  const hue = Math.floor(R() * 360)
  const parts = [`<rect width="${WSeq}" height="${HSeq}" fill="hsl(${hue},28%,89%)"/>`]
  let targetCoords = []
  let prompt

  if (['hard', 'very_hard', 'extreme'].includes(d)) {
    const reqNums = d === 'extreme' ? 6 : 5
    const nums = []
    while (nums.length < points.length) {
      const c = 11 + Math.floor(R() * 88)
      if (!nums.includes(c)) nums.push(c)
    }
    const pairs = points.map((pt, idx) => {
      parts.push(`<circle cx="${pt[0]}" cy="${pt[1]}" r="22" fill="hsl(${(hue + 180) % 360},55%,32%)" fill-opacity="0.22" stroke="hsl(${(hue + 180) % 360},55%,32%)" stroke-width="2"/>`)
      parts.push(`<text x="${pt[0]}" y="${pt[1] + 6}" text-anchor="middle" font-family="monospace" font-size="18" font-weight="800" fill="#14161c">${nums[idx]}</text>`)
      return { num: nums[idx], pt }
    })
    pairs.sort((a, b) => a.num - b.num)
    targetCoords = pairs.slice(0, reqNums).map((p) => p.pt)
    prompt = `Tap the ${reqNums} SMALLEST numbers in ascending order (smallest → largest)`
  } else {
    const reqCount = d === 'easy' ? 4 : 5
    const pool = SAFE_UPPER.split('').sort(() => R() - 0.5)
    const chosen = pool.slice(0, points.length)
    const targets = chosen.slice(0, reqCount)
    points.forEach((pt, idx) => {
      parts.push(`<circle cx="${pt[0]}" cy="${pt[1]}" r="21" fill="hsl(${(hue + 180) % 360},62%,30%)" fill-opacity="0.2"/>`)
      parts.push(`<text x="${pt[0]}" y="${pt[1] + 7}" text-anchor="middle" font-family="monospace" font-size="22" font-weight="800" fill="hsl(${(hue + 180) % 360},62%,26%)">${chosen[idx]}</text>`)
      if (idx < reqCount) targetCoords.push(pt)
    })
    prompt = `Tap in exact order: ${targets.join(' → ')}`
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WSeq}" height="${HSeq}" viewBox="0 0 ${WSeq} ${HSeq}">${parts.join('')}</svg>`
  return {
    type: 'sequence',
    text: targetCoords.map((p) => `${p[0]},${p[1]}`).join(';'),
    dup_key: `sequence:${seed}`,
    prompt,
    image: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`,
    meta: { w: WSeq, h: HSeq, requiredClicks: targetCoords.length, hitRadius },
    caseSensitive: false,
  }
}

function generateSumLocal(spec, seed) {
  const R = rng(seed)
  const d = spec.difficulty
  const S = 116
  const parts = [`<rect width="${S * 3}" height="${S * 3}" fill="#eceae2"/>`]
  let correct = []
  let prompt

  if (['hard', 'very_hard', 'extreme'].includes(d)) {
    let vals = [9, 12, 15, 18, 22, 26, 31, 35, 40]
    let goalSum = 36
    correct = [0, 1, 2]
    for (let attempt = 0; attempt < 50; attempt++) {
      const pool = Array.from({ length: 28 }, (_, i) => i + 7).sort(() => R() - 0.5)
      const cand = pool.slice(0, 9)
      const map = new Map()
      for (let i = 0; i < 9; i++) {
        for (let j = i + 1; j < 9; j++) {
          for (let k = j + 1; k < 9; k++) {
            const sum = cand[i] + cand[j] + cand[k]
            if (!map.has(sum)) map.set(sum, [])
            map.get(sum).push([i, j, k])
          }
        }
      }
      const uniques = [...map.entries()].filter(([, combos]) => combos.length === 1)
      if (uniques.length) {
        const pick = uniques[Math.floor(R() * uniques.length)]
        goalSum = pick[0]
        correct = pick[1][0]
        vals = cand
        break
      }
    }
    for (let i = 0; i < 9; i++) {
      const x = (i % 3) * S
      const y = Math.floor(i / 3) * S
      const hue = Math.floor(R() * 360)
      parts.push(`<rect x="${x + 3}" y="${y + 3}" width="${S - 6}" height="${S - 6}" rx="6" fill="hsl(${hue},24%,88%)"/>`)
      parts.push(`<text x="${x + S / 2}" y="${y + S / 2 + 10}" text-anchor="middle" font-family="monospace" font-size="30" font-weight="800" fill="hsl(${(hue + 180) % 360},58%,24%)">${vals[i]}</text>`)
    }
    prompt = `Select the 3 tiles whose numbers add up to ${goalSum}`
  } else {
    const diceCount = d === 'easy' ? 2 : 3
    const goalSum = d === 'easy' ? 6 + Math.floor(R() * 5) : 9 + Math.floor(R() * 6)
    const targetCount = 3 + Math.floor(R() * 2)
    correct = [0, 1, 2, 3, 4, 5, 6, 7, 8].sort(() => R() - 0.5).slice(0, targetCount).sort((a, b) => a - b)
    const set = new Set(correct)
    for (let i = 0; i < 9; i++) {
      const x = (i % 3) * S
      const y = Math.floor(i / 3) * S
      const hue = Math.floor(R() * 360)
      parts.push(`<rect x="${x + 3}" y="${y + 3}" width="${S - 6}" height="${S - 6}" rx="6" fill="hsl(${hue},22%,87%)"/>`)
      let dice = null
      for (let t = 0; t < 80; t++) {
        const cand = Array.from({ length: diceCount }, () => 1 + Math.floor(R() * 6))
        const sum = cand.reduce((a, b) => a + b, 0)
        if ((set.has(i) && sum === goalSum) || (!set.has(i) && sum !== goalSum)) {
          dice = cand
          break
        }
      }
      if (!dice) dice = set.has(i) ? (diceCount === 2 ? [3, goalSum - 3] : [3, 3, goalSum - 6]) : Array(diceCount).fill(1)
      parts.push(`<text x="${x + S / 2}" y="${y + S / 2 + 8}" text-anchor="middle" font-family="monospace" font-size="22" font-weight="800" fill="#1a1e26">[${dice.join('][')}]</text>`)
    }
    prompt = d === 'easy' ? `Select all tiles whose dice pips add up to ${goalSum}` : `Select all tiles where the 3 dice add up to ${goalSum}`
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${S * 3}" height="${S * 3}" viewBox="0 0 ${S * 3} ${S * 3}">${parts.join('')}</svg>`
  return {
    type: 'sum',
    text: correct.join(','),
    dup_key: `sum:${seed}`,
    prompt,
    image: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`,
    meta: { cols: 3, rows: 3, count: 9 },
    caseSensitive: false,
  }
}

export function generateCaptcha(difficulty, step = 1, target = 15, progressive = true, mode = 'mixed', stage = 1, totalStages = 1) {
  const spec = getCaptchaSpec(difficulty, step, target, progressive)
  const type = captchaTypeForStep(mode, step, stage, totalStages)
  const seed = randomSeed()

  let out
  if (type === 'math') out = generateMathLocal(spec, seed)
  else if (type === 'grid') out = generateGridLocal(spec, seed)
  else if (type === 'odd') out = generateOddLocal(spec, seed)
  else if (type === 'dial') out = generateDialLocal(spec, seed, step, stage)
  else if (type === 'slider') out = generateSliderLocal(spec, seed)
  else if (type === 'sequence') out = generateSequenceLocal(spec, seed)
  else if (type === 'sum') out = generateSumLocal(spec, seed)
  else {
    const text = randomText(spec)
    out = {
      type: 'text',
      text,
      dup_key: normalizeAnswer(difficulty, text),
      prompt: spec.caseSensitive ? 'Type the characters (case-sensitive)' : 'Type the characters',
      image: renderCaptchaImage(text, spec, seed),
      meta: null,
      caseSensitive: spec.caseSensitive,
    }
  }

  return { ...out, seed, step, stage, total_stages: totalStages, target, difficulty: spec.difficulty }
}

export function verifyCaptchaSubmission(c, difficulty, submitted) {
  const type = c.type || 'text'
  const exp = String(c.text ?? '')
  if (type === 'grid' || type === 'sum') {
    const e = exp.split(',').map((x) => x.trim()).filter(Boolean).sort()
    const s = [...new Set(String(submitted ?? '').split(',').map((x) => x.trim()).filter(Boolean))].sort()
    return e.length > 0 && e.length === s.length && e.every((v, i) => v === s[i])
  }
  if (type === 'odd' || type === 'math') return String(submitted ?? '').trim() !== '' && exp.trim() === String(submitted).trim()
  if (type === 'slider') {
    const val = Number(submitted)
    if (!Number.isFinite(val)) return false
    const tol = c.meta?.tolerance ?? 6
    return Math.abs(val - Number(exp)) <= tol
  }
  if (type === 'sequence') {
    const rad = c.meta?.hitRadius ?? 24
    const expPts = exp.split(';').map((s) => s.trim()).filter(Boolean)
    const subPts = String(submitted ?? '').split(';').map((s) => s.trim()).filter(Boolean)
    if (!expPts.length || expPts.length !== subPts.length) return false
    return expPts.every((ep, i) => {
      const [ex, ey] = ep.split(',').map(Number)
      const [sx, sy] = subPts[i].split(',').map(Number)
      return Number.isFinite(sx) && Number.isFinite(sy) && Math.hypot(sx - ex, sy - ey) <= rad
    })
  }
  if (type === 'dial') {
    const val = Number(submitted)
    if (!Number.isFinite(val)) return false
    const tol = c.meta?.tolerance ?? 8
    const sDeg = ((Math.round(val) % 360) + 360) % 360
    const eDeg = ((Math.round(Number(exp)) % 360) + 360) % 360
    const diff = Math.min(Math.abs(sDeg - eDeg), 360 - Math.abs(sDeg - eDeg))
    return diff <= tol
  }
  const ns = normalizeAnswer(difficulty, submitted)
  return ns !== '' && ns === normalizeAnswer(difficulty, exp)
}
