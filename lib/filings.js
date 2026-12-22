/**
 * Annual-report filings (底稿): local PDF/HTML → TXT gate before stock_data.
 *
 * Layout under dataDir:
 *   filings/<SYMBOL>/pdf/YYYY_公司_年报.pdf|.html
 *   filings/<SYMBOL>/txt/YYYY_公司_年报.txt
 *   filings/<SYMBOL>/manifest.json
 *
 * Auto-fetch:
 *   A 股 → 巨潮 cninfo
 *   H 股 → 披露易 HKEXnews titleSearch
 *   美股 → SEC EDGAR submissions (10-K / 20-F / 40-F HTML)
 */
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'

export const MIN_FILING_YEARS = 5
export const TEXT_MIN_CHARS = 5000
export const TEXT_MIN_CHARS_PER_PAGE = 40

const CNINFO_QUERY = 'https://www.cninfo.com.cn/new/hisAnnouncement/query'
const CNINFO_STATIC = 'https://static.cninfo.com.cn/'
const HKEX_STOCKS = 'https://www1.hkexnews.hk/ncms/script/eds/activestock_sehk_e.json'
const HKEX_STOCKS_C = 'https://www1.hkexnews.hk/ncms/script/eds/activestock_sehk_c.json'
const HKEX_STOCKS_INACTIVE = 'https://www1.hkexnews.hk/ncms/script/eds/inactivestock_sehk_e.json'
const HKEX_SEARCH = 'https://www1.hkexnews.hk/search/titleSearchServlet.do'
const HKEX_HOST = 'https://www1.hkexnews.hk'
const SEC_TICKERS = 'https://www.sec.gov/files/company_tickers.json'
const SEC_SUBMISSIONS = 'https://data.sec.gov/submissions/CIK'
const SEC_ARCHIVES = 'https://www.sec.gov/Archives/edgar/data'
/**
 * SEC requires a descriptive User-Agent with contact email.
 * Avoid github noreply / browser-like UAs — those get HTTP 403 from SEC edge.
 */
const SEC_UA = 'dsh-stock-os research contact@example.com'
const UA = 'dsh-stock-os/0.5 (filings; +https://github.com/Flyingxin/dsh-stock-os)'

const EXCLUDE_TITLE = [
  '摘要', '英文', '半年度', '一季报', '一季度', '三季报', '三季度',
  '取消', '已取消', '申报稿', '征求意见', '意见稿', 'H股', '补充更正公告',
]

const HK_EXCLUDE = [
  'ESG', '中期', '半年度', '季度', 'INTERIM', 'QUARTERLY', 'SUMMARY', '摘要',
  'CIRCULAR', '通函', 'RESULTS ANNOUNCEMENT', '業績公告', '月報表', 'MONTHLY RETURN',
]

const US_ANNUAL_FORMS = new Set(['10-K', '20-F', '40-F'])

export const filingsDir = (dir, symbol) => path.join(dir, 'filings', symbol)
export const filingsPdfDir = (dir, symbol) => path.join(filingsDir(dir, symbol), 'pdf')
export const filingsTxtDir = (dir, symbol) => path.join(filingsDir(dir, symbol), 'txt')
export const filingsManifestPath = (dir, symbol) => path.join(filingsDir(dir, symbol), 'manifest.json')

export function isAShare(symbol) {
  return /\.(SH|SZ|BJ)$/i.test(String(symbol || ''))
}

export function isHkShare(symbol) {
  return /\.HK$/i.test(String(symbol || ''))
}

export function isUsShare(symbol) {
  return /\.(US|NYSE|NASDAQ|AMEX|OTC)$/i.test(String(symbol || ''))
}

export function supportsAutoFetch(symbol) {
  return isAShare(symbol) || isHkShare(symbol) || isUsShare(symbol)
}

export function marketOf(symbol) {
  const m = String(symbol || '').toUpperCase().match(/\.([A-Z]+)$/)
  return m ? m[1] : null
}

export function codeOf(symbol) {
  return String(symbol || '').split('.')[0]
}

/** HK display code: 700 / 0700 / 00700 → 00700 */
export function hkCode5(symbol) {
  const digits = codeOf(symbol).replace(/\D/g, '')
  if (!digits) return ''
  return digits.padStart(5, '0')
}

export function usTicker(symbol) {
  return codeOf(symbol).toUpperCase()
}

/** Sanitize company short name for filenames. */
export function safeCompanyName(name, fallback = '公司') {
  const raw = String(name || fallback).trim() || fallback
  return raw
    .replace(/<[^>]+>/g, '')
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, '')
    .slice(0, 40) || fallback
}

export function filingBaseName(year, companyName) {
  return `${year}_${safeCompanyName(companyName)}_年报`
}

/**
 * Latest fiscal year that should normally be disclosed by `asOf`.
 * A/H: annual reports for year Y are typically due by 30 Apr of Y+1.
 * US: start from current calendar year (Sep/Jun FY may already have filed);
 * missing newest slides the five-year window back.
 */
