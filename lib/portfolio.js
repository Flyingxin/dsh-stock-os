/**
 * Manual investment portfolio (independent of dossiers / journal).
 * Stored at <dataDir>/portfolio.json — never auto-filled from stock_os archives.
 */

import { promises as fs } from 'node:fs'
import path from 'node:path'

export const PORTFOLIO_FILE = 'portfolio.json'
export const PORTFOLIO_HISTORY_DIR = 'portfolio-history'
export const PORTFOLIO_SCHEMA = 1

/** Local calendar day key YYYY-MM-DD (browser/host local timezone). */
export function localDateKey(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date)
  if (Number.isNaN(d.getTime())) return null
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function isDateKey(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))
}

/** Curated taxonomy: major buckets → practical subtypes from the user's asset map. */
export const PORTFOLIO_TAXONOMY = [
  {
    id: 'equity',
    label: '股票类',
    bucket: '增长桶',
    children: [
      { id: 'equity.ashare', label: 'A股个股' },
      { id: 'equity.hk', label: '港股个股' },
      { id: 'equity.us', label: '美股个股' },
      { id: 'equity.overseas', label: '其他境外个股' },
      { id: 'equity.etf_broad', label: '宽基指数/ETF' },
      { id: 'equity.etf_theme', label: '行业/主题ETF' },
      { id: 'equity.qdii', label: '跨境ETF/QDII' },
      { id: 'equity.active_fund', label: '主动股票基金' },
      { id: 'equity.enhanced', label: '指数增强基金' },
      { id: 'equity.reits', label: 'REITs' },
      { id: 'equity.adr', label: '存托凭证 ADR/CDR' },
      { id: 'equity.other', label: '其他股票类' },
    ],
  },
  {
    id: 'bond',
    label: '债券类',
    bucket: '防守桶',
    children: [
      { id: 'bond.cn_rate', label: '中国利率债' },
      { id: 'bond.cn_credit', label: '中国信用债' },
      { id: 'bond.cn_cd', label: '同业存单' },
      { id: 'bond.cn_convertible', label: '可转债/可交换债' },
      { id: 'bond.cn_abs', label: 'ABS/ABN' },
      { id: 'bond.cn_fund', label: '债券基金' },
      { id: 'bond.us_treasury', label: '美国国债/TIPS' },
      { id: 'bond.us_agency', label: '美国机构债' },
      { id: 'bond.us_muni', label: '美国市政债' },
      { id: 'bond.us_corp', label: '美国公司债' },
      { id: 'bond.us_abs', label: '美国 MBS/ABS' },
      { id: 'bond.us_etf', label: '美债ETF' },
      { id: 'bond.em', label: '其他市场/新兴市场债' },
      { id: 'bond.other', label: '其他债券类' },
    ],
  },
  {
    id: 'commodity',
    label: '贵金属及大宗',
    bucket: '抗通胀/避险桶',
    children: [
      { id: 'commodity.gold_physical', label: '实物黄金' },
      { id: 'commodity.gold_etf', label: '黄金ETF' },
      { id: 'commodity.gold_paper', label: '纸黄金/账户金' },
      { id: 'commodity.gold_deriv', label: '黄金期货/期权' },
      { id: 'commodity.silver', label: '白银' },
      { id: 'commodity.pgms', label: '铂金/钯金' },
      { id: 'commodity.oil', label: '原油' },
      { id: 'commodity.industrial', label: '工业金属' },
      { id: 'commodity.agri', label: '农产品' },
      { id: 'commodity.index', label: '综合商品指数/ETF' },
      { id: 'commodity.other', label: '其他商品类' },
    ],
  },
  {
    id: 'cash',
    label: '现金及类现金',
    bucket: '流动性桶',
    children: [
      { id: 'cash.demand', label: '活期存款' },
      { id: 'cash.mmf', label: '货币市场基金' },
      { id: 'cash.cd_index', label: '同业存单指数基金' },
      { id: 'cash.short_fund', label: '短期理财基金' },
      { id: 'cash.reverse_repo', label: '国债逆回购' },
      { id: 'cash.tbill', label: '短债/国库券' },
      { id: 'cash.fx', label: '外汇现金/外币存款' },
      { id: 'cash.broker', label: '券商现金管理' },
      { id: 'cash.other', label: '其他类现金' },
    ],
  },
  {
    id: 'deposit',
    label: '银行定存及存款',
    bucket: '保本桶',
    children: [
      { id: 'deposit.term', label: '定期存款' },
      { id: 'deposit.cd', label: '大额存单' },
      { id: 'deposit.structured', label: '结构性存款' },
      { id: 'deposit.call', label: '通知存款' },
      { id: 'deposit.agreement', label: '协定存款' },
      { id: 'deposit.fx_term', label: '外币定期存款' },
      { id: 'deposit.other', label: '其他存款类' },
    ],
  },
  {
    id: 'other',
    label: '其他',
    bucket: '其他',
    children: [
      { id: 'other.realty', label: '房地产/直接购房' },
      { id: 'other.insurance', label: '保险类（年金/增额寿）' },
      { id: 'other.pe', label: '私募股权/另类' },
      { id: 'other.fx', label: '外汇资产' },
      { id: 'other.crypto', label: '数字货币' },
      { id: 'other.collectible', label: '艺术品/收藏品' },
      { id: 'other.misc', label: '其他未分类' },
    ],
  },
]

