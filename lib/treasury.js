/**
 * US Treasury marketable issues / redemptions + debt-stress gauges.
 * Runtime payload: ~/.stock-os/macro/treasury-issuance.json
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const UA = 'dsh-stock-os/0.5 (research; +https://github.com/Flyingxin/dsh-stock-os; contact@localhost)'
const SEC_UA = 'dsh-stock-os/0.5 wanghao@localhost'
const FISCAL = 'https://api.fiscaldata.treasury.gov/services/api/fiscal_service'
const DTS =
  `${FISCAL}/v1/accounting/dts/public_debt_transactions`
const MSPD = `${FISCAL}/v1/debt/mspd/mspd_table_1`
const MSPD_MARKET = `${FISCAL}/v1/debt/mspd/mspd_table_3_market`
const INTEREST = `${FISCAL}/v2/accounting/od/interest_expense`
const AVG_RATE = `${FISCAL}/v2/accounting/od/avg_interest_rates`
const MTS = `${FISCAL}/v1/accounting/mts/mts_table_1`
const SOMA_SUMMARY = 'https://markets.newyorkfed.org/api/soma/summary.json'
const FRED_TREAST_CSV = 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=TREAST'
const PAGE_SIZE = 10000
const START_DATE = '2019-01-01'

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

/** Hyperscaler CapEx via SEC companyconcept (cash PP&E / productive assets). */
const AI_FIRMS = [
  { id: 'MSFT', cik: '0000789019', tag: 'PaymentsToAcquirePropertyPlantAndEquipment' },
  { id: 'GOOGL', cik: '0001652044', tag: 'PaymentsToAcquirePropertyPlantAndEquipment' },
  { id: 'AMZN', cik: '0001018724', tag: 'PaymentsToAcquireProductiveAssets' },
  { id: 'META', cik: '0001326801', tag: 'PaymentsToAcquirePropertyPlantAndEquipment' },
  { id: 'ORCL', cik: '0001341439', tag: 'PaymentsToAcquirePropertyPlantAndEquipment' },
]

/**
 * Public USD bond issuance by hyperscalers — curated from open trackers (CEPR / deal reports).
 * Not available as a clean official series; used only as a secondary AI-debt signal.
 */
const AI_BOND_CURATED = [
  { year: 2020, bn: 35, note: '疫情期科技债发行抬升' },
  { year: 2021, bn: 25, note: '大致量级' },
  { year: 2022, bn: 30, note: '大致量级' },
  { year: 2023, bn: 20, note: 'CEPR：约 $20B/年' },
  { year: 2024, bn: 20, note: 'CEPR：约 $20B/年' },
  { year: 2025, bn: 108, note: 'CEPR：五巨头约 $108B' },
]

export function macroDir(dataDir) {
  const root = dataDir || path.join(os.homedir(), '.stock-os')
  return path.join(path.resolve(root), 'macro')
}

export function treasuryPayloadPath(dataDir) {
  return path.join(macroDir(dataDir), 'treasury-issuance.json')
}

function ensureDir(dir) {
  mkdirSync(dir, { recursive: true })
}

function loadJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'))
}

async function getJson(url, { userAgent = UA } = {}) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': userAgent,
      Accept: 'application/json',
    },
  })
  if (!res.ok) throw new Error(`${res.status} ${url}`)
  return res.json()
}

/** Fallback CapEx ($bn by fiscal year) if SEC blocks live fetch. */
const AI_CAPEX_FALLBACK = {
  MSFT: { 2019: 13.9, 2020: 15.4, 2021: 20.6, 2022: 23.9, 2023: 28.1, 2024: 44.5, 2025: 64.6, 2026: 115.9 },
  GOOGL: { 2019: 23.5, 2020: 22.3, 2021: 24.6, 2022: 31.5, 2023: 32.3, 2024: 52.5, 2025: 91.4 },
  AMZN: { 2019: 16.9, 2020: 40.1, 2021: 61.1, 2022: 63.6, 2023: 52.7, 2024: 83.0, 2025: 131.8 },
  META: { 2019: 15.1, 2020: 15.2, 2021: 18.7, 2022: 31.2, 2023: 27.0, 2024: 37.3, 2025: 69.7 },
  ORCL: { 2019: 1.7, 2020: 1.6, 2021: 2.1, 2022: 4.5, 2023: 8.7, 2024: 6.9, 2025: 21.2, 2026: 55.7 },
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

async function getFiscalAll(base, filter, fields, { pageSize = 10000, sort = 'record_date' } = {}) {
  const rows = []
  let page = 1
  let totalPages = 1
  while (page <= totalPages) {
    const params = new URLSearchParams({
      fields,
      filter,
      sort,
      'page[number]': String(page),
      'page[size]': String(pageSize),
    })
    const json = await getJson(`${base}?${params}`)
    rows.push(...(json.data || []))
    totalPages = Number(json.meta?.['total-pages'] || 1)
    page += 1
  }
  return rows
}

function ymd(d) {
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** Last complete calendar month end (UTC), or override via asOf YYYY-MM-DD. */
export function resolveAsOf(asOf) {
  if (asOf && /^\d{4}-\d{2}-\d{2}$/.test(asOf)) return asOf
  const now = new Date()
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1))
  const lastDayOfMonth = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0))
  if (end.getUTCDate() < lastDayOfMonth.getUTCDate()) {
    const prev = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 0))
    return ymd(prev)
  }
  return ymd(end)
}