export function provisionalLatestYear(asOf = new Date(), symbol = null) {
  const y = asOf.getFullYear()
  if (symbol && isUsShare(symbol)) return y
  const cutoff = new Date(y, 3, 30, 23, 59, 59) // Apr 30
  return asOf.getTime() > cutoff.getTime() ? y - 1 : y - 2
}

export function yearsEndingAt(latest, count = MIN_FILING_YEARS) {
  const out = []
  for (let i = count - 1; i >= 0; i--) out.push(latest - i)
  return out
}

function stripTags(s) {
  return String(s || '').replace(/<[^>]+>/g, '').replace(/\s+/g, '')
}

export function isFullAnnualTitle(title, year) {
  const t = stripTags(title)
  if (!t) return false
  if (EXCLUDE_TITLE.some(x => t.includes(x))) return false
  const y = String(year)
  const hasYearReport =
    t.includes(`${y}年年度报告`)
    || t.includes(`${y}年度报告`)
    || (t.includes(y) && (t.includes('年度报告') || /年报$/.test(t) || t.includes('年报')))
  if (!hasYearReport) return false
  // Prefer full 年度报告; bare 年报 ok if not summary
  return t.includes('年度报告') || t.includes('年报')
}

async function ensureDirs(dir, symbol) {
  await fs.mkdir(filingsPdfDir(dir, symbol), { recursive: true })
  await fs.mkdir(filingsTxtDir(dir, symbol), { recursive: true })
}

async function readManifest(dir, symbol) {
  try {
    const text = await fs.readFile(filingsManifestPath(dir, symbol), 'utf8')
    return JSON.parse(text)
  } catch (error) {
    if (error && error.code === 'ENOENT') return null
    throw error
  }
}

async function writeManifest(dir, symbol, manifest) {
  await ensureDirs(dir, symbol)
  const file = filingsManifestPath(dir, symbol)
  const tmp = file + '.tmp'
  await fs.writeFile(tmp, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
  await fs.rename(tmp, file)
  return file
}

async function listNamed(dirPath, re) {
  try {
    const names = await fs.readdir(dirPath)
    return names.filter(n => re.test(n))
  } catch (error) {
    if (error && error.code === 'ENOENT') return []
    throw error
  }
}

function yearFileRe(year, ext) {
  return new RegExp(`^${year}_.+_年报\\.${ext}$`, 'i')
}

async function findYearFile(dirPath, year, ext) {
  const names = await listNamed(dirPath, yearFileRe(year, ext))
  if (!names.length) return null
  // Prefer exact pattern; if multiple, pick shortest (less suffix noise)
  names.sort((a, b) => a.length - b.length || a.localeCompare(b))
  return path.join(dirPath, names[0])
}

async function fileMeta(filePath) {
  if (!filePath) return null
  try {
    const st = await fs.stat(filePath)
    return { path: filePath, bytes: st.size, mtimeMs: st.mtimeMs }
  } catch {
    return null
  }
}

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

export function manualDropMessage(dir, symbol, {
  years = [],
  companyName = '公司',
  missing = [],
  reasons = [],
} = {}) {
  const pdfDir = filingsPdfDir(dir, symbol)
  const name = safeCompanyName(companyName)
  const yearList = (years.length ? years : ['YYYY']).join('、')
  const miss = missing.length ? missing.join('、') : yearList
  const why = reasons.length ? `\n原因：${reasons.join('；')}` : ''
  return (
    `无法自动凑齐近五年完整年报底稿（缺：${miss}）。分析已停止，不允许开始财务分析。${why}\n`
    + `请自行下载【文字型】完整年度报告（不要摘要/英文版/扫描件），放到：\n  ${pdfDir}\n`
    + `命名格式：YYYY_${name}_年报.pdf（需要的年份：${yearList}）\n`
    + `放好后执行：stock_filings action=prepare symbol=${symbol}\n`
    + `工具会转成 TXT，再允许进入 stock_data / 调研分析。`
  )
}

/**
 * Local inventory for target years (no network).
 */
export async function checkFilings(dir, symbol, {
  name = null,
  asOf = new Date(),
  latestYear = null,
  years = null,
} = {}) {
  const latest = latestYear != null ? Number(latestYear) : provisionalLatestYear(asOf, symbol)
  const targetYears = years && years.length ? years.map(Number) : yearsEndingAt(latest)
  const companyHint = name || (await readManifest(dir, symbol))?.name || null

  const rows = []
  for (const year of targetYears) {
    const pdf = await fileMeta(await findYearFile(filingsPdfDir(dir, symbol), year, 'pdf'))
    const html = await fileMeta(await findYearFile(filingsPdfDir(dir, symbol), year, 'html'))
    const source = pdf || html
    const txt = await fileMeta(await findYearFile(filingsTxtDir(dir, symbol), year, 'txt'))
    let textOk = false
    let chars = 0
    if (txt) {
      try {
        const body = await fs.readFile(txt.path, 'utf8')
        chars = body.length
        textOk = chars >= TEXT_MIN_CHARS
      } catch {
        textOk = false
      }
    }
    const sourceOk = Boolean(source && source.bytes >= 8_000)
    const stale = Boolean(source && txt && txt.mtimeMs < source.mtimeMs)
    let status = 'missing_source'
    if (sourceOk && textOk && !stale) status = 'ready'
    else if (sourceOk && (!txt || stale || !textOk)) status = 'need_convert'
    else if (!sourceOk && txt && textOk) status = 'txt_only'
    rows.push({
      year,
      status,
      sourcePath: source ? source.path : null,
      sourceKind: pdf ? 'pdf' : html ? 'html' : null,
      sourceBytes: source ? source.bytes : 0,
      txtPath: txt ? txt.path : null,
      chars,
      textOk,
      stale,
    })
  }

  const readyYears = rows.filter(r => r.status === 'ready').map(r => r.year)
  const missingSource = rows.filter(r => r.status === 'missing_source').map(r => r.year)
  const needConvert = rows.filter(r => r.status === 'need_convert').map(r => r.year)
  const ok = readyYears.length >= MIN_FILING_YEARS
    && missingSource.length === 0
    && needConvert.length === 0
    && rows.every(r => r.status === 'ready')

  const pdfDir = filingsPdfDir(dir, symbol)
  return {
    ok,
    symbol,
    name: companyHint,
    market: marketOf(symbol),
    aShare: isAShare(symbol),
    latestYear: latest,
    years: targetYears,
    readyYears,
    missingSource,
    needConvert,
    rows,
    pdfDir,
    txtDir: filingsTxtDir(dir, symbol),
    message: ok
      ? `近五年年报底稿已就绪（${targetYears[0]}–${targetYears[targetYears.length - 1]}）`
      : manualDropMessage(dir, symbol, {
        years: targetYears,
        companyName: companyHint || '公司',
        missing: [...missingSource, ...needConvert.map(y => `${y}(待转TXT)`)],
        reasons: [
          missingSource.length ? `缺原文：${missingSource.join('、')}` : null,
          needConvert.length ? `待转换：${needConvert.join('、')}` : null,
          !supportsAutoFetch(symbol)
            ? '该市场暂无自动下载：请人工投放完整年报/10-K'
            : null,
        ].filter(Boolean),
      }),
  }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function cninfoPost(form, { retries = 2 } = {}) {
  const body = new URLSearchParams(form).toString()
  let lastError = null
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(CNINFO_QUERY, {
        method: 'POST',
        headers: {
          'User-Agent': UA,
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          Referer: 'https://www.cninfo.com.cn/new/commonUrl/pageOfSearch?url=disclosure/list/search',
          Origin: 'https://www.cninfo.com.cn',
        },
        body,
      })
      if (!res.ok) {
        const text = await res.text().catch(() => '')
        throw new Error(`巨潮查询失败 HTTP ${res.status}：${text.slice(0, 200)}`)
      }
      return await res.json()
    } catch (error) {
      lastError = error
      if (attempt < retries) await sleep(400 * (attempt + 1))
    }
  }
  throw lastError || new Error('巨潮查询失败')
}

