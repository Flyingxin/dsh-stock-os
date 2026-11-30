/**
 * East Money market helpers for the independent TTM valuation module.
 * A-share only: daily PE(TTM) history + industry median PE as a horizontal ref.
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
const VALUE_URL = 'https://datacenter-web.eastmoney.com/api/data/v1/get'
const PEER_URL = 'https://datacenter.eastmoney.com/securities/api/data/v1/get'
const CACHE_MAX_AGE_MS = 20 * 60 * 60 * 1000 // ~1 trading day

const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const sleep = ms => new Promise(r => setTimeout(r, ms))

export function ttmCachePath(dir, symbol) {
  return path.join(dir, 'ttm', `${symbol}.json`)
}

/** Infer .SH/.SZ/.BJ for a bare 6-digit A-share code. */
export function inferAShareMarket(code) {
  const c = String(code || '')
  if (/^(60|68|90)\d{4}$/.test(c)) return 'SH'
  if (/^(00|30)\d{4}$/.test(c)) return 'SZ'
  if (/^(4|8)\d{5}$/.test(c)) return 'BJ'
  return null
}

/** Require A-share ticker; return { symbol, code, market }. Accepts bare 6-digit codes. */
export function requireAShare(symbol) {
  let s = String(symbol || '').trim().toUpperCase()
  if (/^\d{6}$/.test(s)) {
    const market = inferAShareMarket(s)
    if (!market) {
      throw new Error(`无法从代码 ${s} 推断交易所，请写成 ${s}.SH / ${s}.SZ / ${s}.BJ`)
    }
    s = `${s}.${market}`
  }
  const m = s.match(/^(\d{6})\.(SH|SZ|BJ)$/)
  if (!m) {
    throw new Error(
      `TTM 估值首版仅支持 A 股（如 600519.SH / 000858.SZ / 430047.BJ）。收到：${symbol || '(空)'}`,
    )
  }
  return { symbol: s, code: m[1], market: m[2] }
}

function dateOnly(raw) {
  const s = String(raw || '')
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/)
  return m ? m[1] : null
}

function isoWeekKey(dateStr) {
  const d = new Date(dateStr + 'T00:00:00Z')
  if (Number.isNaN(d.getTime())) return null
  // ISO week: Thursday-based year + week number
  const tmp = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  const day = tmp.getUTCDay() || 7
  tmp.setUTCDate(tmp.getUTCDate() + 4 - day)
  const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1))
  const week = Math.ceil((((tmp - yearStart) / 86400000) + 1) / 7)
  return `${tmp.getUTCFullYear()}-W${String(week).padStart(2, '0')}`
}

async function getJson(url, { referer, retries = 2 } = {}) {
  let lastError = null
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': UA,
          Accept: 'application/json, text/plain, */*',
          Referer: referer || 'https://data.eastmoney.com/gzfx/',
        },
      })
      if (!res.ok) {
        const text = await res.text().catch(() => '')
        throw new Error(`行情请求失败 HTTP ${res.status}：${text.slice(0, 160)}`)
      }
      return await res.json()
    } catch (error) {
      lastError = error
      if (attempt < retries) await sleep(350 * (attempt + 1))
    }
  }
  throw lastError || new Error('行情请求失败')
}

/**
 * Paginate daily PE_TTM rows for one A-share, keep last `years` calendar years.
 */
export async function fetchDailyPe(symbol, { years = 5 } = {}) {
  const { code } = requireAShare(symbol)
  const cutoff = new Date()
  cutoff.setFullYear(cutoff.getFullYear() - years)
  const cutoffStr = cutoff.toISOString().slice(0, 10)

  const rows = []
  let page = 1
  let pages = 1
  const pageSize = 500

  while (page <= pages && page <= 12) {
    const params = new URLSearchParams({
      reportName: 'RPT_VALUEANALYSIS_DET',
      columns: 'SECURITY_CODE,SECURITY_NAME_ABBR,SECUCODE,TRADE_DATE,PE_TTM,BOARD_CODE,BOARD_NAME',
      filter: `(SECURITY_CODE="${code}")`,
      pageNumber: String(page),
      pageSize: String(pageSize),
      sortColumns: 'TRADE_DATE',
      sortTypes: '-1',
      source: 'WEB',
      client: 'WEB',
    })
    const json = await getJson(`${VALUE_URL}?${params}`, {
      referer: 'https://data.eastmoney.com/gzfx/',
    })
    if (!json || json.success === false) {
      throw new Error(`东财估值接口失败：${(json && json.message) || 'unknown'}`)
    }
    const result = json.result || {}
    pages = Number(result.pages) || 1
    const batch = Array.isArray(result.data) ? result.data : []
    if (!batch.length) break

    let hitOlder = false
    for (const row of batch) {
      const date = dateOnly(row.TRADE_DATE)
      if (!date) continue
      if (date < cutoffStr) {
        hitOlder = true
        continue
      }
      rows.push({
        date,
        pe: num(row.PE_TTM),
        name: row.SECURITY_NAME_ABBR || null,
        boardCode: row.BOARD_CODE || null,
        boardName: row.BOARD_NAME || null,
        secuCode: row.SECUCODE || null,
      })
    }
    if (hitOlder) break
    page += 1
    if (page <= pages) await sleep(80)
  }

  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  if (!rows.length) {
    throw new Error(`${symbol} 近 ${years} 年没有可用的 PE(TTM) 行情`)
  }
  return rows
}

