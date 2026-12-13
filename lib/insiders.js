/**
 * 董事会 / 高管 / 大股东行为：增减持、回购注销、回购用于激励。
 *
 * 按股票落在 <dataDir>/insiders/<symbol>.json，和五年财报数据集分开。
 * 事件带日期、人物、数量与用途，持有期还会继续追加。
 *
 *   refresh  按市场拉取公开披露并与手工记录合并
 *   get      读已存快照与摘要
 *   add      手工补一条（自动拉取失败或港股公告需要补细节时）
 */
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { resolveHkStock } from './filings.js'

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
const SEC_UA = 'dsh-stock-os research contact@example.com'
const VALUE_URL = 'https://datacenter-web.eastmoney.com/api/data/v1/get'
const BUYBACK_CACHE_MS = 12 * 60 * 60 * 1000
const LOOKBACK_YEARS = 5
const SUMMARY_MONTHS = 24

export const ACTION_LABEL = {
  buy: '增持',
  sell: '减持',
  buyback_cancel: '回购注销',
  buyback_incentive: '回购用于激励',
  buyback_plan: '回购方案',
  buyback_other: '回购',
  grant: '授予/行权',
  other: '其他',
}

const PROGRESS_LABEL = {
  '001': '董事会预案',
  '002': '股东大会通过',
  '003': '股东大会未通过',
  '004': '实施中',
  '005': '停止实施',
  '006': '完成实施',
  '007': '实施中',
}

export const insiderPath = (dir, symbol) => path.join(dir, 'insiders', `${symbol}.json`)
const buybackCachePath = dir => path.join(dir, 'insiders', '_a-buyback-plans.json')

const sleep = ms => new Promise(r => setTimeout(r, ms))

function num(v) {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function dateOnly(raw) {
  const s = String(raw || '').trim()
  if (!s) return null
  const iso = s.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/)
  if (iso) return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`
  const dmy = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/)
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`
  return null
}

function yearsAgoIso(years) {
  const d = new Date()
  d.setFullYear(d.getFullYear() - years)
  return d.toISOString().slice(0, 10)
}

function monthsAgoIso(months) {
  const d = new Date()
  d.setMonth(d.getMonth() - months)
  return d.toISOString().slice(0, 10)
}

function eventId(parts) {
  return createHash('sha1').update(parts.map(p => String(p ?? '')).join('|')).digest('hex').slice(0, 16)
}

export function classifyBuybackPurpose(text) {
  const s = String(text || '')
  const cancel = /注销|減少註冊資本|减少注册资本|減少股本|减少股本|註銷/.test(s)
  const incentive = /股权激励|股權激勵|员工持股|員工持股|激励计划|激勵計劃|限制性股票/.test(s)
  const stabilize = /维护公司价值|維護公司價值|稳定股价|穩定股價|市值管理/.test(s)
  if (cancel && incentive) return 'mixed'
  if (cancel) return 'cancel'
  if (incentive) return 'incentive'
  if (stabilize) return 'stabilize'
  return 'unknown'
}

function actionForPurpose(purpose) {
  if (purpose === 'cancel') return 'buyback_cancel'
  if (purpose === 'incentive') return 'buyback_incentive'
  if (purpose === 'mixed' || purpose === 'stabilize') return 'buyback_other'
  return 'buyback_plan'
}

export function seniorityOf(role) {
  const s = String(role || '')
  if (/董事长|董事長|实际控制|實際控制|创始|創始|控股/.test(s)) return 'controller'
  if (/董事|总经理|總經理|总裁|總裁|CEO|首席执行|首席執行|财务|財務|董秘|董事会秘书|董事會秘書|CFO|COO/.test(s)) return 'senior'
  if (/监事|監事|高管|高级管理|高級管理/.test(s)) return 'officer'
  if (/股东|股東|持股/.test(s)) return 'holder'
  return 'other'
}

function makeEvent(raw) {
  const date = dateOnly(raw.date)
  const action = ACTION_LABEL[raw.action] ? raw.action : 'other'
  const actor = String(raw.actor || '').trim() || '未具名'
  const role = String(raw.role || '').trim()
  const sharesRaw = num(raw.shares)
  const shares = sharesRaw == null ? null : Math.round(sharesRaw * 100) / 100
  const amount = num(raw.amount)
  const price = num(raw.price)
  const id = raw.id || eventId([
    raw.source || '',
    date || '',
    actor,
    action,
    shares == null ? '' : shares,
    amount == null ? '' : amount,
    raw.note || '',
  ])
  return {
    id,
    date,
    actor,
    role,
    seniority: raw.seniority || seniorityOf(role || actor),
    action,
    actionLabel: ACTION_LABEL[action],
    shares,
    amount,
    price,
    status: raw.status || null,
    purpose: raw.purpose || null,
    relation: raw.relation || null,
    note: raw.note || null,
    source: raw.source || 'manual',
    url: raw.url || null,
    manual: raw.manual === true || raw.source === 'manual',
  }
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'))
  } catch (error) {
    if (error && error.code === 'ENOENT') return fallback
    throw error
  }
}