function columnForSymbol(symbol) {
  const m = marketOf(symbol)
  if (m === 'SH') return 'sse'
  if (m === 'SZ' || m === 'BJ') return 'szse'
  return 'szse'
}

/**
 * Search cninfo for one fiscal year's full annual report.
 * Disclosure window is typically calendar year (fiscalYear + 1).
 */
export async function queryCninfoAnnual(symbol, fiscalYear) {
  const code = codeOf(symbol)
  const disclosureYear = Number(fiscalYear) + 1
  // Window covers early-year disclosures; retry with a wider band if empty.
  const ranges = [
    `${disclosureYear}-01-01~${disclosureYear}-12-31`,
    `${fiscalYear}-12-01~${disclosureYear}-06-30`,
  ]
  const items = []
  const seen = new Set()
  for (const seDate of ranges) {
    const form = {
      pageNum: '1',
      pageSize: '30',
      column: columnForSymbol(symbol),
      tabName: 'fulltext',
      plate: '',
      stock: '',
      searchkey: code,
      secid: '',
      category: 'category_ndbg_szsh',
      trade: '',
      seDate,
      sortName: '',
      sortType: '',
      isHLtitle: 'true',
    }
    const data = await cninfoPost(form)
    for (const item of data.announcements || []) {
      const title = stripTags(item.announcementTitle)
      if (item.secCode && String(item.secCode) !== code) continue
      if (!isFullAnnualTitle(title, fiscalYear)) continue
      const adjunct = item.adjunctUrl
      if (!adjunct || seen.has(adjunct)) continue
      seen.add(adjunct)
      items.push({
        title,
        secCode: item.secCode,
        secName: stripTags(item.secName),
        announcementId: item.announcementId,
        adjunctUrl: adjunct,
        url: CNINFO_STATIC + adjunct,
        sizeKb: item.adjunctSize || null,
        time: item.announcementTime || null,
      })
    }
    if (items.length) break
    await sleep(250)
  }
  // Prefer exact 「YYYY年年度报告」 over looser matches
  items.sort((a, b) => {
    const score = t => {
      let s = 0
      if (t.includes(`${fiscalYear}年年度报告`) && !/摘要|英文/.test(t)) s += 10
      if (t.endsWith('年度报告') || t.includes('年度报告')) s += 5
      return -s
    }
    return score(a.title) - score(b.title) || a.title.length - b.title.length
  })
  return items
}

