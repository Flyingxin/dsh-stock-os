import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(__dirname, '..')
const cache = path.join(root, 'cache')

function load(name) {
  return JSON.parse(fs.readFileSync(path.join(cache, name), 'utf8'))
}

function hist(j, n = 18) {
  const rows = [...(j.data.official_history?.rows || [])]
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-n)
  return rows.map((r) => ({
    date: r.date.slice(0, 7),
    value: r.value,
    display: r.display,
    yoy: r.yoy ?? null,
  }))
}

function parseNum(s) {
  if (s == null || s === '') return null
  const m = String(s).replace(/,/g, '').match(/-?\d+(\.\d+)?/)
  return m ? Number(m[0]) : null
}

const meetings = ['2026-12-09', '2027-01-27', '2027-03-17']
const currentRange = { low: 3.75, high: 4.0, label: '3.75%–4.00%' }

function modeStep(probs) {
  const entries = Object.entries(probs || {})
  if (!entries.length) return { key: 'HOLD', bp: 0, prob: 0 }
  entries.sort((a, b) => b[1] - a[1])
  const [key, prob] = entries[0]
  const bp =
    key === 'CUT-50' ? -50 :
    key === 'CUT-25' ? -25 :
    key === 'HIKE-25' ? 25 :
    key === 'HIKE-50' ? 50 : 0
  return { key, bp, prob }
}

function shiftRange(range, bp) {
  const low = +(range.low + bp / 100).toFixed(2)
  const high = +(range.high + bp / 100).toFixed(2)
  return { low, high, label: `${low.toFixed(2)}%–${high.toFixed(2)}%` }
}

const cpi = load('cpi.json')
const pce = load('pce.json')
const nfp = load('nfp.json')
const un = load('unemp.json')

let range = { ...currentRange }
let mid = +((currentRange.low + currentRange.high) / 2).toFixed(3)
const fed = []
for (const m of meetings) {
  const j = load(`fed-${m}.json`)
  const latest = [...new Set(j.series.map((r) => r.day))].sort().at(-1)
  const map = Object.fromEntries(
    j.series
      .filter((r) => r.day === latest && r.venue === 'futures')
      .map((r) => [r.outcome, r.probability]),
  )
  const ch =
    -0.5 * (map['CUT-50'] || 0) +
    -0.25 * (map['CUT-25'] || 0) +
    0.25 * (map['HIKE-25'] || 0) +
    0.5 * (map['HIKE-50'] || 0)
  mid = +(mid + ch).toFixed(3)
  const mode = modeStep(map)
  range = shiftRange(range, mode.bp)
  fed.push({
    label: j.meeting.label,
    date: j.meeting.date,
    probs: map,
    expectedChange: +ch.toFixed(3),
    impliedMid: mid,
    modeOutcome: mode.key,
    modeProb: +mode.prob.toFixed(4),
    modeBp: mode.bp,
    targetRange: { ...range },
  })
}

const payload = {
  asOf: new Date().toISOString(),
  sources: {
    helious: 'https://helious.io',
    fedOdds: 'https://predictionmarketspicks.com/data/fed-odds-api',
  },
  cpi: {
    unit: 'MoM %',
    history: hist(cpi),
    last: {
      actual: parseNum(cpi.data.latest_card?.actual),
      forecast: parseNum(cpi.data.latest_card?.forecast),
      previous: parseNum(cpi.data.latest_card?.previous),
      when: cpi.data.latest_card?.date,
      z: cpi.data.latest_card?.z,
    },
    next: {
      forecast: parseNum(cpi.data.next?.forecast),
      previous: parseNum(cpi.data.next?.previous),
      when: cpi.data.next?.datetime_utc,
      title: cpi.data.next?.title,
    },
  },
  pce: {
    unit: 'MoM %',
    history: hist(pce),
    last: {
      actual: parseNum(pce.data.latest_card?.actual),
      forecast: parseNum(pce.data.latest_card?.forecast),
      previous: parseNum(pce.data.latest_card?.previous),
      when: pce.data.latest_card?.date,
      z: pce.data.latest_card?.z,
    },
    next: {
      forecast: parseNum(pce.data.next?.forecast),
      previous: parseNum(pce.data.next?.previous),
      when: pce.data.next?.datetime_utc,
      title: pce.data.next?.title,
    },
    yoy: pce.data.latest_card_yoy || null,
  },
  nfp: {
    unit: 'K',
    history: hist(nfp),
    last: {
      actual: parseNum(nfp.data.latest_card?.actual),
      forecast: parseNum(nfp.data.latest_card?.forecast),
      previous: parseNum(nfp.data.latest_card?.previous),
      when: nfp.data.latest_card?.date,
      z: nfp.data.latest_card?.z,
    },
    next: nfp.data.next || null,
  },
  unemployment: {
    unit: '%',
    history: hist(un),
    last: {
      actual: parseNum(un.data.latest_card?.actual),
      forecast: parseNum(un.data.latest_card?.forecast),
      previous: parseNum(un.data.latest_card?.previous),
      when: un.data.latest_card?.date,
      z: un.data.latest_card?.z,
    },
    next: un.data.next || null,
  },
  fed: {
    currentMid: +((currentRange.low + currentRange.high) / 2).toFixed(3),
    currentRange,
    note: '美联储公布的是 25bp 宽官方目标区间（如 3.75%–4.00%）。图中路径按期货隐含「最可能动作」逐步平移区间（维持 / ±25bp / ±50bp）。虚线为概率加权中枢，仅作参考。',
    meetings: fed,
  },
}

fs.mkdirSync(cache, { recursive: true })
const out = path.join(cache, 'macro-payload.json')
fs.writeFileSync(out, JSON.stringify(payload, null, 2))
console.log('wrote', out)
export { payload, out }
