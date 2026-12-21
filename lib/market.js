/**
 * Market helpers for the independent TTM valuation module.
 * - A 股：东财日频 PE(TTM) + 收盘价
 * - 港股 / 美股：东财日 K 收盘价 ÷ 报告期 EPS(TTM) 推算日频 PE，再聚合成周线
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
const VALUE_URL = 'https://datacenter-web.eastmoney.com/api/data/v1/get'
const PEER_URL = 'https://datacenter.eastmoney.com/securities/api/data/v1/get'
const SUGGEST_URL = 'https://searchapi.eastmoney.com/api/suggest/get'
const KLINE_URL = 'https://push2his.eastmoney.com/api/qt/stock/kline/get'
const SUGGEST_TOKEN = 'D43BF847F8C147A74B29A1B49FC8A55B'
const CACHE_MAX_AGE_MS = 20 * 60 * 60 * 1000 // ~1 trading day
/** Default / allowed lookback for TTM valuation bands (years). */
export const TTM_YEARS = 8
export const TTM_YEARS_MIN = 1
export const TTM_YEARS_MAX = 10

/** Clamp user years into [1, 10]; blank/invalid → default 8. */
export function normalizeTtmYears(raw) {
  if (raw == null || raw === '') return TTM_YEARS
  const n = Number(raw)
  if (!Number.isFinite(n)) {
    throw new Error(`回溯年数无效：${raw}（请填 ${TTM_YEARS_MIN}–${TTM_YEARS_MAX} 的整数，默认 ${TTM_YEARS}）`)
  }
  const y = Math.round(n)
  if (y < TTM_YEARS_MIN || y > TTM_YEARS_MAX) {
    throw new Error(`回溯年数须在 ${TTM_YEARS_MIN}–${TTM_YEARS_MAX} 年之间（收到 ${y}）`)
  }
  return y
}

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

/**
 * Normalize any supported TTM ticker.
 * Returns { symbol, code, market, kind } where kind is 'A' | 'HK' | 'US'.
 */
export function requireTtmSymbol(symbol) {
  let s = String(symbol || '').trim().toUpperCase()
  if (!s) {
    throw new Error('股票代码为空。示例：600519.SH / 00700.HK / AAPL.US')
  }

  // US share class: BRK.B → BRK-B
  if (/^[A-Z]{1,5}\.[A-Z]$/.test(s)) s = s.replace('.', '-')

  // Bare US ticker
  if (/^[A-Z]{1,5}(-[A-Z])?$/.test(s)) s = `${s}.US`

  // Bare 6-digit A-share
  if (/^\d{6}$/.test(s)) {
    const market = inferAShareMarket(s)
    if (!market) {
      throw new Error(`无法从代码 ${s} 推断交易所，请写成 ${s}.SH / ${s}.SZ / ${s}.BJ`)
    }
    s = `${s}.${market}`
  }

  // Bare 1–5 digit → HK (700 → 00700.HK); 6-digit already handled as A-share
  if (/^\d{1,5}$/.test(s)) s = `${s.padStart(5, '0')}.HK`

  const a = s.match(/^(\d{6})\.(SH|SZ|BJ)$/)
  if (a) return { symbol: s, code: a[1], market: a[2], kind: 'A' }

  const hk = s.match(/^(\d{1,5})\.HK$/)
  if (hk) {
    const code = hk[1].padStart(5, '0')
    return { symbol: `${code}.HK`, code, market: 'HK', kind: 'HK' }
  }

  const us = s.match(/^([A-Z]{1,5}(?:-[A-Z])?)\.(US|NYSE|NASDAQ|AMEX|OTC)$/)
  if (us) return { symbol: s, code: us[1], market: us[2], kind: 'US' }

  throw new Error(
    `TTM 估值支持 A 股 / 港股 / 美股。示例：600519.SH、00700.HK、AAPL.US。收到：${symbol || '(空)'}`,
  )
}

/** @deprecated Prefer requireTtmSymbol. Kept for callers that must stay A-only. */
export function requireAShare(symbol) {
  const info = requireTtmSymbol(symbol)
  if (info.kind !== 'A') {
    throw new Error(
      `TTM 估值首版仅支持 A 股（如 600519.SH / 000858.SZ / 430047.BJ）。收到：${symbol || '(空)'}`,
    )
  }
  return info
}

