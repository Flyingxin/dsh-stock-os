/**
 * US Treasury marketable issues / redemptions.
 * Runtime payload: ~/.stock-os/macro/treasury-issuance.json
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const UA = 'dsh-stock-os/0.5 (+https://github.com/Flyingxin/dsh-stock-os)'
const API =
  'https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v1/accounting/dts/public_debt_transactions'
const PAGE_SIZE = 10000
const START_DATE = '2019-01-01'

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

async function fetchPage(page, until) {
  const params = new URLSearchParams({
    fields:
      'record_date,transaction_type,security_market,security_type,security_type_desc,transaction_mtd_amt,record_calendar_year,record_calendar_month',
    filter: `security_market:eq:Marketable,record_date:gte:${START_DATE},record_date:lte:${until}`,
    sort: 'record_date',
    'page[number]': String(page),
    'page[size]': String(PAGE_SIZE),
  })
  const res = await fetch(`${API}?${params}`, { headers: { 'User-Agent': UA } })
  if (!res.ok) throw new Error(`Treasury API ${res.status}`)
  return res.json()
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
  // Use yesterday UTC so mid-month refresh still has prior full months.
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1))
  // Drop incomplete current calendar month: clamp to previous month-end if today is early.
  const lastDayOfMonth = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0))
  if (end.getUTCDate() < lastDayOfMonth.getUTCDate()) {
    const prev = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 0))
    return ymd(prev)
  }
  return ymd(end)
}

function aggregate(rows) {
  // Last statement day per (year, month, type, security, detail) → full-month MTD.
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
    const tn = row.amount / 1e6 // API unit: millions of USD → trillions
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
    const asOfYear = year
    return {
      year: asOfYear,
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

export function readTreasuryPayload(dataDir) {
  const file = treasuryPayloadPath(dataDir)
  if (!existsSync(file)) return null
  return loadJson(file)
}

export async function refreshTreasury(dataDir, { log = () => {}, asOf } = {}) {
  const cache = macroDir(dataDir)
  ensureDir(cache)
  const until = resolveAsOf(asOf)
  log(`fetch treasury DTS through ${until} ... `)

  let page = 1
  let totalPages = 1
  const rows = []
  while (page <= totalPages) {
    const json = await fetchPage(page, until)
    rows.push(...(json.data || []))
    totalPages = Number(json.meta?.['total-pages'] || 1)
    log(`page ${page}/${totalPages} `)
    page += 1
  }
  log(`rows=${rows.length}\n`)

  const { years, months } = aggregate(rows)
  const payload = {
    asOf: until,
    refreshedAt: new Date().toISOString(),
    unit: 'trillion_usd',
    scope: 'US Treasury marketable securities (DTS Table III-A)',
    note:
      'Gross face-value issues and redemptions. Bills dominate due to frequent rollover. Net ≈ change in marketable outstanding. Partial years marked when asOf is before Dec 31.',
    sources: {
      fiscalData: 'https://fiscaldata.treasury.gov/datasets/daily-treasury-statement/',
      endpoint: API,
    },
    storage: { dir: cache, file: treasuryPayloadPath(dataDir) },
    years: markPartialYear(years, until),
    months,
  }

  const out = treasuryPayloadPath(dataDir)
  writeFileSync(out, JSON.stringify(payload, null, 2))
  return { payload, dir: cache, file: out, rows: rows.length }
}
