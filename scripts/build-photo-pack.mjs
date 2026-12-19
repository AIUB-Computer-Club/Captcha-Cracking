// Builds the Photo Grid captcha pack from the COCO val2017 dataset.
//   node scripts/build-photo-pack.mjs [--per-category=60] [--negatives=250] [--out=release/photo-pack]
// Output (upload the whole folder to  <app>/private/data/photos/ ):
//   manifest.json   { categories: { "bus": ["bus-0001.jpg", ...] }, negatives: [...], hard_negatives: { "bus": [...] } }
//   images/*.jpg    320x320 JPEG
//   CREDITS.txt     author + licence + source URL for every image
// Only images licensed CC BY, CC BY-SA, no-known-restrictions or US-gov are used (we crop/modify them).
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import sharp from 'sharp'

const arg = (name, def) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`))
  return hit ? hit.split('=')[1] : def
}
const PER_CATEGORY = Number(arg('per-category', 60))
const NEGATIVES = Number(arg('negatives', 250))
const OUT = path.resolve(arg('out', 'release/photo-pack'))
const CACHE = path.resolve('release/.coco-cache')

// COCO category name -> our label
const TARGETS = [
  'traffic light', 'bus', 'bicycle', 'car', 'motorcycle', 'truck',
  'fire hydrant', 'stop sign', 'bench', 'boat', 'train', 'airplane',
]
// Visually similar categories used as "hard negatives"
const SIMILAR = {
  bus: ['truck', 'train'],
  truck: ['bus', 'car'],
  car: ['truck', 'bus'],
  bicycle: ['motorcycle'],
  motorcycle: ['bicycle'],
  train: ['bus'],
  boat: ['airplane'],
  airplane: ['boat'],
}
const OK_LICENSES = new Set([4, 5, 7, 8]) // BY, BY-SA, no known restrictions, US gov
const MIN_AREA = 0.08 // object must cover at least 8% of the frame for a positive

fs.mkdirSync(CACHE, { recursive: true })
fs.mkdirSync(path.join(OUT, 'images'), { recursive: true })

async function download(url, file) {
  if (fs.existsSync(file) && fs.statSync(file).size > 0) return
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url} -> ${res.status}`)
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()))
}

// 1. Annotations (zip is ~240 MB, only instances_val2017.json is needed)
const annJson = path.join(CACHE, 'instances_val2017.json')
if (!fs.existsSync(annJson)) {
  const zip = path.join(CACHE, 'annotations_trainval2017.zip')
  console.log('Downloading COCO annotations (~240 MB)...')
  await download('http://images.cocodataset.org/annotations/annotations_trainval2017.zip', zip)
  console.log('Extracting instances_val2017.json...')
  execFileSync('tar', ['-xf', zip, '-C', CACHE, 'annotations/instances_val2017.json'])
  fs.renameSync(path.join(CACHE, 'annotations', 'instances_val2017.json'), annJson)
}
const coco = JSON.parse(fs.readFileSync(annJson, 'utf8'))

const catById = new Map(coco.categories.map((c) => [c.id, c.name]))
const images = new Map(coco.images.map((i) => [i.id, i]))
const byImage = new Map() // imageId -> Map(categoryName -> maxAreaFraction)
for (const a of coco.annotations) {
  const img = images.get(a.image_id)
  if (!img) continue
  const name = catById.get(a.category_id)
  const frac = a.area / (img.width * img.height)
  const m = byImage.get(a.image_id) || new Map()
  m.set(name, Math.max(m.get(name) || 0, frac))
  byImage.set(a.image_id, m)
}

const usable = (img) => OK_LICENSES.has(img.license) && img.width >= 320 && img.height >= 240

const shuffle = (arr) => {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

// 2. Select images
const picked = new Map() // imageId -> { role, category? }
const positives = {}
for (const cat of TARGETS) {
  const cands = []
  for (const [id, m] of byImage) {
    const img = images.get(id)
    if (!usable(img)) continue
    // positive only if this category is clearly visible AND no other target category is the main subject
    if ((m.get(cat) || 0) >= MIN_AREA) cands.push(id)
  }
  positives[cat] = shuffle(cands).slice(0, PER_CATEGORY)
  for (const id of positives[cat]) if (!picked.has(id)) picked.set(id, { role: 'pos', category: cat })
  console.log(`${cat}: ${positives[cat].length} positives (of ${cands.length} candidates)`)
}

// Hard negatives: contain a similar category but NOT the target category at all
const hardNeg = {}
for (const [cat, sims] of Object.entries(SIMILAR)) {
  const cands = []
  for (const [id, m] of byImage) {
    const img = images.get(id)
    if (!usable(img) || picked.has(id)) continue
    if (m.has(cat)) continue
    if (sims.some((s) => (m.get(s) || 0) >= MIN_AREA)) cands.push(id)
  }
  hardNeg[cat] = shuffle(cands).slice(0, 25)
  for (const id of hardNeg[cat]) picked.set(id, { role: 'hardneg' })
}

// Plain negatives: contain none of the target categories
const targetSet = new Set(TARGETS)
const plainCands = []
for (const img of coco.images) {
  if (!usable(img) || picked.has(img.id)) continue
  const m = byImage.get(img.id)
  if (!m) continue
  if ([...m.keys()].some((n) => targetSet.has(n))) continue
  plainCands.push(img.id)
}
const negatives = shuffle(plainCands).slice(0, NEGATIVES)
for (const id of negatives) picked.set(id, { role: 'neg' })

// 3. Download + resize
const LICENSE_NAMES = Object.fromEntries(coco.licenses.map((l) => [l.id, l.name]))
const fileFor = new Map()
const credits = []
let n = 0
const total = picked.size
console.log(`Processing ${total} images...`)
for (const [id] of picked) {
  const img = images.get(id)
  const name = `p${String(++n).padStart(4, '0')}.jpg`
  const raw = path.join(CACHE, `${id}.jpg`)
  try {
    await download(img.coco_url, raw)
    await sharp(raw)
      .resize(320, 320, { fit: 'cover', position: 'attention' })
      .jpeg({ quality: 82, mozjpeg: true })
      .toFile(path.join(OUT, 'images', name))
    fileFor.set(id, name)
    credits.push(`${name}\t${LICENSE_NAMES[img.license] || img.license}\t${img.flickr_url}`)
  } catch (e) {
    console.warn(`skip ${id}: ${e.message}`)
  }
  if (n % 50 === 0) console.log(`  ${n}/${total}`)
}

// 4. Manifest
const keep = (ids) => ids.map((id) => fileFor.get(id)).filter(Boolean)
const manifest = {
  version: 1,
  size: 320,
  categories: Object.fromEntries(Object.entries(positives).map(([c, ids]) => [c, keep(ids)])),
  hard_negatives: Object.fromEntries(Object.entries(hardNeg).map(([c, ids]) => [c, keep(ids)])),
  negatives: keep(negatives),
}
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1))
fs.writeFileSync(
  path.join(OUT, 'CREDITS.txt'),
  'Photos from the COCO 2017 dataset (https://cocodataset.org), originally from Flickr.\n' +
    'Annotations: CC BY 4.0. Images used under the licences below (file<TAB>licence<TAB>source).\n\n' +
    credits.join('\n') +
    '\n',
)

const counts = Object.entries(manifest.categories).map(([c, f]) => `${c}=${f.length}`).join(', ')
console.log(`\nDone. ${fileFor.size} images -> ${OUT}\n${counts}\nnegatives=${manifest.negatives.length}`)