async function downloadBinary(url, {
  userAgent = UA,
  referer = 'https://www.cninfo.com.cn/',
  minBytes = 1000,
} = {}) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': userAgent,
      Referer: referer,
      Accept: '*/*',
    },
  })
  if (!res.ok) throw new Error(`下载失败 HTTP ${res.status}：${url}`)
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length < minBytes) throw new Error(`下载文件过小（${buf.length} bytes）：${url}`)
  return buf
}

function stripHtmlBreaks(s) {
  return String(s || '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
}

let hkStockCache = null
async function loadHkStocks() {
  if (hkStockCache) return hkStockCache
  const map = new Map()
  // Active English first, then Chinese names, then inactive only for missing codes
  // (inactive can reuse old codes like 00700→YAOHAN and must not overwrite TENCENT).
  for (const url of [HKEX_STOCKS, HKEX_STOCKS_C, HKEX_STOCKS_INACTIVE]) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': UA, Referer: 'https://www1.hkexnews.hk/' },
      })
      if (!res.ok) continue
      const data = await res.json()
      const rows = Array.isArray(data) ? data : Object.values(data || {})
      const inactive = url.includes('inactive')
      const chinese = url.includes('_c.json')
      for (const row of rows) {
        const code = String(row.c || row.code || '').padStart(5, '0')
        if (!code || code === '00000') continue
        const prev = map.get(code)
        if (inactive && prev) continue
        if (chinese && prev) {
          map.set(code, {
            ...prev,
            nameZh: row.n || prev.nameZh || prev.nameEn,
          })
          continue
        }
        map.set(code, {
          stockId: String(row.i || row.stockId || (prev && prev.stockId) || ''),
          nameEn: (!chinese && (row.n || (prev && prev.nameEn))) || (prev && prev.nameEn) || '',
          nameZh: (prev && prev.nameZh) || row.nc || row.nameC || '',
        })
      }
    } catch {
      // try next list
    }
  }
  hkStockCache = map
  return map
}

export async function resolveHkStock(symbol) {
  const code = hkCode5(symbol)
  const map = await loadHkStocks()
  const hit = map.get(code)
  if (!hit || !hit.stockId) {
    throw new Error(`披露易未找到港股代码 ${code}（来自 ${symbol}）`)
  }
  return { code, ...hit }
}

export function isHkAnnualTitle(title, year) {
  const t = stripHtmlBreaks(title).toUpperCase().replace(/\s+/g, ' ')
  if (!t) return false
  if (HK_EXCLUDE.some(x => t.includes(String(x).toUpperCase()))) return false
  const y = String(year)
  const hasYear = t.includes(y)
  const isAnnual =
    t.includes('年報')
    || t.includes('年度報告')
    || t.includes('ANNUAL REPORT')
  return hasYear && isAnnual
}

/**
 * HKEXnews title search for one fiscal year's full annual report PDF.
 */
export async function queryHkexAnnual(symbol, fiscalYear) {
  const { code, stockId, nameEn, nameZh } = await resolveHkStock(symbol)
  const y = Number(fiscalYear)
  const ranges = [
    [`${y + 1}0101`, `${y + 1}1231`],
    [`${y}1201`, `${y + 1}0630`],
  ]
  const items = []
  const seen = new Set()
  for (const [fromDate, toDate] of ranges) {
    for (const lang of ['zh', 'E']) {
      const params = new URLSearchParams({
        sortDir: '0',
        sortByOptions: 'DateTime',
        category: '0',
        market: 'SEHK',
        stockId: String(stockId),
        searchType: '1',
        documentType: '-1',
        t1code: '40000',
        t2Gcode: '-2',
        t2code: '40100',
        fromDate,
        toDate,
        title: '',
        rowRange: '50',
        lang,
      })
      const res = await fetch(`${HKEX_SEARCH}?${params}`, {
        headers: {
          'User-Agent': UA,
          Referer: `https://www1.hkexnews.hk/search/titlesearch.xhtml?lang=${lang === 'zh' ? 'zh' : 'en'}`,
        },
      })
      if (!res.ok) throw new Error(`披露易查询失败 HTTP ${res.status}`)
      const data = await res.json()
      let rows = []
      try {
        rows = JSON.parse(data.result || '[]')
      } catch {
        rows = []
      }
      for (const row of rows) {
        const title = stripHtmlBreaks(row.TITLE || row.LONG_TEXT || '')
        if (!isHkAnnualTitle(title, y)) continue
        const codes = stripHtmlBreaks(row.STOCK_CODE || '').split(/\s+/).filter(Boolean)
        if (codes.length && !codes.some(c => c.replace(/\D/g, '').padStart(5, '0') === code)) continue
        if (String(row.FILE_TYPE || '').toUpperCase() !== 'PDF') continue
        const link = row.FILE_LINK
        if (!link || seen.has(link)) continue
        seen.add(link)
        items.push({
          title,
          secCode: code,
          secName: nameZh || nameEn || code,
          url: link.startsWith('http') ? link : HKEX_HOST + link,
          kind: 'pdf',
          source: 'hkexnews',
          chinese: /_c\.pdf$/i.test(link) || /年報|年度報告/.test(title),
        })
      }
      if (items.length) break
      await sleep(200)
    }
    if (items.length) break
    await sleep(200)
  }
  items.sort((a, b) => Number(b.chinese) - Number(a.chinese) || a.title.length - b.title.length)
  return items
}

