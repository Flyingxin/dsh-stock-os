/**
 * 把已存内部人行为对照前复权日线，给出三张图需要的序列、相关系数和结论。
 * 打开面板时读取已有行为，价格只用于对照，不改写内部人记录。
 */
import { readInsiders } from './insiders.js'
import { requireTtmSymbol, resolveEastmoneyIds } from './market.js'

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
const KLINE_URL = 'https://push2his.eastmoney.com/api/qt/stock/kline/get'
const CACHE_MS = 6 * 60 * 60 * 1000
const priceCache = new Map()

const sleep = ms => new Promise(r => setTimeout(r, ms))

function ymdCompact(yearsBack) {
  const d = new Date()
  d.setFullYear(d.getFullYear() - yearsBack)
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
}

async function getJson(url) {
  let last = null
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': UA,
          Accept: 'application/json, text/plain, */*',
          Referer: 'https://quote.eastmoney.com/',
        },
        signal: AbortSignal.timeout(20000),
      })
      if (!res.ok) throw new Error('行情请求失败 HTTP ' + res.status)
      return await res.json()
    } catch (error) {
      last = error
      if (i < 2) await sleep(300 * (i + 1))
    }
  }
  throw last || new Error('行情请求失败')
}

function dateOnly(raw) {
  const m = String(raw || '').match(/^(\d{4}-\d{2}-\d{2})/)
  return m ? m[1] : null
}

function adjustSplits(rows) {
  if (rows.length < 2) return rows
  const factor = Array(rows.length).fill(1)
  let f = 1
  for (let i = rows.length - 2; i >= 0; i--) {
    const ratio = rows[i + 1].close / rows[i].close
    if (ratio < 0.65 || ratio > 1.55) f *= ratio
    factor[i] = f
  }
  return rows.map((row, i) => ({ date: row.date, close: row.close * factor[i] }))
}

async function fetchAShareCloses(code) {
  const cacheKey = 'A:' + code
  const hit = priceCache.get(cacheKey)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.rows
  const cutoff = new Date()
  cutoff.setFullYear(cutoff.getFullYear() - 6)
  const cutoffStr = cutoff.toISOString().slice(0, 10)
  const rows = []
  let page = 1
  let pages = 1
  while (page <= pages && page <= 8) {
    const params = new URLSearchParams({
      reportName: 'RPT_VALUEANALYSIS_DET',
      columns: 'SECURITY_CODE,TRADE_DATE,CLOSE_PRICE',
      filter: `(SECURITY_CODE="${code}")`,
      pageNumber: String(page),
      pageSize: '500',
      sortColumns: 'TRADE_DATE',
      sortTypes: '-1',
      source: 'WEB',
      client: 'WEB',
    })
    const json = await getJson(`https://datacenter-web.eastmoney.com/api/data/v1/get?${params}`)
    if (!json || json.success === false) {
      if (json && json.code === 9201) break
      throw new Error((json && json.message) || '日线拉取失败')
    }
    const batch = (json.result && json.result.data) || []
    pages = Number(json.result && json.result.pages) || 1
    let older = false
    for (const row of batch) {
      const date = dateOnly(row.TRADE_DATE)
      const close = Number(row.CLOSE_PRICE)
      if (!date || !Number.isFinite(close)) continue
      if (date < cutoffStr) {
        older = true
        continue
      }
      rows.push({ date, close })
    }
    if (older || !batch.length) break
    page += 1
    if (page <= pages) await sleep(80)
  }
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  if (!rows.length) throw new Error('没有可用的日线')
  const adjusted = adjustSplits(rows)
  priceCache.set(cacheKey, { at: Date.now(), rows: adjusted })
  return adjusted
}

async function fetchCloses(secid) {
  const hit = priceCache.get(secid)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.rows
  const params = new URLSearchParams({
    secid,
    fields1: 'f1,f2,f3,f4,f5,f6',
    fields2: 'f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61',
    klt: '101',
    fqt: '1',
    beg: ymdCompact(6),
    end: '20500101',
    lmt: '1000000',
  })
  const json = await getJson(`${KLINE_URL}?${params}`)
  const lines = (json && json.data && json.data.klines) || []
  if (!lines.length) throw new Error('没有可用的日线')
  const rows = lines.map(line => {
    const p = String(line).split(',')
    return { date: String(p[0] || '').slice(0, 10), close: Number(p[2]) }
  }).filter(r => r.date && Number.isFinite(r.close))
  priceCache.set(secid, { at: Date.now(), rows })
  return rows
}