const CATEGORY_INDEX = (() => {
  const map = new Map()
  for (const major of PORTFOLIO_TAXONOMY) {
    map.set(major.id, {
      id: major.id,
      label: major.label,
      bucket: major.bucket,
      majorId: major.id,
      majorLabel: major.label,
    })
    for (const child of major.children) {
      map.set(child.id, {
        id: child.id,
        label: child.label,
        bucket: major.bucket,
        majorId: major.id,
        majorLabel: major.label,
      })
    }
  }
  return map
})()

export function resolveCategory(categoryId) {
  const id = String(categoryId || '').trim()
  if (!id) return null
  if (CATEGORY_INDEX.has(id)) return CATEGORY_INDEX.get(id)
  const majorId = id.split('.')[0]
  if (CATEGORY_INDEX.has(majorId)) {
    const major = CATEGORY_INDEX.get(majorId)
    return {
      id,
      label: id,
      bucket: major.bucket,
      majorId: major.majorId,
      majorLabel: major.majorLabel,
    }
  }
  return {
    id: id || 'other.misc',
    label: id || '未分类',
    bucket: '其他',
    majorId: 'other',
    majorLabel: '其他',
  }
}

function newId() {
  return 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
}

export function emptyPortfolio() {
  return {
    schema: PORTFOLIO_SCHEMA,
    updatedAt: null,
    currency: 'CNY',
    items: [],
  }
}

function normalizeItem(raw) {
  const amount = Number(raw && raw.amount)
  const category = String((raw && raw.category) || 'other.misc').trim() || 'other.misc'
  const meta = resolveCategory(category)
  return {
    id: String((raw && raw.id) || newId()),
    category: meta.id,
    name: String((raw && raw.name) || '').trim(),
    symbol: String((raw && raw.symbol) || '').trim().toUpperCase(),
    amount: Number.isFinite(amount) && amount >= 0 ? amount : 0,
    note: String((raw && raw.note) || '').trim(),
  }
}

export function normalizePortfolio(raw) {
  const base = emptyPortfolio()
  if (!raw || typeof raw !== 'object') return base
  const currency = String(raw.currency || 'CNY').trim().toUpperCase() || 'CNY'
  const items = Array.isArray(raw.items)
    ? raw.items.map(normalizeItem).filter((it) => it.name || it.symbol || it.amount > 0)
    : []
  return {
    schema: PORTFOLIO_SCHEMA,
    updatedAt: raw.updatedAt || null,
    currency,
    items,
  }
}

export function portfolioPath(dir) {
  return path.join(dir, PORTFOLIO_FILE)
}

export function portfolioHistoryDir(dir) {
  return path.join(dir, PORTFOLIO_HISTORY_DIR)
}

export function portfolioHistoryPath(dir, dateKey) {
  if (!isDateKey(dateKey)) throw Object.assign(new Error('日期格式应为 YYYY-MM-DD'), { status: 400 })
  return path.join(portfolioHistoryDir(dir), `${dateKey}.json`)
}

export async function loadPortfolio(dir) {
  const file = portfolioPath(dir)
  try {
    const text = await fs.readFile(file, 'utf8')
    return normalizePortfolio(JSON.parse(text))
  } catch (error) {
    if (error && error.code === 'ENOENT') return emptyPortfolio()
    throw error
  }
}

async function writeJsonAtomic(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const tmp = file + '.tmp'
  await fs.writeFile(tmp, JSON.stringify(value, null, 2), 'utf8')
  await fs.rename(tmp, file)
}

/** One snapshot per calendar day: later saves the same day overwrite that day's file. */
export async function savePortfolioHistoryDay(dir, portfolio, dateKey = localDateKey()) {
  const day = isDateKey(dateKey) ? dateKey : localDateKey()
  const snapshot = {
    ...normalizePortfolio(portfolio),
    date: day,
    savedAt: portfolio.updatedAt || new Date().toISOString(),
  }
  await writeJsonAtomic(portfolioHistoryPath(dir, day), snapshot)
  return snapshot
}