let secTickerCache = null
async function loadSecTickers() {
  if (secTickerCache) return secTickerCache
  const res = await fetch(SEC_TICKERS, {
    headers: { 'User-Agent': SEC_UA, Accept: 'application/json' },
  })
  if (!res.ok) throw new Error(`SEC company_tickers HTTP ${res.status}`)
  const data = await res.json()
  const map = new Map()
  for (const row of Object.values(data || {})) {
    const ticker = String(row.ticker || '').toUpperCase()
    if (!ticker) continue
    map.set(ticker, {
      cik: String(row.cik_str).padStart(10, '0'),
      title: row.title || ticker,
    })
  }
  secTickerCache = map
  return map
}

export async function resolveSecCompany(symbol) {
  const ticker = usTicker(symbol)
  const map = await loadSecTickers()
  const hit = map.get(ticker)
  if (!hit) throw new Error(`SEC 未找到 ticker ${ticker}（来自 ${symbol}）`)
  return { ticker, ...hit }
}

function fiscalYearFromSecDates(reportDate, filingDate) {
  if (reportDate && /^\d{4}/.test(reportDate)) return Number(reportDate.slice(0, 4))
  if (filingDate && /^\d{4}/.test(filingDate)) return Number(filingDate.slice(0, 4)) - 1
  return null
}

function collectSecAnnualFromColumns(cols, { ticker, cik, title, year }) {
  const forms = cols.form || []
  const items = []
  const cikNum = Number(cik)
  for (let i = 0; i < forms.length; i++) {
    const form = String(forms[i] || '')
    if (!US_ANNUAL_FORMS.has(form)) continue
    const reportDate = cols.reportDate && cols.reportDate[i]
    const filingDate = cols.filingDate && cols.filingDate[i]
    const fy = fiscalYearFromSecDates(reportDate, filingDate)
    if (fy !== year) continue
    const accession = cols.accessionNumber && cols.accessionNumber[i]
    const primary = cols.primaryDocument && cols.primaryDocument[i]
    if (!accession || !primary) continue
    const nodash = String(accession).replace(/-/g, '')
    items.push({
      title: `${form} ${reportDate || filingDate || year}`,
      secCode: ticker,
      secName: title,
      url: `${SEC_ARCHIVES}/${cikNum}/${nodash}/${primary}`,
      kind: /\.pdf$/i.test(primary) ? 'pdf' : 'html',
      source: 'sec-edgar',
      form,
      reportDate: reportDate || null,
      filingDate: filingDate || null,
      accession,
    })
  }
  return items
}

/**
 * SEC EDGAR: find annual report HTML (10-K / 20-F / 40-F) for a fiscal year.
 * Walks filings.recent and overflow files[] when needed (high-volume issuers).
 */
export async function querySecAnnual(symbol, fiscalYear) {
  const { ticker, cik, title } = await resolveSecCompany(symbol)
  const res = await fetch(`${SEC_SUBMISSIONS}${cik}.json`, {
    headers: { 'User-Agent': SEC_UA, Accept: 'application/json' },
  })
  if (!res.ok) throw new Error(`SEC submissions HTTP ${res.status}`)
  const sub = await res.json()
  const y = Number(fiscalYear)
  const ctx = { ticker, cik, title, year: y }
  let items = collectSecAnnualFromColumns((sub.filings && sub.filings.recent) || {}, ctx)

  // Older 10-Ks may sit only in overflow submission shards.
  if (!items.length && sub.filings && Array.isArray(sub.filings.files)) {
    for (const file of sub.filings.files) {
      const name = file && file.name
      if (!name) continue
      await sleep(150)
      const partRes = await fetch(`https://data.sec.gov/submissions/${name}`, {
        headers: { 'User-Agent': SEC_UA, Accept: 'application/json' },
      })
      if (!partRes.ok) continue
      const part = await partRes.json()
      items = collectSecAnnualFromColumns(part, ctx)
      if (items.length) break
    }
  }

  items.sort((a, b) => {
    const rank = f => (f === '10-K' ? 0 : f === '20-F' ? 1 : 2)
    return rank(a.form) - rank(b.form)
  })
  return items
}

/** Dispatch annual-report search by market. */
export async function queryAnnualReport(symbol, fiscalYear) {
  if (isAShare(symbol)) {
    const rows = await queryCninfoAnnual(symbol, fiscalYear)
    return rows.map(r => ({
      title: r.title,
      secCode: r.secCode,
      secName: r.secName,
      url: r.url,
      kind: 'pdf',
      source: 'cninfo',
    }))
  }
  if (isHkShare(symbol)) return queryHkexAnnual(symbol, fiscalYear)
  if (isUsShare(symbol)) return querySecAnnual(symbol, fiscalYear)
  return []
}