function dateOnly(raw) {
  const s = String(raw || '')
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/)
  return m ? m[1] : null
}

function isoWeekKey(dateStr) {
  const d = new Date(dateStr + 'T00:00:00Z')
  if (Number.isNaN(d.getTime())) return null
  const tmp = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  const day = tmp.getUTCDay() || 7
  tmp.setUTCDate(tmp.getUTCDate() + 4 - day)
  const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1))
  const week = Math.ceil((((tmp - yearStart) / 86400000) + 1) / 7)
  return `${tmp.getUTCFullYear()}-W${String(week).padStart(2, '0')}`
}

function ymdCompact(yearsBack = 5) {
  const d = new Date()
  d.setFullYear(d.getFullYear() - yearsBack)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}${m}${day}`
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

async function getDatacenter(reportName, filter, {
  sortColumns = 'REPORT_DATE',
  pageSize = 50,
  source = 'HSF10',
  client = 'PC',
  referer = 'https://emweb.securities.eastmoney.com/',
} = {}) {
  const params = new URLSearchParams({
    reportName,
    columns: 'ALL',
    filter,
    pageNumber: '1',
    pageSize: String(pageSize),
    sortColumns,
    sortTypes: '-1',
    source,
    client,
  })
  return getJson(`${PEER_URL}?${params}`, { referer })
}

/**
 * Resolve East Money quote / F10 identifiers for HK & US.
 * A-shares use SECURITY_CODE directly and skip this.
 */
export async function resolveEastmoneyIds(info) {
  if (info.kind === 'A') {
    return {
      ...info,
      secuCode: `${info.code}.${info.market}`,
      secid: null,
      name: null,
    }
  }
  if (info.kind === 'HK') {
    return {
      ...info,
      secuCode: `${info.code}.HK`,
      secid: `116.${info.code}`,
      name: null,
    }
  }

  // US: discover exchange via suggest (105=NASDAQ→.O, 106=NYSE→.N, 107→.A)
  const queries = [info.code, info.code.replace('-', '.'), info.code.replace('.', '-')]
  let hit = null
  for (const q of [...new Set(queries)]) {
    const params = new URLSearchParams({
      input: q,
      type: '14',
      token: SUGGEST_TOKEN,
      count: '8',
    })
    const json = await getJson(`${SUGGEST_URL}?${params}`, {
      referer: 'https://quote.eastmoney.com/',
    })
    const rows = (json && json.QuotationCodeTable && json.QuotationCodeTable.Data) || []
    hit = rows.find(r => {
      const mkt = String(r.MktNum || '')
      const code = String(r.Code || '').toUpperCase()
      return (mkt === '105' || mkt === '106' || mkt === '107')
        && (code === info.code || code === info.code.replace('-', '.') || code === info.code.replace('.', '-'))
    }) || rows.find(r => ['105', '106', '107'].includes(String(r.MktNum || '')))
    if (hit) break
  }
  if (!hit) {
    throw new Error(`无法在东财定位美股 ${info.symbol}，请确认代码（如 AAPL.US / BABA.US）`)
  }
  const mkt = String(hit.MktNum)
  const code = String(hit.Code || info.code).toUpperCase()
  const suffix = mkt === '106' ? 'N' : mkt === '107' ? 'A' : 'O'
  return {
    ...info,
    code,
    secuCode: `${code}.${suffix}`,
    secid: `${mkt}.${code}`,
    name: hit.Name || null,
  }
}

/**
 * Paginate daily PE_TTM rows for one A-share, keep last `years` calendar years.
 */
export async function fetchDailyPeAShare(symbol, { years = TTM_YEARS } = {}) {
  const info = requireTtmSymbol(symbol)
  if (info.kind !== 'A') throw new Error('fetchDailyPeAShare 仅用于 A 股')
  const { code, symbol: sym } = info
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
      columns: 'SECURITY_CODE,SECURITY_NAME_ABBR,SECUCODE,TRADE_DATE,PE_TTM,CLOSE_PRICE,BOARD_CODE,BOARD_NAME',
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
        close: num(row.CLOSE_PRICE),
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
    throw new Error(`${sym} 近 ${years} 年没有可用的 PE(TTM) 行情`)
  }
  return rows
}

async function fetchDailyCloses(secid, { years = TTM_YEARS } = {}) {
  const params = new URLSearchParams({
    secid,
    fields1: 'f1,f2,f3,f4,f5,f6',
    fields2: 'f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61',
    klt: '101',
    fqt: '1',
    beg: ymdCompact(years),
    end: '20500101',
    lmt: '1000000',
  })
  const json = await getJson(`${KLINE_URL}?${params}`, {
    referer: 'https://quote.eastmoney.com/',
  })
  const data = json && json.data
  const klines = (data && data.klines) || []
  if (!klines.length) {
    throw new Error(`东财 K 线为空（secid=${secid}）`)
  }
  const rows = []
  for (const line of klines) {
    const parts = String(line).split(',')
    const date = dateOnly(parts[0])
    const close = Number(parts[2])
    if (!date || !Number.isFinite(close)) continue
    rows.push({ date, close })
  }
  return {
    name: (data && (data.name || data.securityName || data.codeName)) || null,
    rows,
  }
}

/** HK: EPS_TTM series from F10 main indicators (quarterly / annual). */
async function fetchHkEpsSeries(secuCode) {
  const json = await getDatacenter(
    'RPT_HKF10_FN_MAININDICATOR',
    `(SECUCODE="${secuCode}")`,
    { pageSize: 80 },
  )
  if (!json || json.success === false) {
    throw new Error(`港股财务指标失败：${(json && json.message) || 'unknown'}`)
  }
  const data = (json.result && json.result.data) || []
  const points = []
  let name = null
  for (const row of data) {
    const date = dateOnly(row.REPORT_DATE)
    const eps = num(row.EPS_TTM)
    if (!date || eps == null || eps <= 0) continue
    name = name || row.SECURITY_NAME_ABBR || null
    points.push({ date, eps, name: row.SECURITY_NAME_ABBR || null })
  }
  points.sort((a, b) => (a.date < b.date ? -1 : 1))
  // de-dupe by date (keep last)
  const map = new Map()
  for (const p of points) map.set(p.date, p)
  return { name, points: [...map.values()] }
}

/**
 * US: build TTM EPS = sum of last 4 single-quarter diluted EPS.
 * Effective date = quarter REPORT_DATE (forward-filled onto daily closes).
 */
async function fetchUsEpsSeries(secuCode) {
  const json = await getDatacenter(
    'RPT_USF10_FN_GMAININDICATOR',
    `(SECUCODE="${secuCode}")`,
    { pageSize: 80 },
  )
  if (!json || json.success === false) {
    throw new Error(`美股财务指标失败：${(json && json.message) || 'unknown'}`)
  }
  const data = (json.result && json.result.data) || []
  let name = null
  const quarters = []
  for (const row of data) {
    name = name || row.SECURITY_NAME_ABBR || null
    const dateType = String(row.DATE_TYPE || '')
    if (!dateType.includes('单季')) continue
    const date = dateOnly(row.REPORT_DATE)
    const eps = num(row.DILUTED_EPS != null ? row.DILUTED_EPS : row.BASIC_EPS)
    if (!date || eps == null) continue
    quarters.push({ date, eps })
  }
  quarters.sort((a, b) => (a.date < b.date ? -1 : 1))
  // de-dupe same report date
  const qMap = new Map()
  for (const q of quarters) qMap.set(q.date, q)
  const uniq = [...qMap.values()]

  const points = []
  for (let i = 3; i < uniq.length; i += 1) {
    const slice = uniq.slice(i - 3, i + 1)
    const ttm = slice.reduce((s, r) => s + r.eps, 0)
    if (!(ttm > 0)) continue
    points.push({ date: uniq[i].date, eps: ttm, name })
  }
  return { name, points }
}

/** Join daily closes with forward-filled EPS → daily PE. */
function peFromPriceAndEps(closes, epsPoints, { name = null } = {}) {
  if (!epsPoints.length) {
    throw new Error('没有可用的 EPS(TTM) 序列，无法推算 PE')
  }
  const rows = []
  let ei = -1
  for (const bar of closes) {
    while (ei + 1 < epsPoints.length && epsPoints[ei + 1].date <= bar.date) ei += 1
    if (ei < 0) continue
    const eps = epsPoints[ei].eps
    if (!(eps > 0)) continue
    rows.push({
      date: bar.date,
      pe: bar.close / eps,
      name: name || epsPoints[ei].name || null,
      boardCode: null,
      boardName: null,
      secuCode: null,
      close: bar.close,
      eps,
    })
  }
  return rows
}

/**
 * Daily PE for HK/US: East Money daily close / report-period EPS(TTM).
 */
export async function fetchDailyPeOverseas(symbol, { years = TTM_YEARS } = {}) {
  const info = requireTtmSymbol(symbol)
  if (info.kind === 'A') throw new Error('fetchDailyPeOverseas 仅用于港股/美股')
  const ids = await resolveEastmoneyIds(info)
  const { rows: closes, name: klineName } = await fetchDailyCloses(ids.secid, { years })
  const epsPack = info.kind === 'HK'
    ? await fetchHkEpsSeries(ids.secuCode)
    : await fetchUsEpsSeries(ids.secuCode)
  const name = klineName || epsPack.name || ids.name || null
  const rows = peFromPriceAndEps(closes, epsPack.points, { name })
  if (!rows.length) {
    throw new Error(`${ids.symbol} 近 ${years} 年无法用价格/EPS 推算出 PE(TTM)`)
  }
  return { rows, name, secuCode: ids.secuCode, secid: ids.secid }
}

/** Unified daily PE fetch. */
export async function fetchDailyPe(symbol, { years = TTM_YEARS } = {}) {
  const info = requireTtmSymbol(symbol)
  if (info.kind === 'A') return fetchDailyPeAShare(info.symbol, { years })
  const pack = await fetchDailyPeOverseas(info.symbol, { years })
  return pack.rows
}

/** Industry median PE(TTM) from East Money F10 peer comparison table (A-share). */
export async function fetchIndustryPe(symbol) {
  const info = requireTtmSymbol(symbol)
  if (info.kind !== 'A') {
    return { industryPe: null, industryLabel: null, industryMeanPe: null }
  }
  const params = new URLSearchParams({
    reportName: 'RPT_PCF10_INDUSTRY_CVALUE',
    columns: 'ALL',
    quoteColumns: '',
    filter: `(SECUCODE="${info.symbol}")`,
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
      close: num(row.close),
      eps: num(row.eps),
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
 * Load cached TTM market payload or refresh from East Money (A / H / US).
 * A longer fresh (or explicitly stale-ok) cache satisfies a shorter window.
 * `fillTo` is how many years to pull when a fetch is actually required.
 */
export async function loadTtmMarket(dir, symbol, {
  force = false,
  years = TTM_YEARS,
  allowStale = false,
  fillTo = null,
} = {}) {
  const info = requireTtmSymbol(symbol)
  const sym = info.symbol
  const want = normalizeTtmYears(years)
  const fill = fillTo == null ? want : normalizeTtmYears(fillTo)
  if (!force) {
    const cached = await readTtmCache(dir, sym)
    const hasClose = Array.isArray(cached?.weekly)
      && cached.weekly.some(r => num(r.close) > 0 && num(r.pe) > 0)
    const cachedYears = Number(cached?.years) || 0
    const fresh = cacheFresh(cached)
    if (
      cached
      && cachedYears >= want
      && (fresh || allowStale)
      && Number(cached.schema) >= 2
      && hasClose
      && cached.weekly.length
    ) {
      return { ...cached, fromCache: true, stale: !fresh }
    }
  }

  const fetchYears = Math.max(want, fill)
  let daily
  let name = null
  let source = 'eastmoney'
  let method = 'pe_history'

  if (info.kind === 'A') {
    daily = await fetchDailyPeAShare(sym, { years: fetchYears })
  } else {
    const pack = await fetchDailyPeOverseas(sym, { years: fetchYears })
    daily = pack.rows
    name = pack.name
    source = 'eastmoney-derived'
    method = 'price_over_eps_ttm'
  }

  const weekly = toWeekly(daily)
  const latestMeta = daily[daily.length - 1] || {}

  const payload = {
    schema: 2,
    symbol: sym,
    kind: info.kind,
    name: name || latestMeta.name || null,
    boardCode: latestMeta.boardCode || null,
    boardName: latestMeta.boardName || null,
    years: fetchYears,
    fetchedAt: new Date().toISOString(),
    source,
    method,
    dailyCount: daily.length,
    weekly,
    latestClose: num(latestMeta.close),
  }
  await writeTtmCache(dir, sym, payload)
  return { ...payload, fromCache: false, stale: false }
}