function aggregateIssuance(rows) {
  const last = new Map()
  for (const row of rows) {
    const key = [
      row.record_calendar_year,
      row.record_calendar_month,
      row.transaction_type,
      row.security_type,
      row.security_type_desc || '',
    ].join('|')
    const prev = last.get(key)
    if (!prev || row.record_date > prev.record_date) {
      last.set(key, {
        record_date: row.record_date,
        year: Number(row.record_calendar_year),
        month: Number(row.record_calendar_month),
        transaction_type: row.transaction_type,
        security_type: row.security_type,
        amount: Number(row.transaction_mtd_amt || 0),
      })
    }
  }

  const monthlyMap = new Map()
  const yearlySec = new Map()

  for (const row of last.values()) {
    const tn = row.amount / 1e6
    const mk = `${row.year}-${String(row.month).padStart(2, '0')}`
    if (!monthlyMap.has(mk)) monthlyMap.set(mk, { Issues: 0, Redemptions: 0 })
    monthlyMap.get(mk)[row.transaction_type] =
      (monthlyMap.get(mk)[row.transaction_type] || 0) + tn

    if (!yearlySec.has(row.year)) {
      yearlySec.set(row.year, { Issues: new Map(), Redemptions: new Map() })
    }
    const bucket = yearlySec.get(row.year)[row.transaction_type]
    bucket.set(row.security_type, (bucket.get(row.security_type) || 0) + tn)
  }

  const years = [...yearlySec.keys()].sort((a, b) => a - b).map((year) => {
    const issMap = yearlySec.get(year).Issues
    const redMap = yearlySec.get(year).Redemptions
    const issuesBills = issMap.get('Bills') || 0
    const issuesNotes = issMap.get('Notes') || 0
    const issuesBonds = issMap.get('Bonds') || 0
    const issues = [...issMap.values()].reduce((a, b) => a + b, 0)
    const redBills = redMap.get('Bills') || 0
    const redNotes = redMap.get('Notes') || 0
    const redBonds = redMap.get('Bonds') || 0
    const redemptions = [...redMap.values()].reduce((a, b) => a + b, 0)
    return {
      year,
      issues: +issues.toFixed(2),
      redemptions: +redemptions.toFixed(2),
      net: +(issues - redemptions).toFixed(2),
      issues_bills: +issuesBills.toFixed(2),
      issues_notes: +issuesNotes.toFixed(2),
      issues_bonds: +issuesBonds.toFixed(2),
      issues_other: +(issues - issuesBills - issuesNotes - issuesBonds).toFixed(2),
      red_bills: +redBills.toFixed(2),
      red_notes: +redNotes.toFixed(2),
      red_bonds: +redBonds.toFixed(2),
      red_other: +(redemptions - redBills - redNotes - redBonds).toFixed(2),
    }
  })

  const months = [...monthlyMap.keys()].sort().map((month) => {
    const m = monthlyMap.get(month)
    return {
      month,
      issues: +m.Issues.toFixed(2),
      redemptions: +m.Redemptions.toFixed(2),
      net: +(m.Issues - m.Redemptions).toFixed(2),
    }
  })

  return { years, months }
}

function markPartialYear(years, asOf) {
  const [y, m] = asOf.split('-').map(Number)
  return years.map((row) => {
    if (row.year < y) return { ...row, partial: false }
    if (row.year > y) return { ...row, partial: true }
    return { ...row, partial: m < 12 }
  })
}

async function fetchIssuance(until, log) {
  log(`fetch DTS issuance through ${until} ... `)
  const rows = await getFiscalAll(
    DTS,
    `security_market:eq:Marketable,record_date:gte:${START_DATE},record_date:lte:${until}`,
    'record_date,transaction_type,security_market,security_type,security_type_desc,transaction_mtd_amt,record_calendar_year,record_calendar_month',
    { pageSize: PAGE_SIZE },
  )
  log(`rows=${rows.length}\n`)
  return aggregateIssuance(rows)
}

function monthKey(dateStr) {
  return String(dateStr || '').slice(0, 7)
}

function n(v) {
  const x = Number(v)
  return Number.isFinite(x) ? x : 0
}

/** Month-end SOMA Treasury holdings + MoM Δ as Fed net buy proxy ($T). */
function aggregateFedMonthly(weeklyRows, until) {
  const byMonth = new Map()
  for (const row of weeklyRows) {
    if (!row.date || row.date > until) continue
    if (row.date < START_DATE) continue
    const mk = monthKey(row.date)
    const prev = byMonth.get(mk)
    if (!prev || row.date > prev.date) byMonth.set(mk, row)
  }
  const months = [...byMonth.keys()].sort().map((month) => {
    const row = byMonth.get(month)
    return {
      month,
      date: row.date,
      holdTn: +row.holdTn.toFixed(3),
      billsTn: row.billsTn != null ? +row.billsTn.toFixed(3) : null,
      notesBondsTn: row.notesBondsTn != null ? +row.notesBondsTn.toFixed(3) : null,
      tipsTn: row.tipsTn != null ? +row.tipsTn.toFixed(3) : null,
      frnTn: row.frnTn != null ? +row.frnTn.toFixed(3) : null,
    }
  })
  for (let i = 0; i < months.length; i++) {
    const cur = months[i]
    const prev = months[i - 1]
    cur.netBuyTn = prev ? +(cur.holdTn - prev.holdTn).toFixed(3) : null
  }
  return months
}

async function fetchFedFromSoma(until, log) {
  log('fetch NY Fed SOMA holdings ... ')
  const json = await getJson(SOMA_SUMMARY)
  const summary = json?.soma?.summary || json?.summary || []
  const weekly = summary.map((row) => {
    const bills = n(row.bills)
    const notes = n(row.notesbonds)
    const tips = n(row.tips)
    const frn = n(row.frn)
    // Face/par of SOMA Treasuries; exclude MBS/agencies and TIPS inflation compensation.
    const holdUsd = bills + notes + tips + frn
    return {
      date: row.asOfDate,
      holdTn: holdUsd / 1e12,
      billsTn: bills / 1e12,
      notesBondsTn: notes / 1e12,
      tipsTn: tips / 1e12,
      frnTn: frn / 1e12,
    }
  }).filter((r) => r.date && r.holdTn > 0)
  log(`weeks=${weekly.length}\n`)
  return {
    source: 'ny_fed_soma',
    sourceUrl: SOMA_SUMMARY,
    months: aggregateFedMonthly(weekly, until),
  }
}