function looksLikePdf(buf) {
  return buf.length >= 5 && buf.subarray(0, 5).toString('utf8') === '%PDF-'
}

/**
 * Extract text from a PDF buffer via pdf.js. Returns { text, pages, chars }.
 */
export async function pdfBufferToText(buf) {
  const { getDocument, VerbosityLevel } = await import('pdfjs-dist/legacy/build/pdf.mjs').catch(error => {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' || !error.message.includes("'pdfjs-dist'")) throw error
    throw new Error('缺少 PDF 转换依赖 pdfjs-dist。请在插件安装目录运行 npm ci。', { cause: error })
  })
  const data = new Uint8Array(buf)
  const loadingTask = getDocument({
    data,
    useSystemFonts: true,
    isEvalSupported: false,
    useWorkerFetch: false,
    disableFontFace: true,
    verbosity: VerbosityLevel.ERRORS,
  })
  const pdf = await loadingTask.promise
  const parts = []
  let emptyPages = 0
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i)
    const content = await page.getTextContent()
    const line = content.items.map(it => (it && it.str) || '').join(' ').replace(/[ \t]+/g, ' ').trim()
    parts.push(`\n\n----- page ${i} -----\n\n${line}`)
    if (line.length < TEXT_MIN_CHARS_PER_PAGE) emptyPages++
  }
  const text = parts.join('').trim() + '\n'
  const pages = pdf.numPages
  if (typeof pdf.destroy === 'function') await pdf.destroy()
  return {
    text,
    pages,
    chars: text.length,
    emptyPages,
    textRatio: pages ? (pages - emptyPages) / pages : 0,
  }
}

export function assessExtractedText({ chars, pages, textRatio }) {
  const problems = []
  if (chars < TEXT_MIN_CHARS) problems.push(`抽取文本过短（${chars} 字，阈值 ${TEXT_MIN_CHARS}）`)
  if (pages > 0 && textRatio < 0.5) problems.push(`疑似扫描件：仅 ${Math.round(textRatio * 100)}% 页有足够文字`)
  return { ok: problems.length === 0, problems }
}

async function convertOnePdf(pdfPath, txtPath) {
  const buf = await fs.readFile(pdfPath)
  if (!looksLikePdf(buf)) {
    return { ok: false, problems: ['不是有效 PDF（文件头不是 %PDF-）'], chars: 0, pages: 0 }
  }
  const extracted = await pdfBufferToText(buf)
  const assess = assessExtractedText(extracted)
  if (!assess.ok) {
    return { ok: false, problems: assess.problems, ...extracted }
  }
  await fs.mkdir(path.dirname(txtPath), { recursive: true })
  const tmp = txtPath + '.tmp'
  await fs.writeFile(tmp, extracted.text, 'utf8')
  await fs.rename(tmp, txtPath)
  return { ok: true, problems: [], path: txtPath, ...extracted }
}

async function convertOneHtml(htmlPath, txtPath) {
  const raw = await fs.readFile(htmlPath, 'utf8')
  const text = raw
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim() + '\n'
  const assess = assessExtractedText({ chars: text.length, pages: 1, textRatio: 1 })
  if (!assess.ok) return { ok: false, problems: assess.problems, chars: text.length, pages: 1 }
  await fs.mkdir(path.dirname(txtPath), { recursive: true })
  const tmp = txtPath + '.tmp'
  await fs.writeFile(tmp, text, 'utf8')
  await fs.rename(tmp, txtPath)
  return { ok: true, problems: [], path: txtPath, text, chars: text.length, pages: 1 }
}

function sourceLabel(symbol) {
  if (isAShare(symbol)) return '巨潮'
  if (isHkShare(symbol)) return '披露易'
  if (isUsShare(symbol)) return 'SEC EDGAR'
  return '自动源'
}

function downloadOptsFor(hit) {
  if (hit.source === 'sec-edgar') {
    return {
      userAgent: SEC_UA,
      referer: 'https://www.sec.gov/',
      minBytes: 2000,
    }
  }
  if (hit.source === 'hkexnews') {
    return {
      userAgent: UA,
      referer: 'https://www1.hkexnews.hk/',
      minBytes: 8000,
    }
  }
  return {
    userAgent: UA,
    referer: 'https://www.cninfo.com.cn/',
    minBytes: 8000,
  }
}

/**
 * Download missing full annual reports into pdf/ (PDF or HTML).
 * If the newest year is unavailable, slide the five-year window back.
 */