async function writeJson(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const tmp = file + '.tmp'
  await fs.writeFile(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8')
  await fs.rename(tmp, file)
}

export async function readInsiders(dir, symbol) {
  return readJson(insiderPath(dir, symbol), null)
}

async function getJson(url, { referer, ua = UA, accept = 'application/json, text/plain, */*', retries = 2, timeoutMs = 20000 } = {}) {
  let lastError = null
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': ua,
          Accept: accept,
          ...(referer ? { Referer: referer } : {}),
        },
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (!res.ok) {
        const text = await res.text().catch(() => '')
        throw new Error(`请求失败 HTTP ${res.status}：${text.slice(0, 140)}`)
      }
      return await res.json()
    } catch (error) {
      lastError = error
      if (attempt < retries) await sleep(300 * (attempt + 1))
    }
  }
  throw lastError || new Error('请求失败')
}

async function getText(url, { ua = UA, accept = '*/*', retries = 2, timeoutMs = 30000 } = {}) {
  let lastError = null
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': ua, Accept: accept },
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (!res.ok) throw new Error(`请求失败 HTTP ${res.status}`)
      return await res.text()
    } catch (error) {
      lastError = error
      if (attempt < retries) await sleep(300 * (attempt + 1))
    }
  }
  throw lastError || new Error('请求失败')
}

async function eastmoneyPages(reportName, filter, sortColumns, { pageSize = 50, maxPages = 4 } = {}) {
  const rows = []
  let page = 1
  let pages = 1
  while (page <= pages && page <= maxPages) {
    const params = new URLSearchParams({
      reportName,
      columns: 'ALL',
      filter: filter || '',
      pageNumber: String(page),
      pageSize: String(pageSize),
      sortColumns,
      sortTypes: '-1',
      source: 'WEB',
      client: 'WEB',
    })
    const json = await getJson(`${VALUE_URL}?${params}`, { referer: 'https://data.eastmoney.com/' })
    if (!json || json.success === false) {
      if (json && json.code === 9201) break
      throw new Error((json && json.message) || `东财 ${reportName} 返回异常`)
    }
    const data = (json.result && json.result.data) || []
    rows.push(...data)
    pages = Number(json.result && json.result.pages) || 1
    if (!data.length) break
    page += 1
    if (page <= pages && page <= maxPages) await sleep(120)
  }
  return rows
}

function withinLookback(date) {
  if (!date) return true
  return date >= yearsAgoIso(LOOKBACK_YEARS)
}

function mapExecutive(row) {
  const change = num(row.CHANGE_NUM)
  if (change == null || change === 0) return null
  const date = dateOnly(row.CHANGE_DATE)
  if (!withinLookback(date)) return null
  const price = num(row.AVERAGE_PRICE)
  const amountWan = num(row.CHANGE_AMOUNT)
  const amount = amountWan && amountWan !== 0 ? Math.abs(amountWan) * 10000 : (price != null ? Math.abs(change) * price : null)
  const actor = row.EXECUTIVE_NAME || row.HOLDER_NAME || '高管'
  const role = row.POSITION || '高管'
  const relation = row.PERSON_DSE_RELATION && row.PERSON_DSE_RELATION !== '本人' ? row.PERSON_DSE_RELATION : null
  return makeEvent({
    date,
    actor,
    role,
    action: change > 0 ? 'buy' : 'sell',
    shares: Math.abs(change),
    amount,
    price,
    status: 'completed',
    relation,
    note: [row.CHANGE_REASON, relation ? `关系：${relation}` : null, row.SOURCES].filter(Boolean).join(' · '),
    source: 'eastmoney-executive',
    seniority: seniorityOf(role),
  })
}

function dedupeExecutives(events) {
  const rank = note => (/交易所/.test(note || '') ? 0 : 1)
  const best = new Map()
  for (const ev of events) {
    const key = [ev.date, ev.actor, ev.action, ev.shares].join('|')
    const prev = best.get(key)
    if (!prev || rank(ev.note) < rank(prev.note)) best.set(key, ev)
  }
  return [...best.values()]
}