async function fetchFedFromFred(until, log) {
  log('fetch FRED TREAST (Fed Treasury holdings) ... ')
  const res = await fetch(FRED_TREAST_CSV, {
    headers: { 'User-Agent': UA, Accept: 'text/csv' },
  })
  if (!res.ok) throw new Error(`${res.status} ${FRED_TREAST_CSV}`)
  const text = await res.text()
  const weekly = []
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith('observation_date')) continue
    const [date, val] = line.split(',')
    if (!date || val == null || val === '.' || val === '') continue
    // TREAST is millions of USD.
    weekly.push({ date: date.trim(), holdTn: Number(val) / 1e6 })
  }
  log(`weeks=${weekly.length}\n`)
  return {
    source: 'fred_treast',
    sourceUrl: 'https://fred.stlouisfed.org/series/TREAST',
    months: aggregateFedMonthly(weekly, until),
  }
}

export async function fetchFedMonthly(until, log = () => {}) {
  try {
    return await fetchFedFromSoma(until, log)
  } catch (e) {
    log(`SOMA FAIL ${e.message}; fallback FRED\n`)
    return await fetchFedFromFred(until, log)
  }
}

function mergeFedIntoMonths(issuanceMonths, fedMonths) {
  const fedMap = new Map((fedMonths || []).map((f) => [f.month, f]))
  return (issuanceMonths || []).map((m) => {
    const f = fedMap.get(m.month)
    return {
      ...m,
      fedHoldTn: f?.holdTn ?? null,
      fedNetBuyTn: f?.netBuyTn ?? null,
    }
  })
}

function classifyMaturityClass(desc) {
  const s = String(desc || '')
  if (/Bill/i.test(s)) return 'bills'
  if (/Floating/i.test(s)) return 'frn'
  if (/Inflation|TIPS/i.test(s)) return 'tips'
  if (/Note/i.test(s)) return 'notes'
  if (/Bond/i.test(s)) return 'bonds'
  return 'other'
}