export async function fetchFilings(dir, symbol, {
  name = null,
  asOf = new Date(),
  maxSlide = 2,
} = {}) {
  if (!supportsAutoFetch(symbol)) {
    const check = await checkFilings(dir, symbol, { name, asOf })
    return {
      ok: false,
      fetched: [],
      slid: 0,
      check,
      message: `自动下载支持 A 股（巨潮）/ H 股（披露易）/ 美股（SEC 10-K）。${check.message}`,
    }
  }

  await ensureDirs(dir, symbol)
  let latest = provisionalLatestYear(asOf, symbol)
  let slid = 0
  let companyName = name || (await readManifest(dir, symbol))?.name || null
  const fetched = []
  const errors = []
  const src = sourceLabel(symbol)

  while (slid <= maxSlide) {
    const years = yearsEndingAt(latest)
    const newest = years[years.length - 1]
    let newestHits = []
    try {
      newestHits = await queryAnnualReport(symbol, newest)
    } catch (error) {
      errors.push(`${newest}: ${error.message}`)
      newestHits = []
    }
    if (!newestHits.length) {
      const localNewest = await findYearFile(filingsPdfDir(dir, symbol), newest, 'pdf')
        || await findYearFile(filingsPdfDir(dir, symbol), newest, 'html')
      if (!localNewest && slid < maxSlide) {
        latest -= 1
        slid += 1
        continue
      }
    }

    for (const year of years) {
      const existing = await findYearFile(filingsPdfDir(dir, symbol), year, 'pdf')
        || await findYearFile(filingsPdfDir(dir, symbol), year, 'html')
      if (existing) {
        const st = await fs.stat(existing)
        if (st.size >= 8_000) continue
      }
      let hits = []
      try {
        hits = year === newest && newestHits.length
          ? newestHits
          : await queryAnnualReport(symbol, year)
        if (!hits.length) {
          await sleep(350)
          hits = await queryAnnualReport(symbol, year)
        }
      } catch (error) {
        errors.push(`${year}: ${error.message}`)
        continue
      }
      if (!hits.length) {
        errors.push(`${year}: ${src}未找到完整年度报告`)
        continue
      }
      const hit = hits[0]
      if (!companyName && hit.secName) companyName = hit.secName
      const base = filingBaseName(year, companyName || codeOf(symbol))
      const ext = hit.kind === 'html' ? 'html' : 'pdf'
      const dest = path.join(filingsPdfDir(dir, symbol), `${base}.${ext}`)
      try {
        const buf = await downloadBinary(hit.url, downloadOptsFor(hit))
        if (ext === 'pdf' && !looksLikePdf(buf)) {
          errors.push(`${year}: 下载内容不是 PDF（${hit.url}）`)
          continue
        }
        if (ext === 'html') {
          const head = buf.subarray(0, 200).toString('utf8').toLowerCase()
          if (!head.includes('<html') && !head.includes('<!doctype') && !head.includes('<ix:')) {
            // Still accept large text/html bodies from EDGAR
            if (buf.length < 5000) {
              errors.push(`${year}: 下载内容不像 HTML（${hit.url}）`)
              continue
            }
          }
        }
        const tmp = dest + '.tmp'
        await fs.writeFile(tmp, buf)
        await fs.rename(tmp, dest)
        fetched.push({
          year,
          path: dest,
          bytes: buf.length,
          sha256: sha256(buf),
          title: hit.title,
          url: hit.url,
          source: hit.source,
          kind: hit.kind,
        })
        await sleep(hit.source === 'sec-edgar' ? 200 : 200)
      } catch (error) {
        errors.push(`${year}: ${error.message}`)
      }
    }
    break
  }

  const check = await checkFilings(dir, symbol, { name: companyName || name, asOf, latestYear: latest })
  const manifest = {
    schema: 1,
    symbol,
    name: companyName || name || null,
    market: marketOf(symbol),
    latestYear: latest,
    slid,
    years: check.years,
    updatedAt: new Date().toISOString(),
    files: Object.fromEntries(
      check.rows.map(r => [String(r.year), {
        sourcePath: r.sourcePath,
        txtPath: r.txtPath,
        status: r.status,
      }]),
    ),
    lastFetch: {
      at: new Date().toISOString(),
      source: src,
      fetched: fetched.map(f => f.year),
      errors,
    },
  }
  await writeManifest(dir, symbol, manifest)

  return {
    ok: check.missingSource.length === 0,
    slid,
    latestYear: latest,
    years: check.years,
    name: companyName || name || null,
    source: src,
    fetched,
    errors,
    check,
    message: check.missingSource.length === 0
      ? `已从${src}下载/确认原文 ${check.years[0]}–${check.years[check.years.length - 1]}${slid ? `（窗口前移 ${slid} 年）` : ''}；待转 TXT：${check.needConvert.join('、') || '无'}`
      : manualDropMessage(dir, symbol, {
        years: check.years,
        companyName: companyName || name || '公司',
        missing: check.missingSource,
        reasons: errors,
      }),
  }
}

/**
 * Convert local PDF/HTML sources that lack fresh TXT.
 */