/** Industry median PE(TTM) from East Money F10 peer comparison table. */
export async function fetchIndustryPe(symbol) {
  const { symbol: sym } = requireAShare(symbol)
  const params = new URLSearchParams({
    reportName: 'RPT_PCF10_INDUSTRY_CVALUE',
    columns: 'ALL',
    quoteColumns: '',
    filter: `(SECUCODE="${sym}")`,
    pageNumber: '1',
    pageSize: '50',
    sortTypes: '1',
    sortColumns: 'PAIMING',
    source: 'HSF10',
    client: 'PC',
  })
  const json = await getJson(`${PEER_URL}?${params}`, {
    referer: 'https://emweb.securities.eastmoney.com/',
  })
  if (!json || json.success === false) {
    return { industryPe: null, industryLabel: null, industryMeanPe: null }
  }
  const data = (json.result && json.result.data) || []
  let median = null
  let mean = null
  for (const row of data) {
    const label = String(row.CORRE_SECURITY_NAME || row.SECURITY_CODE || '')
    if (label.includes('行业中值')) median = num(row.PE_TTM)
    if (label.includes('行业平均')) mean = num(row.PE_TTM)
  }
  return {
    industryPe: median != null ? median : mean,
    industryLabel: median != null ? '行业中值' : mean != null ? '行业平均' : null,
    industryMeanPe: mean,
  }
}

/** Collapse daily rows to one point per ISO week (last trading day with any PE). */
export function toWeekly(dailyRows) {
  const map = new Map()
  for (const row of dailyRows || []) {
    if (!row || !row.date) continue
    const key = isoWeekKey(row.date)
    if (!key) continue
    const prev = map.get(key)
    if (!prev || row.date >= prev.date) map.set(key, row)
  }
  return [...map.entries()]
    .sort((a, b) => (a[1].date < b[1].date ? -1 : 1))
    .map(([, row]) => ({
      date: row.date,
      pe: num(row.pe),
      name: row.name,
      boardCode: row.boardCode,
      boardName: row.boardName,
    }))
}

export async function readTtmCache(dir, symbol) {
  try {
    const text = await fs.readFile(ttmCachePath(dir, symbol), 'utf8')
    return JSON.parse(text)
  } catch (error) {
    if (error && error.code === 'ENOENT') return null
    throw error
  }
}

export async function writeTtmCache(dir, symbol, payload) {
  const file = ttmCachePath(dir, symbol)
  await fs.mkdir(path.dirname(file), { recursive: true })
  const tmp = file + '.tmp'
  await fs.writeFile(tmp, JSON.stringify(payload, null, 2) + '\n', 'utf8')
  await fs.rename(tmp, file)
  return file
}

function cacheFresh(cache, maxAgeMs = CACHE_MAX_AGE_MS) {
  if (!cache || !cache.fetchedAt) return false
  const ts = Date.parse(cache.fetchedAt)
  if (!Number.isFinite(ts)) return false
  return Date.now() - ts < maxAgeMs
}

/**
 * Load cached TTM market payload or refresh from East Money.
 */
export async function loadTtmMarket(dir, symbol, { force = false, years = 5 } = {}) {
  const { symbol: sym } = requireAShare(symbol)
  if (!force) {
    const cached = await readTtmCache(dir, sym)
    if (cached && cacheFresh(cached) && Array.isArray(cached.weekly) && cached.weekly.length) {
      return { ...cached, fromCache: true }
    }
  }

  const daily = await fetchDailyPe(sym, { years })
  const weekly = toWeekly(daily)
  const latestMeta = daily[daily.length - 1] || {}
  let industry
  try {
    industry = await fetchIndustryPe(sym)
  } catch {
    industry = { industryPe: null, industryLabel: null, industryMeanPe: null }
  }

  const payload = {
    schema: 1,
    symbol: sym,
    name: latestMeta.name || null,
    boardCode: latestMeta.boardCode || null,
    boardName: latestMeta.boardName || null,
    years,
    fetchedAt: new Date().toISOString(),
    source: 'eastmoney',
    dailyCount: daily.length,
    weekly,
    industryPe: industry.industryPe,
    industryLabel: industry.industryLabel,
    industryMeanPe: industry.industryMeanPe,
  }
  await writeTtmCache(dir, sym, payload)
  return { ...payload, fromCache: false }
}