function addMonthsYmd(ymdStr, add) {
  const [y, m] = ymdStr.slice(0, 7).split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + add, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

/**
 * Next-12-month scheduled maturities from MSPD Table 3 (currently outstanding).
 * Near months are more reliable; later months understate Bills still to be issued.
 * Also returns CUSIP-level items (with coupon / issue date) for refinance interest math.
 */
export async function fetchMaturityForecast(asOf, log = () => {}) {
  log(`fetch MSPD maturity schedule asOf ${asOf} ... `)
  let rows = []
  let usedAsOf = asOf
  // MSPD may lag a few days after month-end; walk back up to 3 month-ends.
  for (let back = 0; back < 4; back++) {
    const [y, m] = asOf.slice(0, 7).split('-').map(Number)
    const end = new Date(Date.UTC(y, m - back, 0))
    const date = ymd(end)
    rows = await getFiscalAll(
      MSPD_MARKET,
      `record_date:eq:${date}`,
      'record_date,security_type_desc,security_class1_desc,security_class2_desc,maturity_date,outstanding_amt,interest_rate_pct,issue_date',
      { pageSize: PAGE_SIZE, sort: 'maturity_date' },
    )
    if (rows.length) {
      usedAsOf = date
      break
    }
  }
  log(`rows=${rows.length} snapshot=${usedAsOf}\n`)

  // One outstanding amount per CUSIP+maturity (reopenings often have null outstanding).
  const byCusip = new Map()
  for (const row of rows) {
    if (row.security_type_desc && row.security_type_desc !== 'Marketable') continue
    const cls = row.security_class1_desc || ''
    if (/Total/i.test(cls)) continue
    const mat = row.maturity_date
    const cusip = row.security_class2_desc
    if (!mat || !cusip || cusip === 'null') continue
    const amt = Number(row.outstanding_amt)
    if (!Number.isFinite(amt) || amt <= 0) continue
    const coupon = Number(row.interest_rate_pct)
    const key = `${cusip}|${mat}`
    const prev = byCusip.get(key)
    if (!prev || amt > prev.amt) {
      byCusip.set(key, {
        maturity_date: mat,
        issue_date: row.issue_date && row.issue_date !== 'null' ? row.issue_date : null,
        amt,
        kind: classifyMaturityClass(cls),
        coupon: Number.isFinite(coupon) ? coupon : null,
      })
    }
  }

  const items = [...byCusip.values()]
  const startMonth = addMonthsYmd(usedAsOf, 1)
  const endMonth = addMonthsYmd(usedAsOf, 12)
  const bucket = new Map()
  for (let i = 1; i <= 12; i++) {
    const mk = addMonthsYmd(usedAsOf, i)
    bucket.set(mk, { month: mk, total: 0, bills: 0, notes: 0, bonds: 0, tips: 0, frn: 0, other: 0 })
  }

  for (const item of items) {
    const mk = monthKey(item.maturity_date)
    if (mk < startMonth || mk > endMonth) continue
    const b = bucket.get(mk)
    if (!b) continue
    const tn = item.amt / 1e6
    b.total += tn
    b[item.kind] = (b[item.kind] || 0) + tn
  }

  const months = [...bucket.values()].map((m) => ({
    month: m.month,
    total: +m.total.toFixed(3),
    bills: +m.bills.toFixed(3),
    notes: +m.notes.toFixed(3),
    bonds: +m.bonds.toFixed(3),
    tips: +m.tips.toFixed(3),
    frn: +m.frn.toFixed(3),
    other: +m.other.toFixed(3),
  }))

  return {
    snapshotDate: usedAsOf,
    horizonMonths: 12,
    unit: 'trillion_usd',
    note:
      '按最新 MSPD「可流通国债明细」的到期日汇总在外余额。这是已知存量的到期日程，不是财政部融资计划；未来新发（尤其 Bills）还会抬高后续月份到期额，近月更准、远月偏低估。',
    source: 'mspd_table_3_market',
    sourceUrl: 'https://fiscaldata.treasury.gov/datasets/monthly-statement-public-debt/',
    months,
    totalTn: +months.reduce((s, m) => s + m.total, 0).toFixed(3),
    items,
  }
}

/**
 * Monthly interest-cost delta from rolling maturing debt:
 *   ΔInterest ($bn / year) ≈ principal($bn) × (r_new − r_old) / 100
 * Forward months: MSPD coupon (or issue-month bill avg) vs current type avg rates.
 * Past months: DTS redemptions × (avg marketable now − avg marketable 12m earlier), approximate.
 */
export function buildRefinanceInterest({
  asOf,
  maturityItems = [],
  avgRateMonths = [],
  issuanceMonths = [],
}) {
  const rateByMonth = new Map((avgRateMonths || []).map((r) => [r.month, r]))
  const asOfMonth = monthKey(asOf)
  const asOfRates =
    rateByMonth.get(asOfMonth) ||
    [...rateByMonth.values()].at(-1) ||
    null

  const buckets = new Map()
  function ensure(month, scope) {
    if (!buckets.has(month)) {
      buckets.set(month, {
        month,
        scope,
        principalBn: 0,
        interestDeltaBn: 0,
        oldRateW: 0,
        newRateW: 0,
        weight: 0,
      })
    }
    return buckets.get(month)
  }

  const forwardStart = addMonthsYmd(asOf, 1)
  const forwardEnd = addMonthsYmd(asOf, 12)

  for (const item of maturityItems) {
    const mk = monthKey(item.maturity_date)
    if (mk < forwardStart || mk > forwardEnd) continue
    let rOld = item.coupon
    if (rOld == null) {
      const issueM = item.issue_date ? monthKey(item.issue_date) : null
      rOld = rateForKind(rateByMonth.get(issueM), item.kind)
    }
    const rNew = rateForKind(asOfRates, item.kind)
    if (rOld == null || rNew == null) continue
    const principalBn = item.amt / 1e3
    const delta = principalBn * (rNew - rOld) / 100
    const b = ensure(mk, 'forward')
    b.principalBn += principalBn
    b.interestDeltaBn += delta
    b.oldRateW += rOld * principalBn
    b.newRateW += rNew * principalBn
    b.weight += principalBn
  }

  const pastMonths = (issuanceMonths || []).filter((m) => m.month <= asOfMonth).slice(-36)
  for (const m of pastMonths) {
    const ratesNow = rateByMonth.get(m.month)
    const ratesOld = rateByMonth.get(addMonthsYmd(`${m.month}-01`, -12))
    if (!ratesNow?.marketable || ratesOld?.marketable == null) continue
    if (m.redemptions == null) continue
    const principalBn = Number(m.redemptions) * 1e3
    if (!(principalBn > 0)) continue
    const rNew = ratesNow.marketable
    const rOld = ratesOld.marketable
    const delta = principalBn * (rNew - rOld) / 100
    const b = ensure(m.month, 'past')
    b.principalBn += principalBn
    b.interestDeltaBn += delta
    b.oldRateW += rOld * principalBn
    b.newRateW += rNew * principalBn
    b.weight += principalBn
  }

  const months = [...buckets.keys()].sort().map((month) => {
    const b = buckets.get(month)
    return {
      month,
      scope: b.scope,
      principalBn: +b.principalBn.toFixed(1),
      interestDeltaBn: +b.interestDeltaBn.toFixed(2),
      oldRatePct: b.weight ? +(b.oldRateW / b.weight).toFixed(3) : null,
      newRatePct: b.weight ? +(b.newRateW / b.weight).toFixed(3) : null,
      rateGapPct: b.weight
        ? +((b.newRateW - b.oldRateW) / b.weight).toFixed(3)
        : null,
    }
  })

  return {
    unit: 'billion_usd_per_year',
    asOf,
    note:
      '利息净增≈到期本金×(续债权利率−原利率)，单位为年化十亿美元。未来月：MSPD票面（Bills无票面时用发行月短债均利率）对应当前同类均利率；历史月：用当月可流通债均利率相对12个月前的利差×DTS到期额作近似，非逐券票面。',
    refiRates: asOfRates,
    months,
  }
}

async function fetchMspdStock(until, log) {
  log('fetch MSPD outstanding ... ')
  const rows = await getFiscalAll(
    MSPD,
    `record_date:gte:${START_DATE},record_date:lte:${until}`,
    'record_date,security_type_desc,security_class_desc,debt_held_public_mil_amt,total_mil_amt',
    { pageSize: 10000 },
  )
  log(`rows=${rows.length}\n`)

  // Month-end snapshots by class (marketable detail only).
  const byDate = new Map()
  for (const row of rows) {
    if (row.security_type_desc !== 'Marketable') continue
    const cls = row.security_class_desc
    if (!cls || cls === '_' || /Total/i.test(cls)) continue
    if (!byDate.has(row.record_date)) byDate.set(row.record_date, {})
    byDate.get(row.record_date)[cls] = Number(row.debt_held_public_mil_amt || row.total_mil_amt || 0) / 1e6
  }

  // Also total public debt from Total Public Debt Outstanding if present.
  const publicByDate = new Map()
  for (const row of rows) {
    if (row.security_type_desc === 'Total Public Debt Outstanding' ||
        (row.security_type_desc === 'Total' && (!row.security_class_desc || row.security_class_desc === '_'))) {
      publicByDate.set(row.record_date, Number(row.debt_held_public_mil_amt || 0) / 1e6)
    }
  }
  // Fallback: sum marketable + look for Debt Held by the Public style rows
  for (const row of rows) {
    if (/Debt Held by the Public/i.test(row.security_type_desc || '') ||
        /Debt Held by the Public/i.test(row.security_class_desc || '')) {
      publicByDate.set(row.record_date, Number(row.debt_held_public_mil_amt || row.total_mil_amt || 0) / 1e6)
    }
  }

  const months = [...byDate.keys()].sort().map((date) => {
    const m = byDate.get(date)
    const bills = m.Bills || 0
    const notes = m.Notes || 0
    const bonds = m.Bonds || 0
    const tips = m['Treasury Inflation-Protected Securities'] || 0
    const frn = m['Floating Rate Notes'] || 0
    const marketable = Object.values(m).reduce((a, b) => a + b, 0)
    const year = Number(date.slice(0, 4))
    return {
      date,
      year,
      bills: +bills.toFixed(3),
      notes: +notes.toFixed(3),
      bonds: +bonds.toFixed(3),
      tips: +tips.toFixed(3),
      frn: +frn.toFixed(3),
      marketable: +marketable.toFixed(3),
      billsSharePct: marketable ? +((100 * bills) / marketable).toFixed(1) : null,
      debtPublicTn: publicByDate.has(date) ? +publicByDate.get(date).toFixed(3) : +marketable.toFixed(3),
    }
  })

  // Year-end (or last available in year)
  const yearEnd = new Map()
  for (const row of months) {
    const prev = yearEnd.get(row.year)
    if (!prev || row.date > prev.date) yearEnd.set(row.year, row)
  }

  return {
    months,
    years: [...yearEnd.keys()].sort((a, b) => a - b).map((y) => yearEnd.get(y)),
  }
}

async function fetchInterestByYear(until, log) {
  log('fetch interest expense ... ')
  const rows = await getFiscalAll(
    INTEREST,
    `record_date:gte:${START_DATE},record_date:lte:${until}`,
    'record_date,expense_catg_desc,month_expense_amt,record_calendar_year,record_calendar_month',
    { pageSize: 10000 },
  )
  log(`rows=${rows.length}\n`)
  const byYear = new Map()
  for (const row of rows) {
    if (row.expense_catg_desc !== 'INTEREST EXPENSE ON PUBLIC ISSUES') continue
    const y = Number(row.record_calendar_year)
    byYear.set(y, (byYear.get(y) || 0) + Number(row.month_expense_amt || 0))
  }
  return [...byYear.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([year, usd]) => ({ year, interestTn: +(usd / 1e12).toFixed(3) }))
}

async function fetchReceiptsByYear(until, log) {
  log('fetch MTS receipts ... ')
  const rows = await getFiscalAll(
    MTS,
    `record_date:gte:${START_DATE},record_date:lte:${until}`,
    'record_date,classification_desc,current_month_gross_rcpt_amt,record_calendar_year,record_calendar_month',
    { pageSize: 10000 },
  )
  log(`rows=${rows.length}\n`)
  const byYear = new Map()
  for (const row of rows) {
    const y = Number(row.record_calendar_year)
    const m = Number(row.record_calendar_month)
    const label = MONTH_NAMES[m - 1]
    if (row.classification_desc !== label) continue
    const amt = Number(row.current_month_gross_rcpt_amt || 0)
    if (!amt) continue
    byYear.set(y, (byYear.get(y) || 0) + amt)
  }
  return [...byYear.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([year, usd]) => ({ year, receiptsTn: +(usd / 1e12).toFixed(3) }))
}

const AVG_RATE_DESC = {
  'Treasury Bills': 'bills',
  'Treasury Notes': 'notes',
  'Treasury Bonds': 'bonds',
  'Treasury Inflation-Protected Securities (TIPS)': 'tips',
  'Treasury Floating Rate Notes (FRN)': 'frn',
  'Total Marketable': 'marketable',
}

async function fetchAvgRates(until, log) {
  log('fetch average interest rates ... ')
  const rows = await getFiscalAll(
    AVG_RATE,
    `record_date:gte:${START_DATE},record_date:lte:${until}`,
    'record_date,security_type_desc,security_desc,avg_interest_rate_amt',
    { pageSize: 10000, sort: 'record_date' },
  )
  log(`rows=${rows.length}\n`)
  const byDate = new Map()
  for (const row of rows) {
    const key = AVG_RATE_DESC[row.security_desc]
    if (!key) continue
    if (!byDate.has(row.record_date)) byDate.set(row.record_date, {})
    byDate.get(row.record_date)[key] = Number(row.avg_interest_rate_amt || 0)
  }

  const months = [...byDate.keys()].sort().map((date) => {
    const r = byDate.get(date)
    return {
      month: monthKey(date),
      date,
      bills: r.bills != null ? +r.bills.toFixed(3) : null,
      notes: r.notes != null ? +r.notes.toFixed(3) : null,
      bonds: r.bonds != null ? +r.bonds.toFixed(3) : null,
      tips: r.tips != null ? +r.tips.toFixed(3) : null,
      frn: r.frn != null ? +r.frn.toFixed(3) : null,
      marketable: r.marketable != null ? +r.marketable.toFixed(3) : null,
    }
  })

  // Keep last observation per calendar month.
  const monthLast = new Map()
  for (const row of months) monthLast.set(row.month, row)
  const monthRows = [...monthLast.keys()].sort().map((m) => monthLast.get(m))

  const yearEnd = new Map()
  for (const row of monthRows) {
    const y = Number(row.month.slice(0, 4))
    yearEnd.set(y, row)
  }
  const years = [...yearEnd.keys()].sort((a, b) => a - b).map((y) => {
    const r = yearEnd.get(y)
    return {
      year: y,
      avgMarketablePct: r.marketable,
      avgBillsPct: r.bills,
    }
  })
  return { years, months: monthRows }
}

function rateForKind(rateRow, kind) {
  if (!rateRow) return null
  if (kind === 'bills') return rateRow.bills ?? rateRow.marketable
  if (kind === 'notes') return rateRow.notes ?? rateRow.marketable
  if (kind === 'bonds') return rateRow.bonds ?? rateRow.marketable
  if (kind === 'tips') return rateRow.tips ?? rateRow.marketable
  if (kind === 'frn') return rateRow.frn ?? rateRow.marketable
  return rateRow.marketable ?? null
}

async function fetchGdp(log) {
  log('fetch World Bank GDP ... ')
  const url =
    'https://api.worldbank.org/v2/country/US/indicator/NY.GDP.MKTP.CD?format=json&per_page=30'
  const json = await getJson(url)
  const rows = (json[1] || [])
    .filter((r) => r.value != null)
    .map((r) => ({ year: Number(r.date), gdpTn: +(r.value / 1e12).toFixed(2) }))
    .sort((a, b) => a.year - b.year)
  log(`years=${rows.length}\n`)
  return rows
}

function buildAiAnnual(byFirm) {
  const years = new Set()
  for (const series of Object.values(byFirm)) {
    for (const p of series) years.add(p.year)
  }
  return [...years].sort((a, b) => a - b).filter((y) => y >= 2019).map((year) => {
    const byIssuer = {}
    let total = 0
    for (const [id, series] of Object.entries(byFirm)) {
      const hit = series.find((p) => p.year === year)
      byIssuer[id] = hit ? hit.bn : null
      if (hit) total += hit.bn
    }
    return { year, totalBn: +total.toFixed(1), byIssuer }
  })
}

async function fetchAiCapex(log) {
  log('fetch hyperscaler CapEx (SEC) ... ')
  const byFirm = {}
  let liveOk = 0
  for (const firm of AI_FIRMS) {
    const url =
      `https://data.sec.gov/api/xbrl/companyconcept/CIK${firm.cik}/us-gaap/${firm.tag}.json`
    try {
      const json = await getJson(url, { userAgent: SEC_UA })
      const map = new Map()
      for (const row of json.units?.USD || []) {
        if (!['10-K', '10-K/A'].includes(row.form) || row.fp !== 'FY') continue
        const frame = String(row.frame || '')
        if (frame.startsWith('FY')) {
          map.set(Number(frame.slice(2)), row.val)
        } else if (row.end) {
          const fy = Number(row.fy || row.end.slice(0, 4))
          map.set(fy, row.val)
        }
      }
      byFirm[firm.id] = [...map.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([year, val]) => ({ year, bn: +(val / 1e9).toFixed(1) }))
      liveOk += 1
      log(`${firm.id} ok `)
    } catch (e) {
      log(`${firm.id} FAIL ${e.message} `)
      const fb = AI_CAPEX_FALLBACK[firm.id] || {}
      byFirm[firm.id] = Object.entries(fb)
        .map(([year, bn]) => ({ year: Number(year), bn }))
        .sort((a, b) => a.year - b.year)
    }
    await sleep(250)
  }
  log(liveOk ? '\n' : '(used CapEx fallback)\n')

  return {
    note:
      '美债没有「AI」科目。这里用五家算力巨头（MSFT/GOOGL/AMZN/META/ORCL）的 SEC 现金流资本开支作代理：反映 AI/云基础设施融资需求强度。财年不完全对齐自然年。',
    live: liveOk > 0,
    firms: AI_FIRMS.map((f) => f.id),
    annual: buildAiAnnual(byFirm),
    byFirm,
  }
}

/**
 * Reading guides anchored to CBO / OMB history / Maastricht-style rules of thumb.
 * Levels are interpretive aids, not credit ratings.
 */
export const BENCHMARKS = {
  disclaimer:
    '没有单一「危机开关」。美元债以本币发行、美联储可做最后买家，违约型危机概率低；更常见的风险是利息挤占财政、融资条件变差、政策空间变窄。下列刻度用于相对定位。',
  metrics: {
    debtGdp: {
      id: 'debtGdp',
      label: '债务 / GDP',
      unit: '%',
      meaning: '公众持有联邦债务相对经济体量。越高，偿债与加息冲击越大。',
      bands: [
        { max: 60, level: 'ok', label: '温和', read: '低于欧元区 Maastricht 参考线（60%），财政回旋余地较大。' },
        { max: 100, level: 'elevated', label: '抬升', read: '超过欧洲参考线，接近或进入「高杠杆先进经济体」区间。' },
        { max: 106, level: 'high', label: '偏紧', read: '逼近美国历史峰值（1946 年二战后约 106%）。CBO 预计本十年末前后可能越过该峰。' },
        { max: null, level: 'high', label: '历史高位', read: '超过二战峰值区间：利息与展期压力更敏感，政策空间更窄。' },
      ],
      anchors: [
        { value: 60, label: 'Maastricht 参考线' },
        { value: 100, label: 'CBO 约 2025 水平' },
        { value: 106, label: '1946 二战峰值' },
      ],
      sources: ['CBO Long-Term Budget Outlook', 'OMB historical debt tables', 'EU Maastricht criteria'],
    },
    interestReceipts: {
      id: 'interestReceipts',
      label: '利息 / 财政收入',
      unit: '%',
      meaning: '每收 100 美元税，有多少先付给债主。越高，可花在国防/社保/投资的钱越少。',
      bands: [
        { max: 10, level: 'ok', label: '温和', read: '接近低利率年代（如 2021 年前后约个位数个百分点）。' },
        { max: 18, level: 'elevated', label: '抬升', read: '利息开始明显挤占预算；CBO 口径净利息约占收入的比例在 2020 年代快速上行。' },
        { max: 25, level: 'high', label: '偏紧', read: '接近或超过「约 1/5 税收先付息」；CBO 长期展望中利息可进一步升至收入的四分之一量级。' },
        { max: null, level: 'high', label: '财政挤压', read: '付息与刚性支出抢预算，加息或续发短债时压力更大。' },
      ],
      anchors: [
        { value: 9, label: '约 2021（低利率）' },
        { value: 18, label: 'CBO 约 2025 口径' },
        { value: 25, label: '长期展望「约 1/4 收入」量级' },
      ],
      sources: ['CBO Budget and Economic Outlook', 'House Budget Committee summary of CBO'],
    },
    billsShare: {
      id: 'billsShare',
      label: 'Bills 占可流通存量',
      unit: '%',
      meaning: '一年内到期短债占比。越高，越要频繁向市场借钱展期，利率变化传导更快。',
      bands: [
        { max: 15, level: 'ok', label: '温和', read: '更接近疫情前「以中长期券为主」的结构。' },
        { max: 22, level: 'elevated', label: '抬升', read: '短债依赖上升，每周/每月拍卖压力更明显。' },
        { max: null, level: 'high', label: '偏紧', read: '接近或超过疫情期短债扩张特征：滚动风险高，流动性一紧先受伤。' },
      ],
      anchors: [
        { value: 15, label: '偏中长期结构' },
        { value: 20, label: '短债依赖抬升' },
        { value: 25, label: '高滚动压力区' },
      ],
      sources: ['Treasury MSPD outstanding mix', 'TBAC / Treasury financing discussions (rule of thumb)'],
    },
    netGdp: {
      id: 'netGdp',
      label: '净融资 / GDP',
      unit: '%',
      meaning: '当年新发减去到期，近似「又加了多少杠杆」。持续偏高 = 债务比率难降。',
      bands: [
        { max: 3, level: 'ok', label: '温和', read: '接近 Maastricht 赤字参考（3% GDP）与美国长期赤字均值附近。' },
        { max: 6, level: 'elevated', label: '抬升', read: '高于 50 年赤字均值（CBO：约 3.8% GDP），债务比率趋于上行。' },
        { max: null, level: 'high', label: '偏紧', read: '接近近年高赤字年份（CBO 2024–25 赤字约 6% GDP 量级），加杠杆速度快。' },
      ],
      anchors: [
        { value: 3, label: 'Maastricht / 长期均值附近' },
        { value: 3.8, label: 'CBO：50 年赤字均值' },
        { value: 6, label: '近年高赤字量级' },
      ],
      sources: ['CBO Budget Outlook', 'EU Maastricht deficit criterion'],
    },
  },
}

function bandLevel(metricId, pct) {
  if (pct == null) return 'unknown'
  const metric = BENCHMARKS.metrics[metricId]
  for (const band of metric.bands) {
    if (band.max == null || pct < band.max) return band.level
  }
  return 'high'
}

function levelDebtGdp(pct) {
  return bandLevel('debtGdp', pct)
}

function levelInterestReceipts(pct) {
  return bandLevel('interestReceipts', pct)
}

function levelBillsShare(pct) {
  return bandLevel('billsShare', pct)
}

function levelNetGdp(pct) {
  return bandLevel('netGdp', pct)
}

function readingFor(metricId, pct) {
  if (pct == null) return null
  const metric = BENCHMARKS.metrics[metricId]
  const band = metric.bands.find((b) => b.max == null || pct < b.max) || metric.bands.at(-1)
  const nearest = [...metric.anchors].sort((a, b) => Math.abs(a.value - pct) - Math.abs(b.value - pct))[0]
  return {
    level: band.level,
    bandLabel: band.label,
    read: band.read,
    nearestAnchor: nearest,
    vsNearest: +(pct - nearest.value).toFixed(1),
  }
}

function buildStress({ issuanceYears, stock, interest, receipts, gdp, rates, asOf }) {
  const issMap = new Map(issuanceYears.map((r) => [r.year, r]))
  const stockMap = new Map(stock.years.map((r) => [r.year, r]))
  const intMap = new Map(interest.map((r) => [r.year, r]))
  const rcptMap = new Map(receipts.map((r) => [r.year, r]))
  const gdpMap = new Map(gdp.map((r) => [r.year, r]))
  const rateMap = new Map(rates.map((r) => [r.year, r]))

  const years = [...new Set([
    ...issMap.keys(),
    ...stockMap.keys(),
    ...intMap.keys(),
    ...rcptMap.keys(),
  ])].sort((a, b) => a - b).filter((y) => y >= 2019)

  const [asOfY, asOfM] = asOf.split('-').map(Number)
  const series = years.map((year) => {
    const iss = issMap.get(year)
    const st = stockMap.get(year)
    const inte = intMap.get(year)
    const rcpt = rcptMap.get(year)
    // GDP: use same year; if missing (current year), fall back to last known
    let gdpRow = gdpMap.get(year)
    let gdpProxy = false
    if (!gdpRow) {
      const prior = [...gdpMap.keys()].filter((y) => y < year).sort((a, b) => b - a)[0]
      if (prior != null) {
        gdpRow = gdpMap.get(prior)
        gdpProxy = true
      }
    }
    const debtPublicTn = st?.debtPublicTn ?? null
    const gdpTn = gdpRow?.gdpTn ?? null
    const debtGdpPct = debtPublicTn != null && gdpTn ? +((100 * debtPublicTn) / gdpTn).toFixed(1) : null
    const net = iss?.net ?? null
    const netGdpPct = net != null && gdpTn ? +((100 * net) / gdpTn).toFixed(1) : null
    const interestTn = inte?.interestTn ?? null
    const receiptsTn = rcpt?.receiptsTn ?? null
    const interestReceiptsPct =
      interestTn != null && receiptsTn ? +((100 * interestTn) / receiptsTn).toFixed(1) : null
    const billsSharePct = st?.billsSharePct ?? null
    const rate = rateMap.get(year)
    const partial = year > asOfY || (year === asOfY && asOfM < 12)

    return {
      year,
      partial,
      debtPublicTn,
      gdpTn,
      gdpProxy,
      debtGdpPct,
      netTn: net,
      netGdpPct,
      interestTn,
      receiptsTn,
      interestReceiptsPct,
      billsSharePct,
      marketableTn: st?.marketable ?? null,
      billsTn: st?.bills ?? null,
      avgMarketablePct: rate?.avgMarketablePct ?? null,
      avgBillsPct: rate?.avgBillsPct ?? null,
      levels: {
        debtGdp: levelDebtGdp(debtGdpPct),
        interestReceipts: levelInterestReceipts(interestReceiptsPct),
        billsShare: levelBillsShare(billsSharePct),
        netGdp: levelNetGdp(netGdpPct),
      },
      readings: {
        debtGdp: readingFor('debtGdp', debtGdpPct),
        interestReceipts: readingFor('interestReceipts', interestReceiptsPct),
        billsShare: readingFor('billsShare', billsSharePct),
        netGdp: readingFor('netGdp', netGdpPct),
      },
    }
  })

  const latest = [...series].reverse().find((r) => r.debtGdpPct != null || r.interestReceiptsPct != null) || series.at(-1)

  return {
    note:
      '危机视角：债务/GDP、利息/财政收入、Bills 占可流通存量、净融资/GDP。阈值对照 CBO/历史峰值/Maastricht 经验区间，非信用评级。',
    benchmarks: BENCHMARKS,
    latest,
    series,
  }
}

export function readTreasuryPayload(dataDir) {
  const file = treasuryPayloadPath(dataDir)
  if (!existsSync(file)) return null
  const payload = loadJson(file)
  // Keep benchmarks/readings fresh even if cache was built by an older version.
  if (payload?.stress?.latest) {
    const L = payload.stress.latest
    L.levels = {
      debtGdp: levelDebtGdp(L.debtGdpPct),
      interestReceipts: levelInterestReceipts(L.interestReceiptsPct),
      billsShare: levelBillsShare(L.billsSharePct),
      netGdp: levelNetGdp(L.netGdpPct),
    }
    L.readings = {
      debtGdp: readingFor('debtGdp', L.debtGdpPct),
      interestReceipts: readingFor('interestReceipts', L.interestReceiptsPct),
      billsShare: readingFor('billsShare', L.billsSharePct),
      netGdp: readingFor('netGdp', L.netGdpPct),
    }
  }
  if (payload?.stress) payload.stress.benchmarks = BENCHMARKS
  return payload
}

export async function refreshTreasury(dataDir, { log = () => {}, asOf } = {}) {
  const cache = macroDir(dataDir)
  ensureDir(cache)
  const until = resolveAsOf(asOf)

  const issuance = await fetchIssuance(until, log)
  const stock = await fetchMspdStock(until, log)
  const interest = await fetchInterestByYear(until, log)
  const receipts = await fetchReceiptsByYear(until, log)
  const rates = await fetchAvgRates(until, log)
  const gdp = await fetchGdp(log)
  let fed = null
  try {
    fed = await fetchFedMonthly(until, log)
  } catch (e) {
    log(`Fed holdings FAIL ${e.message}\n`)
  }
  let maturityForecast = null
  try {
    maturityForecast = await fetchMaturityForecast(until, log)
  } catch (e) {
    log(`Maturity forecast FAIL ${e.message}\n`)
  }
  let aiCapex = null
  try {
    aiCapex = await fetchAiCapex(log)
  } catch (e) {
    log(`AI CapEx FAIL ${e.message}\n`)
  }

  const years = markPartialYear(issuance.years, until)
  const months = mergeFedIntoMonths(issuance.months, fed?.months)
  const refinanceInterest = buildRefinanceInterest({
    asOf: until,
    maturityItems: maturityForecast?.items || [],
    avgRateMonths: rates.months || [],
    issuanceMonths: issuance.months || [],
  })
  // Drop bulky CUSIP list from persisted payload.
  if (maturityForecast?.items) {
    const { items, ...rest } = maturityForecast
    maturityForecast = rest
  }
  const stress = buildStress({
    issuanceYears: years,
    stock,
    interest,
    receipts,
    gdp,
    rates: rates.years || rates,
    asOf: until,
  })

  const payload = {
    asOf: until,
    refreshedAt: new Date().toISOString(),
    unit: 'trillion_usd',
    scope: 'US Treasury marketable securities + debt-stress gauges',
    note:
      'Gross issues/redemptions from DTS (monthly). Fed net buy ≈ SOMA Treasury holdings MoM Δ. Forward maturities from MSPD. Refinance interest Δ ≈ maturing principal × (refi rate − old coupon). Stress gauges from MSPD / interest / MTS / World Bank GDP.',
    sources: {
      dts: 'https://fiscaldata.treasury.gov/datasets/daily-treasury-statement/',
      mspd: 'https://fiscaldata.treasury.gov/datasets/monthly-statement-public-debt/',
      interest: 'https://fiscaldata.treasury.gov/datasets/interest-expense-debt-outstanding/',
      mts: 'https://fiscaldata.treasury.gov/datasets/monthly-treasury-statement/',
      avgRates: 'https://fiscaldata.treasury.gov/datasets/average-interest-rates-treasury-securities/',
      soma: fed?.sourceUrl || SOMA_SUMMARY,
      gdp: 'https://data.worldbank.org/indicator/NY.GDP.MKTP.CD?locations=US',
      aiCapex: 'https://data.sec.gov/',
    },
    storage: { dir: cache, file: treasuryPayloadPath(dataDir) },
    years,
    months,
    fed: fed
      ? {
          note:
            '美联储购债按月统计：取 SOMA 美债持仓（Bills+Notes/Bonds+TIPS+FRN）月末值，环比变动≈当月净买入（含到期再投资；负值为净减持）。非拍卖中标份额。',
          source: fed.source,
          sourceUrl: fed.sourceUrl,
          months: fed.months,
        }
      : null,
    maturityForecast,
    refinanceInterest,
    stress,
    stock: { years: stock.years, months: stock.months.slice(-36) },
    aiFinance: {
      note:
        '联邦债务无 AI 分类。左侧为五巨头 CapEx（SEC，可刷新）；右侧债券发行量为公开研究整理的近似值，仅作参照。',
      capex: aiCapex,
      bondIssuanceCurated: {
        unit: 'billion_usd',
        series: AI_BOND_CURATED,
        source: 'CEPR / public deal reports (approximate)',
      },
    },
  }

  const out = treasuryPayloadPath(dataDir)
  writeFileSync(out, JSON.stringify(payload, null, 2))
  return { payload, dir: cache, file: out, rows: years.length }
}