async function stockSecid(symbol) {
  const info = requireTtmSymbol(symbol)
  if (info.kind === 'A') {
    const prefix = info.market === 'SH' ? '1' : '0'
    return { secid: `${prefix}.${info.code}`, kind: 'A' }
  }
  const ids = await resolveEastmoneyIds(info)
  return { secid: ids.secid, kind: info.kind }
}

function benchmarkOf(kind) {
  if (kind === 'HK') return { secid: '100.HSI', name: '恒生指数' }
  if (kind === 'US') return { secid: '100.SPX', name: '标普 500' }
  return { secid: '1.000300', name: '沪深 300' }
}

function classify(e) {
  const note = String(e.note || '')
  const action = e.action
  if (/分红送转|资本公积转增|非交易过户|捐赠/.test(note)) {
    return { use: false, score: 0, kind: 'neutral' }
  }
  if (/中\(年\)报/.test(note)) return { use: false, score: 0, kind: 'neutral' }
  const incentiveOnly = /股权激励|期权行权|限制性股票|授予|归属/.test(note)
    && !/集中竞价|竞价交易|增持公司|二级市场买卖|二级市场减持|二级市场增减持/.test(note)
  if (incentiveOnly || action === 'grant') return { use: false, score: 0, kind: 'grant' }
  if (action === 'buy') return { use: true, score: 1, kind: 'buy' }
  if (action === 'sell') return { use: true, score: -1, kind: 'sell' }
  if (action === 'buyback_cancel') return { use: true, score: 1, kind: 'buyback' }
  if (action === 'buyback_incentive') return { use: true, score: 0.35, kind: 'buyback' }
  if (action === 'buyback_plan' || action === 'buyback_other') return { use: true, score: 0.6, kind: 'buyback' }
  return { use: false, score: 0, kind: 'neutral' }
}