export async function savePortfolio(dir, raw) {
  const portfolio = normalizePortfolio(raw)
  portfolio.updatedAt = new Date().toISOString()
  await writeJsonAtomic(portfolioPath(dir), portfolio)
  await savePortfolioHistoryDay(dir, portfolio, localDateKey())
  return portfolio
}

export async function listPortfolioHistoryDates(dir) {
  const histDir = portfolioHistoryDir(dir)
  let names = []
  try {
    names = await fs.readdir(histDir)
  } catch (error) {
    if (error && error.code === 'ENOENT') return []
    throw error
  }
  return names
    .filter((name) => /^\d{4}-\d{2}-\d{2}\.json$/.test(name))
    .map((name) => name.slice(0, 10))
    .sort()
}

export async function loadPortfolioHistory(dir, dateKey) {
  if (!isDateKey(dateKey)) throw Object.assign(new Error('日期格式应为 YYYY-MM-DD'), { status: 400 })
  try {
    const text = await fs.readFile(portfolioHistoryPath(dir, dateKey), 'utf8')
    const parsed = JSON.parse(text)
    const portfolio = normalizePortfolio(parsed)
    return {
      ...portfolio,
      date: dateKey,
      savedAt: parsed.savedAt || portfolio.updatedAt || null,
    }
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      throw Object.assign(new Error(`${dateKey} 没有保存过投资组合`), { status: 404 })
    }
    throw error
  }
}

export async function loadPortfolioHistoryRange(dir, from, to) {
  const dates = await listPortfolioHistoryDates(dir)
  const start = isDateKey(from) ? from : (dates[0] || null)
  const end = isDateKey(to) ? to : (dates[dates.length - 1] || null)
  if (!start || !end) return []
  const lo = start <= end ? start : end
  const hi = start <= end ? end : start
  const out = []
  for (const day of dates) {
    if (day < lo || day > hi) continue
    out.push(await loadPortfolioHistory(dir, day))
  }
  return out
}

export function summarizePortfolio(portfolio) {
  const p = normalizePortfolio(portfolio)
  const total = p.items.reduce((sum, it) => sum + (it.amount || 0), 0)
  const byMajor = new Map()
  const byBucket = new Map()
  const byCategory = new Map()

  for (const it of p.items) {
    const meta = resolveCategory(it.category)
    const amt = it.amount || 0
    const add = (map, key, label) => {
      const prev = map.get(key) || { id: key, label, amount: 0, count: 0 }
      prev.amount += amt
      prev.count += 1
      map.set(key, prev)
    }
    add(byMajor, meta.majorId, meta.majorLabel)
    add(byBucket, meta.bucket, meta.bucket)
    add(byCategory, meta.id, meta.majorLabel + ' / ' + meta.label)
  }

  const withShare = (map) => [...map.values()]
    .map((row) => ({
      ...row,
      share: total > 0 ? row.amount / total : 0,
    }))
    .sort((a, b) => b.amount - a.amount)

  return {
    currency: p.currency,
    updatedAt: p.updatedAt,
    total,
    itemCount: p.items.length,
    byMajor: withShare(byMajor),
    byBucket: withShare(byBucket),
    byCategory: withShare(byCategory),
    items: p.items.map((it) => {
      const meta = resolveCategory(it.category)
      return {
        ...it,
        majorId: meta.majorId,
        majorLabel: meta.majorLabel,
        categoryLabel: meta.label,
        bucket: meta.bucket,
        share: total > 0 ? (it.amount || 0) / total : 0,
      }
    }),
  }
}

function csvEscape(value) {
  const s = String(value == null ? '' : value)
  if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"'
  return s
}

function splitCsvLine(line) {
  const out = []
  let cur = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        cur += ch
      }
      continue
    }
    if (ch === '"') {
      inQuotes = true
      continue
    }
    if (ch === ',') {
      out.push(cur)
      cur = ''
      continue
    }
    cur += ch
  }
  out.push(cur)
  return out
}

function lookupCategoryId(taxonomy, majorLabel, categoryLabel) {
  const majorText = String(majorLabel || '').trim()
  const catText = String(categoryLabel || '').trim()
  const majors = taxonomy || PORTFOLIO_TAXONOMY
  let major = majors.find((m) => m.label === majorText || m.id === majorText)
  if (!major && majorText) {
    major = majors.find((m) => majorText.includes(m.label) || m.label.includes(majorText))
  }
  if (!major) return catText && CATEGORY_INDEX.has(catText) ? catText : 'other.misc'
  const child = (major.children || []).find((c) => c.label === catText || c.id === catText)
    || (major.children || []).find((c) => catText && (c.label.includes(catText) || catText.includes(c.label)))
  return (child && child.id) || (major.children && major.children[0] && major.children[0].id) || major.id
}