function mapHolder(row) {
  const direction = String(row.DIRECTION || '')
  const signed = num(row.CHANGE_NUM_SYMBOL)
  const absWan = num(row.CHANGE_NUM)
  if (absWan == null && signed == null) return null
  const date = dateOnly(row.NOTICE_DATE || row.END_DATE || row.TRADE_DATE)
  if (!withinLookback(date)) return null
  const wan = absWan != null ? Math.abs(absWan) : Math.abs(signed)
  const shares = wan * 10000
  const price = num(row.TRADE_AVERAGE_PRICE) ?? num(row.REAL_PRICE) ?? num(row.CLOSE_PRICE)
  const sell = /减持|減持/.test(direction) || (signed != null && signed < 0)
  const holdRatio = num(row.HOLD_RATIO)
  const role = holdRatio != null ? `股东（变动后持股 ${holdRatio}%）` : '股东'
  return makeEvent({
    date,
    actor: row.HOLDER_NAME || '股东',
    role,
    seniority: holdRatio != null && holdRatio >= 5 ? 'controller' : 'holder',
    action: sell ? 'sell' : 'buy',
    shares,
    amount: price != null ? shares * price : null,
    price,
    status: 'completed',
    note: [
      direction || (sell ? '减持' : '增持'),
      row.MARKET,
      row.START_DATE && row.END_DATE ? `${dateOnly(row.START_DATE)} 至 ${dateOnly(row.END_DATE)}` : null,
      holdRatio != null ? `变动后持股 ${holdRatio}%` : null,
    ].filter(Boolean).join(' · '),
    source: 'eastmoney-holder',
  })
}

async function loadBuybackPlans(dir, { force = false } = {}) {
  const cached = await readJson(buybackCachePath(dir), null)
  if (!force && cached && cached.fetchedAt && Date.now() - Date.parse(cached.fetchedAt) < BUYBACK_CACHE_MS && Array.isArray(cached.rows)) {
    return cached.rows
  }
  const rows = []
  let page = 1
  let pages = 1
  const pageSize = 500
  while (page <= pages && page <= 20) {
    const params = new URLSearchParams({
      reportName: 'RPTA_WEB_BUYBACK',
      columns: 'ALL',
      pageNumber: String(page),
      pageSize: String(pageSize),
      sortColumns: 'dim_date',
      sortTypes: '-1',
      source: 'WEB',
      client: 'WEB',
    })
    const json = await getJson(`${VALUE_URL}?${params}`, { referer: 'https://data.eastmoney.com/gphg/' })
    if (!json || json.success === false) throw new Error((json && json.message) || '回购方案列表拉取失败')
    const data = (json.result && json.result.data) || []
    rows.push(...data)
    pages = Number(json.result && json.result.pages) || 1
    if (!data.length) break
    page += 1
    if (page <= pages) await sleep(80)
  }
  await writeJson(buybackCachePath(dir), { fetchedAt: new Date().toISOString(), rows })
  return rows
}

function mapBuybackPlan(row) {
  const date = dateOnly(row.noticedate || row.dim_date || row.repurstartdate || row.updatedate)
  if (!withinLookback(date)) return null
  const purpose = classifyBuybackPurpose(`${row.repurobjective || ''} ${row.remark || ''} ${row.bz || ''}`)
  const progress = String(row.repurprogress || '')
  const status = progress === '006' ? 'completed' : progress === '005' || progress === '003' ? 'stopped' : progress === '001' || progress === '002' ? 'planned' : 'ongoing'
  const amount = num(row.repuramount) ?? num(row.zjje) ?? num(row.repuramountlimit)
  const shares = num(row.repurnum) ?? num(row.zjsl)
  const price = num(row.hgjg_vag) ?? num(row.zjjg) ?? num(row.repurpricecap)
  const objective = String(row.repurobjective || '').replace(/\s+/g, ' ').slice(0, 180)
  return makeEvent({
    date,
    actor: row.securityshortname || '公司',
    role: '公司回购',
    seniority: 'controller',
    action: actionForPurpose(purpose),
    shares,
    amount,
    price,
    status,
    purpose,
    note: [
      PROGRESS_LABEL[progress] || (progress ? `进度 ${progress}` : null),
      purpose === 'cancel' ? '用途含注销' : purpose === 'incentive' ? '用途含股权激励或员工持股' : purpose === 'mixed' ? '用途同时提到注销与激励' : purpose === 'stabilize' ? '用途含维护公司价值或稳定股价' : '用途未写明注销或激励',
      objective,
    ].filter(Boolean).join(' · '),
    source: 'eastmoney-buyback',
  })
}