export async function convertFilings(dir, symbol, { name = null, years = null } = {}) {
  const checkBefore = await checkFilings(dir, symbol, { name, years })
  const targets = checkBefore.rows.filter(r => r.status === 'need_convert' || (r.sourcePath && !r.textOk))
  const converted = []
  const errors = []
  const companyName = name || checkBefore.name || codeOf(symbol)

  for (const row of targets) {
    if (!row.sourcePath) continue
    const base = filingBaseName(row.year, companyName)
    const txtPath = path.join(filingsTxtDir(dir, symbol), `${base}.txt`)
    try {
      const result = row.sourceKind === 'html'
        ? await convertOneHtml(row.sourcePath, txtPath)
        : await convertOnePdf(row.sourcePath, txtPath)
      if (!result.ok) {
        errors.push(`${row.year}: ${result.problems.join('；')}`)
        // Remove bad txt if any
        continue
      }
      converted.push({
        year: row.year,
        path: txtPath,
        chars: result.chars,
        pages: result.pages,
      })
    } catch (error) {
      errors.push(`${row.year}: ${error.message}`)
    }
  }

  // Also convert any ready-source years still missing txt (status need_convert already covered)
  const check = await checkFilings(dir, symbol, { name: companyName, years: checkBefore.years })
  const prev = await readManifest(dir, symbol)
  await writeManifest(dir, symbol, {
    ...(prev || {}),
    schema: 1,
    symbol,
    name: companyName,
    years: check.years,
    latestYear: check.latestYear,
    updatedAt: new Date().toISOString(),
    files: Object.fromEntries(
      check.rows.map(r => [String(r.year), {
        sourcePath: r.sourcePath,
        txtPath: r.txtPath,
        status: r.status,
        chars: r.chars,
      }]),
    ),
    lastConvert: {
      at: new Date().toISOString(),
      converted: converted.map(c => c.year),
      errors,
    },
  })

  return {
    ok: check.ok,
    converted,
    errors,
    check,
    message: check.ok
      ? `TXT 已就绪（${check.years[0]}–${check.years[check.years.length - 1]}）`
      : (errors.length
        ? `转换未完成：${errors.join('；')}。${check.message}`
        : check.message),
  }
}

/**
 * check → fetch (A/H/US) → convert. Hard-fails with manual drop instructions if still incomplete.
 */
export async function prepareFilings(dir, symbol, { name = null, asOf = new Date() } = {}) {
  let check = await checkFilings(dir, symbol, { name, asOf })
  if (check.ok) {
    return {
      ok: true,
      ready: true,
      check,
      fetch: null,
      convert: null,
      message: check.message,
    }
  }

  let fetchResult = null
  if (supportsAutoFetch(symbol) && check.missingSource.length) {
    fetchResult = await fetchFilings(dir, symbol, { name: name || check.name, asOf })
    check = fetchResult.check
  }

  let convertResult = null
  if (check.needConvert.length || check.rows.some(r => r.sourcePath && !r.textOk)) {
    convertResult = await convertFilings(dir, symbol, {
      name: name || check.name || fetchResult?.name,
      years: check.years,
    })
    check = convertResult.check
  }

  if (!check.ok) {
    const msg = manualDropMessage(dir, symbol, {
      years: check.years,
      companyName: name || check.name || '公司',
      missing: [
        ...check.missingSource,
        ...check.needConvert.map(y => `${y}(待转TXT)`),
      ],
      reasons: [
        ...(fetchResult?.errors || []),
        ...(convertResult?.errors || []),
      ],
    })
    return {
      ok: false,
      ready: false,
      check,
      fetch: fetchResult,
      convert: convertResult,
      message: msg,
      blockAnalysis: true,
    }
  }

  return {
    ok: true,
    ready: true,
    check,
    fetch: fetchResult,
    convert: convertResult,
    message: `年报底稿已准备好（${check.years[0]}–${check.years[check.years.length - 1]}）。下一步：阅读 TXT，用 stock_data 写入科目，再 check。`,
  }
}

/**
 * Read one year's TXT (bounded) for the agent — avoid dumping five full reports at once.
 */
export async function readFilingText(dir, symbol, {
  year,
  offset = 0,
  maxChars = 24000,
  query = null,
} = {}) {
  const y = Number(year)
  if (!Number.isFinite(y)) throw new Error('read 需要 year（如 2024）')
  const txtPath = await findYearFile(filingsTxtDir(dir, symbol), y, 'txt')
  if (!txtPath) {
    throw new Error(`${symbol} ${y} 年还没有 TXT。先 stock_filings action=prepare。目录：${filingsTxtDir(dir, symbol)}`)
  }
  const full = await fs.readFile(txtPath, 'utf8')
  if (query) {
    const q = String(query).trim()
    const idx = full.indexOf(q)
    if (idx < 0) {
      return {
        ok: true,
        found: false,
        year: y,
        path: txtPath,
        chars: full.length,
        message: `未在 ${y} 年报 TXT 中找到「${q}」`,
        text: '',
      }
    }
    const start = Math.max(0, idx - Math.floor(maxChars / 4))
    const text = full.slice(start, start + maxChars)
    return {
      ok: true,
      found: true,
      year: y,
      path: txtPath,
      chars: full.length,
      matchAt: idx,
      offset: start,
      text,
      truncated: start + maxChars < full.length,
      message: `命中「${q}」@${idx}，返回 ${text.length} 字片段`,
    }
  }
  const start = Math.max(0, Number(offset) || 0)
  const text = full.slice(start, start + maxChars)
  return {
    ok: true,
    found: true,
    year: y,
    path: txtPath,
    chars: full.length,
    offset: start,
    text,
    truncated: start + maxChars < full.length,
    message: `已读 ${y} 年报 TXT ${start}–${start + text.length}/${full.length}`,
  }
}