/** Parse exported CSV / portfolio JSON into a normalized portfolio draft. */
export function parsePortfolioImport(text, { taxonomy = PORTFOLIO_TAXONOMY } = {}) {
  const raw = String(text || '').replace(/^\uFEFF/, '').trim()
  if (!raw) throw Object.assign(new Error('导入内容为空'), { status: 400 })

  if (raw.startsWith('{') || raw.startsWith('[')) {
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch {
      throw Object.assign(new Error('JSON 无法解析'), { status: 400 })
    }
    const body = Array.isArray(parsed) ? { items: parsed } : parsed
    const portfolio = normalizePortfolio(body)
    if (!portfolio.items.length) throw Object.assign(new Error('JSON 里没有可用明细'), { status: 400 })
    return portfolio
  }

  const lines = raw.split(/\r?\n/).filter((line) => line.trim())
  if (lines.length < 2) throw Object.assign(new Error('CSV 至少需要表头和一行数据'), { status: 400 })

  const header = splitCsvLine(lines[0]).map((h) => h.trim())
  const idx = (names) => {
    for (const name of names) {
      const i = header.indexOf(name)
      if (i >= 0) return i
    }
    return -1
  }
  const iMajor = idx(['大类', 'major', 'Major'])
  const iCat = idx(['细分品类', '品类', 'category', 'Category'])
  const iName = idx(['名称', 'name', 'Name'])
  const iSymbol = idx(['代码', 'symbol', 'Symbol'])
  const iAmount = idx(['金额', 'amount', 'Amount'])
  const iNote = idx(['备注', 'note', 'Note'])
  const iCurrency = idx(['币种', 'currency', 'Currency'])
  if (iAmount < 0 && iName < 0) {
    throw Object.assign(new Error('CSV 缺少「名称」或「金额」列（需与导出格式一致）'), { status: 400 })
  }

  let currency = 'CNY'
  const items = []
  for (let r = 1; r < lines.length; r++) {
    const cols = splitCsvLine(lines[r])
    const majorLabel = iMajor >= 0 ? cols[iMajor] : ''
    if (String(majorLabel || '').trim() === '合计') continue
    const name = iName >= 0 ? String(cols[iName] || '').trim() : ''
    const symbol = iSymbol >= 0 ? String(cols[iSymbol] || '').trim() : ''
    const amountRaw = iAmount >= 0 ? String(cols[iAmount] || '').replace(/,/g, '') : ''
    const amount = Number(amountRaw)
    const note = iNote >= 0 ? String(cols[iNote] || '').trim() : ''
    if (iCurrency >= 0 && cols[iCurrency] && String(cols[iCurrency]).trim()) {
      currency = String(cols[iCurrency]).trim().toUpperCase()
    }
    if (!name && !symbol && !(Number.isFinite(amount) && amount > 0)) continue
    items.push({
      category: lookupCategoryId(taxonomy, majorLabel, iCat >= 0 ? cols[iCat] : ''),
      name,
      symbol,
      amount: Number.isFinite(amount) && amount >= 0 ? amount : 0,
      note,
    })
  }
  const portfolio = normalizePortfolio({ currency, items })
  if (!portfolio.items.length) throw Object.assign(new Error('CSV 里没有可导入的明细行'), { status: 400 })
  return portfolio
}

/** Excel-friendly CSV (UTF-8 BOM). Optional date column for history rows. */
export function portfolioToCsv(portfolio, { date = null } = {}) {
  const summary = summarizePortfolio(portfolio)
  const withDate = Boolean(date)
  const header = [
    ...(withDate ? ['日期'] : []),
    '大类', '细分品类', '风险桶', '名称', '代码', '金额', '占比%', '币种', '备注',
  ]
  const lines = [header.join(',')]
  for (const it of summary.items) {
    lines.push([
      ...(withDate ? [date] : []),
      it.majorLabel,
      it.categoryLabel,
      it.bucket,
      it.name,
      it.symbol,
      it.amount,
      (it.share * 100).toFixed(2),
      summary.currency,
      it.note,
    ].map(csvEscape).join(','))
  }
  lines.push([
    ...(withDate ? [date] : []),
    '合计', '', '', '', '', summary.total, summary.total > 0 ? '100.00' : '0.00', summary.currency, '',
  ].map(csvEscape).join(','))
  return '\uFEFF' + lines.join('\r\n')
}