function mapBuybackTrade(row) {
  const date = dateOnly(row.GGRQ || row.TDATE)
  if (!withinLookback(date)) return null
  const shares = num(row.HGSL)
  const amount = num(row.HGJE)
  const low = num(row.HGZDJ)
  const high = num(row.HGZGJ)
  const price = low != null && high != null ? (low + high) / 2 : (low ?? high ?? num(row.SPJ))
  return makeEvent({
    date,
    actor: row.SNAME || '公司',
    role: '公司回购',
    seniority: 'controller',
    action: 'buyback_other',
    shares,
    amount,
    price,
    status: 'completed',
    purpose: 'unknown',
    note: `回购成交${low != null || high != null ? `，价格 ${low ?? '—'}–${high ?? '—'}` : ''}。用途以对应回购方案为准。`,
    source: 'eastmoney-buyback-trade',
  })
}

async function fetchAShare(dir, symbol, { force = false } = {}) {
  const code = String(symbol).split('.')[0]
  const errors = []
  const events = []
  let name = null

  try {
    const rows = await eastmoneyPages(
      'RPT_EXECUTIVE_HOLD_CHANGE',
      `(SECURITY_CODE="${code}")`,
      'CHANGE_DATE',
      { pageSize: 50, maxPages: 4 },
    )
    if (rows[0]) name = rows[0].SECURITY_NAME_ABBR || name
    events.push(...dedupeExecutives(rows.map(mapExecutive).filter(Boolean)))
  } catch (error) {
    errors.push(`高管增减持：${error.message}`)
  }

  try {
    const rows = await eastmoneyPages(
      'RPT_SHARE_HOLDER_INCREASE',
      `(SECURITY_CODE="${code}")`,
      'NOTICE_DATE',
      { pageSize: 50, maxPages: 4 },
    )
    if (rows[0]) name = rows[0].SECURITY_NAME_ABBR || name
    events.push(...rows.map(mapHolder).filter(Boolean))
  } catch (error) {
    errors.push(`股东增减持：${error.message}`)
  }

  try {
    const plans = await loadBuybackPlans(dir, { force })
    const mine = plans.filter(row => String(row.dim_scode || '') === code)
    if (mine[0]) name = mine[0].securityshortname || name
    events.push(...mine.map(mapBuybackPlan).filter(Boolean))
  } catch (error) {
    errors.push(`回购方案：${error.message}`)
  }

  try {
    const rows = await eastmoneyPages(
      'RPTA_WEB_GPHG',
      `(SCODE="${code}")`,
      'GGRQ',
      { pageSize: 50, maxPages: 3 },
    )
    if (rows[0]) name = rows[0].SNAME || name
    const trades = rows.map(mapBuybackTrade).filter(Boolean)
    const plans = events.filter(e => e.source === 'eastmoney-buyback')
    for (const trade of trades) {
      const plan = plans
        .filter(p => p.date && trade.date && p.date <= trade.date)
        .sort((a, b) => String(b.date).localeCompare(String(a.date)))[0]
      if (!plan || !plan.purpose || plan.purpose === 'unknown') continue
      trade.purpose = plan.purpose
      trade.action = plan.action === 'buyback_plan' ? 'buyback_other' : plan.action
      trade.actionLabel = ACTION_LABEL[trade.action]
      trade.note = `${trade.note || ''} 对应方案用途：${plan.purpose === 'cancel' ? '注销' : plan.purpose === 'incentive' ? '股权激励或员工持股' : plan.purpose === 'mixed' ? '注销与激励' : plan.purpose === 'stabilize' ? '维护公司价值' : plan.purpose}`.trim()
    }
    events.push(...trades)
  } catch (error) {
    errors.push(`回购成交：${error.message}`)
  }

  return { name, events, errors, market: 'A' }
}

function xmlValue(block, tag) {
  const own = block.match(new RegExp(`<${tag}>\\s*<value>([^<]*)</value>`))
  if (own) return own[1].trim()
  const nested = block.match(new RegExp(`<${tag}>[\\s\\S]*?<value>([^<]*)</value>\\s*</${tag}>`))
  if (nested) return nested[1].trim()
  const plain = block.match(new RegExp(`<${tag}>([^<]*)</${tag}>`))
  return plain ? plain[1].trim() : ''
}