function addDays(iso, days) {
  const d = new Date(iso + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function clusterEvents(events) {
  const out = []
  let bucket = null
  const flush = () => {
    if (!bucket) return
    out.push(bucket)
    bucket = null
  }
  for (const e of events) {
    if (!e.use) {
      flush()
      out.push(e)
      continue
    }
    const gap = e.kind === 'buyback' ? 12 : 10
    const sameKind = bucket && bucket.kind === e.kind && Math.sign(bucket.score) === Math.sign(e.score)
    const sameCampaign = sameKind && e.date <= addDays(bucket.dateEnd, gap) && (
      e.kind === 'buyback' || e.actor === bucket.leadActor || e.date === bucket.date
    )
    if (sameCampaign) {
      bucket.members.push(e)
      bucket.dateEnd = e.date
      bucket.amount = (bucket.amount || 0) + (e.amount || 0)
      bucket.shares = (bucket.shares || 0) + (e.shares || 0)
      bucket.score = bucket.members.reduce((s, m) => s + m.score, 0) / bucket.members.length
      continue
    }
    flush()
    bucket = { ...e, dateEnd: e.date, leadActor: e.actor, members: [e] }
  }
  flush()
  return out
}

function indexOnOrBefore(rows, date) {
  let lo = 0
  let hi = rows.length - 1
  let ans = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (rows[mid].date <= date) {
      ans = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  return ans
}

function closeOnOrBefore(rows, date) {
  const i = indexOnOrBefore(rows, date)
  return i >= 0 ? rows[i] : null
}

function retBetween(rows, i0, i1) {
  if (i0 < 0 || i1 >= rows.length || i0 >= rows.length || !rows[i0] || !rows[i1]) return null
  if (!(rows[i0].close > 0)) return null
  return rows[i1].close / rows[i0].close - 1
}

function excess(stock, indexRows, iStart, iEnd) {
  const raw = retBetween(stock, iStart, iEnd)
  if (raw == null) return null
  if (!indexRows || !indexRows.length) return raw
  const a = closeOnOrBefore(indexRows, stock[iStart].date)
  const b = closeOnOrBefore(indexRows, stock[iEnd].date)
  if (!a || !b || !(a.close > 0)) return raw
  return raw - (b.close / a.close - 1)
}

function mean(xs) {
  if (!xs.length) return null
  return xs.reduce((a, b) => a + b, 0) / xs.length
}

function pearson(xs, ys) {
  const n = xs.length
  if (n < 3) return null
  const mx = mean(xs)
  const my = mean(ys)
  let num = 0
  let dx = 0
  let dy = 0
  for (let i = 0; i < n; i++) {
    const a = xs[i] - mx
    const b = ys[i] - my
    num += a * b
    dx += a * a
    dy += b * b
  }
  if (!dx || !dy) return null
  return num / Math.sqrt(dx * dy)
}

function ols(xs, ys) {
  const n = xs.length
  if (n < 3) return null
  const mx = mean(xs)
  const my = mean(ys)
  let num = 0
  let den = 0
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (ys[i] - my)
    den += (xs[i] - mx) ** 2
  }
  if (!den) return null
  const slope = num / den
  return { slope, intercept: my - slope * mx }
}

function weightOf(e) {
  const amt = e.amount != null && e.amount > 0 ? e.amount : (e.shares || 0)
  return Math.sign(e.score || 0) * Math.log1p(Math.abs(amt) / 1e6) * Math.abs(e.score || 0)
}

function prevMonth(key) {
  const [y, m] = key.split('-').map(Number)
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}

function lastCloseOfMonth(prices, key) {
  let hit = null
  for (const row of prices) {
    if (row.date.slice(0, 7) === key) hit = row
    if (row.date.slice(0, 7) > key) break
  }
  return hit
}

function monthExcess(prices, indexRows, from, to) {
  if (!from || !to || !(from.close > 0)) return null
  const raw = to.close / from.close - 1
  if (!indexRows || !indexRows.length) return raw
  const a = closeOnOrBefore(indexRows, from.date)
  const b = closeOnOrBefore(indexRows, to.date)
  if (!a || !b || !(a.close > 0)) return raw
  return raw - (b.close / a.close - 1)
}

function round(v, d = 3) {
  if (v == null || !Number.isFinite(v)) return null
  return Math.round(v * 10 ** d) / 10 ** d
}

function pctText(v) {
  if (v == null || !Number.isFinite(v)) return '—'
  return `${v > 0 ? '+' : ''}${(v * 100).toFixed(1)}%`
}

function levelOf(r) {
  if (r == null) return '无法计算'
  const a = Math.abs(r)
  if (a < 0.2) return '很低'
  if (a < 0.4) return '偏低'
  if (a < 0.6) return '中等'
  return '较高'
}

function conclusionOf(s) {
  if (s.n20 < 3 || s.r20 == null) {
    return '可用于对照股价的主动买卖不足 3 笔，相关程度暂时算不出来。这些记录仍可用于核对增减持和回购用途。'
  }
  const level = levelOf(s.r20)
  const r2 = s.r20 * s.r20
  const vs = s.benchmark && s.benchmark !== '个股自身涨跌' ? '相对' + s.benchmark + '的' : '随后'
  const direction = s.r20 >= 0.1
    ? `偏多行为之后，${vs}走势略强一些`
    : s.r20 <= -0.1
      ? `偏多行为之后，${vs}走势并没有更强`
      : '行为方向和随后涨跌几乎对不上'
  const reference = s.n20 < 8
    ? '样本偏少，这个相关程度还不能作为判断后续涨跌的参考。'
    : Math.abs(s.r20) < 0.4
      ? '相关程度低，作为判断后续涨跌的参考时依据不足。'
      : '这段样本里有一定同向关系，仍不足以单独用来判断后续涨跌。'
  const sample = s.n20 < 8 ? `计入对照的行为只有 ${s.n20} 笔。` : `计入对照的行为有 ${s.n20} 笔。`
  const move = s.benchmark && s.benchmark !== '个股自身涨跌' ? '超额收益差异' : '随后涨跌差异'
  return `${direction}。随后 20 个交易日的相关程度${level}，r = ${s.r20.toFixed(3)}，R² = ${(r2 * 100).toFixed(1)}%，大约对应${move}的 ${(r2 * 100).toFixed(1)}%。同向比例 ${s.hitRate == null ? '—' : (s.hitRate * 100).toFixed(1) + '%'}。${sample}${reference}这些记录适合用来核对谁在增减持、回购是注销还是用于激励。`
}

export function buildInsiderStudy(record, prices, indexRows, benchmarkName) {
  const events = ((record && record.events) || []).filter(e => e && e.date)
    .map(e => ({ ...e, ...classify(e) }))
    .sort((a, b) => a.date.localeCompare(b.date) || String(a.actor).localeCompare(String(b.actor)))
  const usable = clusterEvents(events.filter(e => e.use))
  const points = []
  for (const e of usable) {
    const anchor = indexOnOrBefore(prices, e.date)
    if (anchor < 1) continue
    const start = anchor - 1
    const i20 = start + 20
    const fwd20 = i20 < prices.length ? excess(prices, indexRows, start, i20) : null
    points.push({
      date: e.date,
      score: e.score,
      weight: weightOf(e),
      kind: e.kind,
      label: e.actionLabel || e.action,
      actor: e.actor,
      fwd20,
    })
  }
  const with20 = points.filter(p => p.fwd20 != null)
  const with60 = []
  for (const e of usable) {
    const anchor = indexOnOrBefore(prices, e.date)
    if (anchor < 1) continue
    const start = anchor - 1
    const i60 = start + 60
    if (i60 >= prices.length) continue
    const fwd60 = excess(prices, indexRows, start, i60)
    if (fwd60 == null) continue
    with60.push({ score: e.score, fwd60 })
  }
  const r20 = pearson(with20.map(p => p.score), with20.map(p => p.fwd20))
  const r60 = pearson(with60.map(p => p.score), with60.map(p => p.fwd60))
  const pos = with20.filter(p => p.score > 0)
  const neg = with20.filter(p => p.score < 0)
  const hit = with20.filter(p => (p.score > 0 && p.fwd20 > 0) || (p.score < 0 && p.fwd20 < 0)).length

  const months = new Map()
  for (const p of points) {
    const key = p.date.slice(0, 7)
    const cur = months.get(key) || { month: key, score: 0 }
    cur.score += p.weight
    months.set(key, cur)
  }
  const monthRows = []
  for (const key of [...months.keys()].sort()) {
    const [y, m] = key.split('-').map(Number)
    const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
    const thisEnd = lastCloseOfMonth(prices, key)
    const nextEnd = lastCloseOfMonth(prices, next)
    const prevEnd = lastCloseOfMonth(prices, prevMonth(key))
    monthRows.push({
      month: key,
      score: round(months.get(key).score, 3),
      next: nextEnd && thisEnd ? round(monthExcess(prices, indexRows, thisEnd, nextEnd) * 100, 2) : null,
      same: thisEnd && prevEnd ? round(monthExcess(prices, indexRows, prevEnd, thisEnd) * 100, 2) : null,
    })
  }
  const mNext = monthRows.filter(r => r.next != null)
  const mSame = monthRows.filter(r => r.same != null)
  const rMonthNext = pearson(mNext.map(r => r.score), mNext.map(r => r.next))
  const rMonthSame = pearson(mSame.map(r => r.score), mSame.map(r => r.same))

  const markers = events.map(e => {
    const i = indexOnOrBefore(prices, e.date)
    const px = i >= 0 ? prices[i] : null
    if (!px) return null
    return {
      date: px.date,
      close: round(px.close, 3),
      kind: e.use ? e.kind : 'other',
      label: e.actionLabel || e.action,
      actor: e.actor || '',
      eventDate: e.date,
    }
  }).filter(Boolean)

  const study = {
    benchmark: benchmarkName,
    n20: with20.length,
    r20: round(r20, 3),
    r60: round(r60, 3),
    r2: r20 == null ? null : round(r20 * r20, 4),
    rMonthNext: round(rMonthNext, 3),
    rMonthSame: round(rMonthSame, 3),
    hitRate: with20.length ? round(hit / with20.length, 4) : null,
    posMean: round(mean(pos.map(p => p.fwd20)), 4),
    negMean: round(mean(neg.map(p => p.fwd20)), 4),
    level: levelOf(r20),
    prices: prices.map(p => [p.date, round(p.close, 3)]),
    markers,
    points: with20.map(p => ({
      date: p.date,
      score: round(p.score, 3),
      fwd20: round(p.fwd20 * 100, 2),
      kind: p.kind,
      label: p.label,
      actor: p.actor || '',
    })),
    fit: ols(with20.map(p => p.score), with20.map(p => p.fwd20)),
    months: monthRows,
  }
  if (study.fit) {
    study.fit = { slope: round(study.fit.slope, 6), intercept: round(study.fit.intercept, 6) }
  }
  study.conclusion = conclusionOf({ ...study, r20, benchmark: benchmarkName, hitRate: with20.length ? hit / with20.length : null })
  return study
}

export async function studyInsiders(dir, symbol) {
  const record = await readInsiders(dir, symbol)
  if (!record || !Array.isArray(record.events) || !record.events.length) {
    return { ok: true, found: false, symbol, message: '还没有内部人行为记录，刷新后可以对照股价。' }
  }
  const { secid, kind } = await stockSecid(symbol)
  let prices
  try {
    prices = await fetchCloses(secid)
  } catch (error) {
    if (kind !== 'A') throw error
    prices = await fetchAShareCloses(String(symbol).split('.')[0])
  }
  const bench = benchmarkOf(kind)
  let indexRows = []
  let benchmarkName = bench.name
  try {
    indexRows = await fetchCloses(bench.secid)
  } catch {
    indexRows = []
    benchmarkName = '个股自身涨跌'
  }
  return {
    ok: true,
    found: true,
    symbol,
    ...buildInsiderStudy(record, prices, indexRows, benchmarkName),
  }
}