/** Export one or many history days; multi-day CSV always includes 日期. */
export function portfolioHistoryToCsv(snapshots) {
  const rows = Array.isArray(snapshots) ? snapshots : []
  if (!rows.length) return '\uFEFF' + ['日期', '大类', '细分品类', '风险桶', '名称', '代码', '金额', '占比%', '币种', '备注'].join(',')
  if (rows.length === 1) {
    return portfolioToCsv(rows[0], { date: rows[0].date || null })
  }
  const header = ['日期', '大类', '细分品类', '风险桶', '名称', '代码', '金额', '占比%', '币种', '备注']
  const lines = [header.join(',')]
  for (const snap of rows) {
    const summary = summarizePortfolio(snap)
    const day = snap.date || ''
    for (const it of summary.items) {
      lines.push([
        day,
        it.majorLabel,
        it.categoryLabel,
        it.bucket,
        it.name,
        it.symbol,
        it.amount,
        (it.share * 100).toFixed(2),
        summary.currency,
        it.note,
      ].map(csvEscape).join(','))
    }
    lines.push([
      day, '合计', '', '', '', '', summary.total,
      summary.total > 0 ? '100.00' : '0.00', summary.currency, '',
    ].map(csvEscape).join(','))
  }
  return '\uFEFF' + lines.join('\r\n')
}

export async function exportPortfolioCsv(dir, { from = null, to = null, date = null } = {}) {
  if (isDateKey(date)) {
    const snap = await loadPortfolioHistory(dir, date)
    return {
      csv: portfolioToCsv(snap, { date }),
      filename: `portfolio-${date}.csv`,
      dates: [date],
    }
  }
  if (isDateKey(from) || isDateKey(to)) {
    const snaps = await loadPortfolioHistoryRange(dir, from, to)
    if (!snaps.length) {
      throw Object.assign(new Error('该时间范围内没有历史记录'), { status: 404 })
    }
    const lo = snaps[0].date
    const hi = snaps[snaps.length - 1].date
    return {
      csv: portfolioHistoryToCsv(snaps),
      filename: `portfolio-${lo}_${hi}.csv`,
      dates: snaps.map((s) => s.date),
    }
  }
  const portfolio = await loadPortfolio(dir)
  const stamp = localDateKey() || 'current'
  return {
    csv: portfolioToCsv(portfolio),
    filename: `portfolio-${stamp}.csv`,
    dates: [],
  }
}

export function buildPortfolioChatPrompt(portfolio) {
  const summary = summarizePortfolio(portfolio)
  const fmt = (n) => Number(n || 0).toLocaleString('zh-CN', { maximumFractionDigits: 2 })
  const pct = (share) => ((share || 0) * 100).toFixed(1) + '%'
  const lines = [
    '请分析我的投资组合配置（用户手工维护的资产配置页，与档案工作台/持仓档案无关，请勿调用 stock_os 去改档案）：',
    '',
    `币种：${summary.currency}`,
    `总市值/金额：${fmt(summary.total)}`,
    `明细条数：${summary.itemCount}`,
    '',
    '按大类：',
  ]
  if (!summary.byMajor.length) {
    lines.push('- （暂无条目）')
  } else {
    for (const row of summary.byMajor) {
      lines.push(`- ${row.label}：${fmt(row.amount)}（${pct(row.share)}，${row.count} 条）`)
    }
  }
  lines.push('', '按风险桶：')
  if (!summary.byBucket.length) {
    lines.push('- （暂无条目）')
  } else {
    for (const row of summary.byBucket) {
      lines.push(`- ${row.label}：${fmt(row.amount)}（${pct(row.share)}）`)
    }
  }
  lines.push('', '明细：')
  if (!summary.items.length) {
    lines.push('（空）')
  } else {
    summary.items.forEach((it, i) => {
      const who = [it.name, it.symbol].filter(Boolean).join(' ')
      const note = it.note ? ` · 备注：${it.note}` : ''
      lines.push(
        `${i + 1}. [${it.majorLabel}/${it.categoryLabel}] ${who || '未命名'} · ${fmt(it.amount)}（${pct(it.share)}）${note}`,
      )
    })
  }
  lines.push(
    '',
    '请从以下方面点评，并给出可执行的调整建议（不要假设我有未列出的仓位）：',
    '1) 大类集中度与风险桶结构是否合理',
    '2) 单一品种/单一品类是否过重',
    '3) 流动性、久期与保本资产是否够用',
    '4) 抗通胀/避险敞口是否缺失或过量',
    '5) 按我的现状给一版更均衡的目标比例区间（说明假设）',
  )
  return lines.join('\n')
}