function parseForm4(xml, { filingDate, url }) {
  const owner = xmlValue(xml, 'rptOwnerName') || '内部人'
  const title = xmlValue(xml, 'officerTitle')
  const isDirector = /<isDirector>\s*(1|true)\s*<\/isDirector>/i.test(xml)
  const isOfficer = /<isOfficer>\s*(1|true)\s*<\/isOfficer>/i.test(xml)
  const isTen = /<isTenPercentOwner>\s*(1|true)\s*<\/isTenPercentOwner>/i.test(xml)
  const planned = /<aff10b5One>\s*(1|true)\s*<\/aff10b5One>/i.test(xml)
  const role = title || (isDirector ? '董事' : isOfficer ? '高管' : isTen ? '持股 10% 以上股东' : '内部人')
  const blocks = [
    ...xml.matchAll(/<nonDerivativeTransaction>([\s\S]*?)<\/nonDerivativeTransaction>/g),
    ...xml.matchAll(/<derivativeTransaction>([\s\S]*?)<\/derivativeTransaction>/g),
  ]
  const events = []
  for (const match of blocks) {
    const block = match[1]
    const code = xmlValue(block, 'transactionCode') || (block.match(/<transactionCode>([^<]*)<\/transactionCode>/) || [])[1] || ''
    const shares = num(xmlValue(block, 'transactionShares'))
    const price = num(xmlValue(block, 'transactionPricePerShare'))
    const date = dateOnly(xmlValue(block, 'transactionDate')) || dateOnly(filingDate)
    if (!withinLookback(date)) continue
    let action = 'other'
    if (code === 'P') action = 'buy'
    else if (code === 'S') action = 'sell'
    else if (code === 'A' || code === 'M' || code === 'F' || code === 'X') action = 'grant'
    else continue
    if (shares == null) continue
    const codeNote = {
      P: '公开市场买入',
      S: '公开市场卖出',
      A: '授予',
      M: '行权',
      F: '扣税支付',
      X: '权证行权',
    }[code] || code
    events.push(makeEvent({
      date,
      actor: owner,
      role,
      seniority: isDirector || /CEO|Chief|President|Chair/i.test(role) ? 'senior' : seniorityOf(role),
      action,
      shares,
      amount: price != null ? shares * price : null,
      price,
      status: 'completed',
      note: [codeNote, planned ? '10b5-1 计划交易' : null, `Form 4 · ${filingDate || ''}`].filter(Boolean).join(' · '),
      source: 'sec-form4',
      url,
    }))
  }
  return events
}

async function resolveUsCompany(dir, symbol) {
  const ticker = String(symbol || '').split('.')[0].toUpperCase()
  const cacheFile = path.join(dir, 'insiders', '_sec-tickers.json')
  const cache = (await readJson(cacheFile, null)) || { rows: {} }
  const cached = cache.rows && (cache.rows[ticker] || cache.rows[ticker.replace('-', '.')])
  if (cached && cached.cik) return { ticker, ...cached }

  const variants = [...new Set([ticker, ticker.replace('-', '.'), ticker.replace('.', '-')])]
  let hit = null
  for (const key of variants) {
    const json = await getJson(`https://efts.sec.gov/LATEST/search-index?keysTyped=${encodeURIComponent(key)}`, {
      ua: SEC_UA,
      accept: 'application/json',
      timeoutMs: 20000,
    })
    const hits = (json && json.hits && json.hits.hits) || []
    const found = hits.find(h => {
      const tickers = String((h._source && h._source.tickers) || '').toUpperCase().split(/[,\s]+/)
      return tickers.includes(key) || tickers.includes(ticker)
    }) || hits.find(h => String((h._source && h._source.entity) || '').toUpperCase().includes(`(${key})`))
    if (found && found._id) {
      hit = {
        cik: String(found._id).padStart(10, '0'),
        title: String((found._source && found._source.entity) || ticker).replace(/\s*\([^)]*\)\s*$/, ''),
      }
      break
    }
  }
  if (!hit) throw new Error(`SEC 未找到 ticker ${ticker}（来自 ${symbol}）`)
  cache.rows = cache.rows || {}
  cache.rows[ticker] = hit
  cache.fetchedAt = new Date().toISOString()
  await writeJson(cacheFile, cache)
  return { ticker, ...hit }
}

