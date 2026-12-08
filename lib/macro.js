/**
 * Dollar-tide / Fed macro data plane.
 * Runtime cache lives under the plugin data dir: ~/.stock-os/macro/
 * (not inside the installed package lab/ folder).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const UA = 'dsh-stock-os/0.5 (+https://github.com/Flyingxin/dsh-stock-os)'
const MEETINGS = ['2026-12-09', '2027-01-27', '2027-03-17']
const CURRENT_RANGE = { low: 3.75, high: 4.0, label: '3.75%–4.00%' }

const JOBS = [
  ['cpi.json', 'https://api.helious.io/v1/series/cpi'],
  ['pce.json', 'https://api.helious.io/v1/series/pce'],
  ['nfp.json', 'https://api.helious.io/v1/series/nonfarm-payrolls'],
  ['unemp.json', 'https://api.helious.io/v1/series/unemployment-rate'],
  ['fed-2026-12-09.json', 'https://predictionmarketspicks.com/api/public/fed-divergence?meeting=2026-12-09'],
  ['fed-2027-01-27.json', 'https://predictionmarketspicks.com/api/public/fed-divergence?meeting=2027-01-27'],
  ['fed-2027-03-17.json', 'https://predictionmarketspicks.com/api/public/fed-divergence?meeting=2027-03-17'],
]

export function macroDir(dataDir) {
  const root = dataDir || path.join(os.homedir(), '.stock-os')
  return path.join(path.resolve(root), 'macro')
}

export function payloadPath(dataDir) {
  return path.join(macroDir(dataDir), 'macro-payload.json')
}

function ensureDir(dir) {
  mkdirSync(dir, { recursive: true })
}

function loadJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'))
}

function hist(j, n = 18) {
  const rows = [...(j.data?.official_history?.rows || [])]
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

async function get(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA } })
  if (!res.ok) throw new Error(`${res.status} ${url}`)
  return res.text()
}

export function buildPayloadFromCache(cacheDir) {
  const load = (name) => loadJson(path.join(cacheDir, name))
  const cpi = load('cpi.json')
  const pce = load('pce.json')
  const nfp = load('nfp.json')
  const un = load('unemp.json')

  let range = { ...CURRENT_RANGE }
  let mid = +((CURRENT_RANGE.low + CURRENT_RANGE.high) / 2).toFixed(3)
  const fed = []
  for (const m of MEETINGS) {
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

  return {
    asOf: new Date().toISOString(),
    sources: {
      helious: 'https://helious.io',
      fedOdds: 'https://predictionmarketspicks.com/data/fed-odds-api',
    },
    storage: { dir: cacheDir },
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
      currentMid: +((CURRENT_RANGE.low + CURRENT_RANGE.high) / 2).toFixed(3),
      currentRange: { ...CURRENT_RANGE },
      note: '美联储公布的是 25bp 宽官方目标区间（如 3.75%–4.00%）。图中路径按期货隐含「最可能动作」逐步平移区间（维持 / ±25bp / ±50bp）。虚线为概率加权中枢，仅作参考。运行时数据保存在 ~/.stock-os/macro/。',
      meetings: fed,
    },
  }
}

export function readMacroPayload(dataDir) {
  const file = payloadPath(dataDir)
  if (!existsSync(file)) return null
  return loadJson(file)
}

export async function refreshMacro(dataDir, { log = () => {} } = {}) {
  const cache = macroDir(dataDir)
  ensureDir(cache)

  let ok = 0
  let fail = 0
  for (const [name, url] of JOBS) {
    log(`fetch ${name} ... `)
    try {
      const body = await get(url)
      writeFileSync(path.join(cache, name), body)
      log(`ok ${body.length}\n`)
      ok += 1
    } catch (e) {
      fail += 1
      const cached = existsSync(path.join(cache, name))
      log(`FAIL ${e.message}${cached ? ' (keep cache)' : ''}\n`)
      if (!cached) throw e
    }
  }

  const payload = buildPayloadFromCache(cache)
  const out = payloadPath(dataDir)
  writeFileSync(out, JSON.stringify(payload, null, 2))
  return { payload, ok, fail, dir: cache, file: out }
}