async function fetchUsShare(dir, symbol) {
  const errors = []
  const events = []
  const { ticker, cik, title } = await resolveUsCompany(dir, symbol)
  const sub = await getJson(`https://data.sec.gov/submissions/CIK${cik}.json`, {
    ua: SEC_UA,
    accept: 'application/json',
  })
  const recent = (sub.filings && sub.filings.recent) || {}
  const forms = recent.form || []
  const cikNum = Number(cik)
  const form4 = []
  for (let i = 0; i < forms.length; i++) {
    const form = String(forms[i] || '')
    const filingDate = recent.filingDate && recent.filingDate[i]
    if (!withinLookback(dateOnly(filingDate))) continue
    const accession = recent.accessionNumber && recent.accessionNumber[i]
    if (!accession) continue
    const desc = String((recent.primaryDocDescription && recent.primaryDocDescription[i]) || '')
    if (form === '4' || form === '4/A') {
      form4.push({ filingDate, accession })
    } else if (/8-K/.test(form) && /repurchase|buy[\s-]?back/i.test(desc)) {
      const nodash = String(accession).replace(/-/g, '')
      events.push(makeEvent({
        date: dateOnly(filingDate),
        actor: title || ticker,
        role: '公司回购',
        seniority: 'controller',
        action: actionForPurpose(classifyBuybackPurpose(desc)),
        purpose: classifyBuybackPurpose(desc),
        status: 'planned',
        note: desc,
        source: 'sec-8k',
        url: `https://www.sec.gov/Archives/edgar/data/${cikNum}/${nodash}/`,
      }))
    }
  }
  const picked = form4.slice(0, 12)
  for (let i = 0; i < picked.length; i += 4) {
    const batch = picked.slice(i, i + 4)
    const parts = await Promise.all(batch.map(async item => {
      const nodash = String(item.accession).replace(/-/g, '')
      const url = `https://www.sec.gov/Archives/edgar/data/${cikNum}/${nodash}/form4.xml`
      try {
        const xml = await getText(url, { ua: SEC_UA, accept: 'application/xml,text/xml,*/*', retries: 2, timeoutMs: 35000 })
        if (!xml.includes('ownershipDocument')) throw new Error('Form 4 内容不是申报原文')
        return { events: parseForm4(xml, { filingDate: item.filingDate, url }) }
      } catch (error) {
        return { error: `Form 4 ${item.filingDate}：${error.message}` }
      }
    }))
    for (const part of parts) {
      if (part.error) errors.push(part.error)
      else events.push(...part.events)
    }
    if (i + 4 < picked.length) await sleep(150)
  }
  if (form4.length > picked.length) {
    errors.push(`Form 4 共 ${form4.length} 份，本次读取最近 ${picked.length} 份`)
  }
  return { name: title || ticker, events, errors, market: 'US' }
}

function classifyHkTitle(title) {
  const t = String(title || '')
  if (/購回|回购|回購|Buy-?back|Repurchase/i.test(t)) {
    const purpose = classifyBuybackPurpose(t)
    if (/一般授權|一般授权|授權|授权/.test(t) && !/翌日披露/.test(t)) {
      return { action: 'buyback_plan', purpose, role: '公司回购' }
    }
    return { action: purpose === 'unknown' ? 'buyback_other' : actionForPurpose(purpose), purpose, role: '公司回购' }
  }
  if (/增持|增購|購入股份/.test(t)) return { action: 'buy', purpose: null, role: '董事或主要股东' }
  if (/減持|减持|出售股份|沽出/.test(t)) return { action: 'sell', purpose: null, role: '董事或主要股东' }
  if (/權益披露|权益披露|Disclosure of Interests/i.test(t)) return { action: 'other', purpose: null, role: '权益披露' }
  return null
}

async function searchHkTitles(stockId, title, fromDate, toDate) {
  const params = new URLSearchParams({
    sortDir: '0',
    sortByOptions: 'DateTime',
    category: '0',
    market: 'SEHK',
    stockId: String(stockId),
    searchType: '0',
    documentType: '-1',
    t1code: '-2',
    t2Gcode: '-2',
    t2code: '-2',
    fromDate,
    toDate,
    title,
    rowRange: '100',
    lang: 'zh',
  })
  const res = await fetch(`https://www1.hkexnews.hk/search/titleSearchServlet.do?${params}`, {
    headers: { 'User-Agent': UA, Referer: 'https://www1.hkexnews.hk/search/titlesearch.xhtml?lang=zh' },
    signal: AbortSignal.timeout(20000),
  })
  if (!res.ok) throw new Error(`披露易查询失败 HTTP ${res.status}`)
  const data = await res.json()
  try {
    return JSON.parse(data.result || '[]')
  } catch {
    return []
  }
}

async function fetchHkShare(symbol) {
  const errors = []
  const events = []
  const info = await resolveHkStock(symbol)
  const to = new Date()
  const from = new Date()
  from.setFullYear(from.getFullYear() - LOOKBACK_YEARS)
  const fmt = d => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
  const queries = ['購回', '權益披露', '增持', '減持']
  const seen = new Set()
  for (const q of queries) {
    try {
      const rows = await searchHkTitles(info.stockId, q, fmt(from), fmt(to))
      for (const row of rows) {
        const title = String(row.TITLE || row.LONG_TEXT || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
        const link = row.FILE_LINK || ''
        const key = link || `${row.DATE_TIME}|${title}`
        if (!title || seen.has(key)) continue
        const kind = classifyHkTitle(title) || (q === '權益披露' ? { action: 'other', purpose: null, role: '权益披露' } : null)
        if (!kind) continue
        seen.add(key)
        const date = dateOnly(row.DATE_TIME) || dateOnly(String(row.DATE_TIME || '').replace(/\//g, '-'))
        const url = link ? (link.startsWith('http') ? link : `https://www1.hkexnews.hk${link}`) : null
        events.push(makeEvent({
          date,
          actor: info.nameZh || info.nameEn || info.code,
          role: kind.role,
          seniority: kind.role === '公司回购' ? 'controller' : 'senior',
          action: kind.action,
          purpose: kind.purpose,
          status: 'completed',
          note: title,
          source: 'hkexnews',
          url,
        }))
      }
    } catch (error) {
      errors.push(`披露易「${q}」：${error.message}`)
    }
    await sleep(150)
  }
  return { name: info.nameZh || info.nameEn || null, events, errors, market: 'HK' }
}

function sortEvents(events) {
  return events.slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || String(a.actor).localeCompare(String(b.actor)))
}

export function summarizeInsiders(record, { months = SUMMARY_MONTHS } = {}) {
  const events = (record && Array.isArray(record.events) ? record.events : []).filter(e => e && e.date)
  const since = monthsAgoIso(months)
  const recent = events.filter(e => e.date >= since)
  const count = action => recent.filter(e => e.action === action).length
  const buys = recent.filter(e => e.action === 'buy')
  const sells = recent.filter(e => e.action === 'sell')
  const seniorSells = sells.filter(e => e.seniority === 'senior' || e.seniority === 'controller')
  const seniorBuyers = new Set(buys.filter(e => e.seniority === 'senior' || e.seniority === 'controller').map(e => e.actor))
  const seniorSellers = new Set(seniorSells.map(e => e.actor))
  const cancel = recent.filter(e => e.action === 'buyback_cancel')
  const incentive = recent.filter(e => e.action === 'buyback_incentive')
  const buybacks = recent.filter(e => String(e.action || '').startsWith('buyback'))
  const netShares = buys.reduce((s, e) => s + (e.shares || 0), 0) - sells.reduce((s, e) => s + (e.shares || 0), 0)
  const flags = []
  if (seniorSellers.size >= 2) flags.push(`${seniorSellers.size} 名董事或高管在近 ${months} 个月有减持`)
  if (seniorBuyers.size >= 2) flags.push(`${seniorBuyers.size} 名董事、高管或大股东在近 ${months} 个月有增持`)
  if (cancel.length) flags.push(`近 ${months} 个月有 ${cancel.length} 条回购注销相关记录`)
  if (incentive.length && !cancel.length) flags.push('回购用途偏向股权激励或员工持股，股份仍可能回到市场')
  if (buybacks.some(e => e.status === 'planned' || e.status === 'ongoing')) flags.push('有回购方案尚未看到完成')
  if (!recent.length && events.length) flags.push(`近 ${months} 个月没有新的增减持或回购记录`)
  if (!events.length) flags.push('还没有内部人行为记录')

  let tone = 'neutral'
  if (seniorSellers.size >= 2 || (sells.length >= 3 && sells.length > buys.length * 2)) tone = 'bad'
  else if (incentive.length && !cancel.length && sells.length > buys.length) tone = 'warn'
  else if (buys.length > sells.length || cancel.some(e => e.status === 'completed')) tone = 'good'

  const headline = recent.length
    ? `近 ${months} 个月：增持 ${buys.length} 笔，减持 ${sells.length} 笔，回购注销 ${cancel.length} 条，回购用于激励 ${incentive.length} 条`
    : (record ? `已核对，近 ${months} 个月没有增减持或回购记录` : '尚未拉取内部人行为')

  return {
    months,
    since,
    total: events.length,
    recent: recent.length,
    buys: buys.length,
    sells: sells.length,
    seniorSells: seniorSells.length,
    seniorSellers: seniorSellers.size,
    buybackCancel: cancel.length,
    buybackIncentive: incentive.length,
    buybacks: buybacks.length,
    grants: count('grant'),
    netShares,
    tone,
    headline,
    flags,
    latestDate: events[0] ? sortEvents(events)[0].date : null,
  }
}

export function scoreGovernance(record) {
  if (!record || !record.fetchedAt) return { score: null, na: true, note: '尚未拉取内部人行为' }
  const s = summarizeInsiders(record)
  let score = 3
  if (s.buys > s.sells) score += 0.8
  if (s.seniorSellers >= 2) score -= 1.2
  else if (s.sells > s.buys && s.sells > 0) score -= 0.6
  if (s.buybackCancel > 0) score += 0.7
  if (s.buybackIncentive > 0 && s.buybackCancel === 0) score -= 0.3
  if (s.recent === 0) score = 3
  score = Math.max(0, Math.min(5, score))
  return { score, na: false, note: s.headline, summary: s }
}

export function publicSnapshot(record) {
  if (!record) {
    return {
      found: false,
      events: [],
      summary: summarizeInsiders(null),
      message: '尚未拉取内部人行为。可刷新，或用 stock_insiders action=refresh。',
    }
  }
  const events = sortEvents(record.events || [])
  return {
    found: true,
    symbol: record.symbol,
    name: record.name || null,
    market: record.market || null,
    fetchedAt: record.fetchedAt || null,
    sourceErrors: record.sourceErrors || [],
    summary: summarizeInsiders({ ...record, events }),
    events,
    message: summarizeInsiders({ ...record, events }).headline,
  }
}

async function fetchByMarket(dir, symbol, opts) {
  if (/\.(SH|SZ|BJ)$/i.test(symbol)) return fetchAShare(dir, symbol, opts)
  if (/\.HK$/i.test(symbol)) return fetchHkShare(symbol)
  if (/\.(US|NYSE|NASDAQ|AMEX|OTC)$/i.test(symbol)) return fetchUsShare(dir, symbol)
  throw new Error(`暂不支持该市场的内部人行为拉取：${symbol}`)
}

export async function refreshInsiders(dir, symbol, { force = false } = {}) {
  const prev = await readInsiders(dir, symbol)
  let fetched
  try {
    fetched = await fetchByMarket(dir, symbol, { force })
  } catch (error) {
    if (prev) {
      return {
        record: prev,
        snapshot: {
          ...publicSnapshot(prev),
          sourceErrors: [...(prev.sourceErrors || []), error.message],
        },
        fresh: [],
      }
    }
    throw error
  }
  const manual = ((prev && prev.events) || []).filter(e => e && e.manual)
  const merged = []
  const seen = new Set()
  for (const ev of [...fetched.events, ...manual]) {
    if (!ev || seen.has(ev.id)) continue
    seen.add(ev.id)
    merged.push(ev)
  }
  const record = {
    schema: 1,
    symbol,
    name: fetched.name || (prev && prev.name) || null,
    market: fetched.market,
    fetchedAt: new Date().toISOString(),
    sourceErrors: fetched.errors || [],
    events: sortEvents(merged),
  }
  await writeJson(insiderPath(dir, symbol), record)
  const prevIds = new Set(((prev && prev.events) || []).map(e => e.id))
  const fresh = prev && prev.fetchedAt
    ? record.events.filter(e => !e.manual && !prevIds.has(e.id))
    : []
  return { record, snapshot: publicSnapshot(record), fresh }
}

export async function addInsiderEvent(dir, symbol, input) {
  if (!input || typeof input !== 'object') throw new Error('手工记录需要 event 对象')
  if (!input.date) throw new Error('手工记录需要 date，如 2026-03-18')
  if (!input.action || !ACTION_LABEL[input.action]) {
    throw new Error(`action 只能是 ${Object.keys(ACTION_LABEL).join(' / ')}`)
  }
  const prev = (await readInsiders(dir, symbol)) || {
    schema: 1,
    symbol,
    name: null,
    market: null,
    fetchedAt: null,
    sourceErrors: [],
    events: [],
  }
  const event = makeEvent({ ...input, source: 'manual', manual: true })
  const events = (prev.events || []).filter(e => e.id !== event.id)
  events.push(event)
  const record = { ...prev, symbol, events: sortEvents(events), updatedAt: new Date().toISOString() }
  await writeJson(insiderPath(dir, symbol), record)
  return publicSnapshot(record)
}
