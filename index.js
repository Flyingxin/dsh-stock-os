/**
 * stock-os — a decision ledger for equity positions.
 *
 * The plugin deliberately does not forecast prices or emit buy/sell signals.
 * It enforces the one thing a human cannot enforce on themselves: a written
 * plan exists before the trade, every action leaves a record, and a rule
 * cannot be quietly rewritten after the fact.
 *
 * Data lives in a plain directory of JSON files so it can be read, diffed and
 * backed up with ordinary tools:
 *   <dataDir>/<symbol>.json    one dossier per company (verdict, constitution,
 *                              position, drawdown plan)
 *   <dataDir>/journal.jsonl    append-only action log, one JSON object per line
 *   <dataDir>/filings/<symbol>/{pdf,txt}/  annual-report manuscripts
 */
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { registerApi } from './lib/api.js'
import { checkDataset, readDataset, writeDataset, SERIES_LABEL } from './lib/dataset.js'
import {
  checkFilings,
  convertFilings,
  fetchFilings,
  prepareFilings,
  readFilingText,
} from './lib/filings.js'
import {
  buildNext,
  buildStatus,
  summariseStatusRow,
  STAGE_LABEL,
} from './lib/guidance.js'
import { emit as emitNotes, loadIndex, parts as noteParts, search as searchNotes } from './lib/notes.js'
import { buildChartsHtml } from './lib/charts.js'
import { buildReportHtml, computeChecks } from './lib/report.js'
import {
  addInsiderEvent,
  publicSnapshot,
  readInsiders,
  refreshInsiders,
  summarizeInsiders,
} from './lib/insiders.js'
import { requireTtmSymbol, normalizeTtmYears, TTM_YEARS, TTM_YEARS_MIN, TTM_YEARS_MAX } from './lib/market.js'
import { runTtmValuation } from './lib/ttm.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const STAGES = ['idea', 'research', 'plan', 'open', 'hold', 'closed']
const TRANSITIONS = {
  idea: ['research', 'closed'],
  research: ['plan', 'closed'],
  plan: ['open', 'research', 'closed'],
  open: ['hold', 'closed'],
  hold: ['closed'],
  closed: [],
}
const VERDICTS = ['pass', 'watch', 'fail', 'suspect', 'na']
const TRADE_ACTIONS = ['open', 'add', 'reduce', 'close']
const REQUIRED_CONSTITUTION = [
  'maxPositionPct', 'tranches', 'firstTranchePct', 'stopLossPct',
  'maxDrawdownPct', 'takeProfitPct', 'addRules', 'reduceRules',
  'exitSignals', 'invalidations', 'reviewCadenceDays',
]

const now = () => new Date().toISOString()
const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d

/**
 * Tool results must serialize losslessly: one `undefined` property makes the
 * whole result unserializable ("value is not lossless JSON"). Drop undefined
 * entries recursively; undefined array slots become null so positions stay put.
 */
function jsonSafe(value) {
  if (Array.isArray(value)) return value.map(v => (v === undefined ? null : jsonSafe(v)))
  if (value && typeof value === 'object') {
    if (value instanceof Date) return value.toISOString()
    const out = {}
    for (const [key, v] of Object.entries(value)) {
      if (v === undefined) continue
      out[key] = jsonSafe(v)
    }
    return out
  }
  return value
}

function dataDir(config) {
  const dir = (config && config.dataDir) || path.join(os.homedir(), '.stock-os')
  return path.resolve(dir)
}
const dossierPath = (dir, symbol) => path.join(dir, symbol + '.json')
const journalPath = dir => path.join(dir, 'journal.jsonl')
const reportsDir = dir => path.join(dir, 'reports')
const NOTES_HTML = () => path.join(HERE, 'lab', 'fin-notes.html')

/** Hard gate: no five-year annual-report TXT manuscripts → no analysis. */
async function requireFilings(dir, symbol, { name = null } = {}) {
  const report = await checkFilings(dir, symbol, { name })
  if (report.ok) return report
  throw new Error(report.message || `近五年年报底稿未就绪。先 stock_filings action=prepare symbol=${symbol}`)
}

/** The research gate: no five-year dataset, no verdict. */
async function requireDataset(dir, symbol, { force = false, why = '' } = {}) {
  const dataset = await readDataset(dir, symbol)
  const report = dataset ? checkDataset(dataset) : null
  if (report && report.ok) return { dataset, report }
  if (force) {
    await appendJournal(dir, {
      ts: now(), symbol, action: 'verdict-without-data',
      reason: why || '未通过五年数据检查仍写入结论',
    })
    return { dataset, report }
  }
  const problems = report ? report.problems.slice() : ['还没有近五年财报数据']
  if (report) {
    const missing = report.missing.slice(0, 8).map(m => `${m.label}（${m.source}）`)
    if (missing.length) problems.push(`缺：${missing.join('、')}`)
  }
  throw new Error(`买前结论必须先有近五年财报数据。${problems.join('；')}。`
    + ' 用 stock_data action=set 写入（或 action=check 看还差什么），补全后再 verdict。')
}

/**
 * Normalize ticker to SYMBOL.MARKET.
 * - A/H: 600519.SH / 300750.SZ / 00700.HK（也容忍无后缀的 600519）
 * - US: AAPL / TSLA → AAPL.US；已写 AAPL.US / TSLA.NASDAQ 则保留
 * - 美股优先股/多级：BRK.B、BRK-B → BRK-B.US
 */
function normalizeSymbol(raw) {
  let s = String(raw || '').trim().toUpperCase()
  if (!s) {
    throw new Error('股票代码为空。示例：600519.SH / 00700.HK / AAPL.US / TSLA')
  }
  // US share class: BRK.B → BRK-B（避免与 .US/.SH 市场后缀混淆）
  if (/^[A-Z]{1,5}\.[A-Z]$/.test(s)) {
    s = s.replace('.', '-')
  }
  // Bare US equity ticker → default .US
  if (/^[A-Z]{1,5}(-[A-Z])?$/.test(s)) {
    s = s + '.US'
  }
  const cnHk = /^[0-9]{4,6}\.(SH|SZ|BJ|HK)$/.test(s)
  const cnHkAlnum = /^[0-9A-Z]{5,9}\.(SH|SZ|BJ|HK)$/.test(s)
  const us = /^[A-Z]{1,5}(-[A-Z])?\.(US|NYSE|NASDAQ|AMEX|OTC)$/.test(s)
  const legacyBare = /^[0-9A-Z]{5,9}$/.test(s)
  if (!(cnHk || cnHkAlnum || us || legacyBare)) {
    throw new Error(
      `股票代码格式异常："${raw}"。`
      + 'A/H 股示例：600519.SH / 300750.SZ / 00700.HK；'
      + '美股示例：AAPL / AAPL.US / TSLA.NASDAQ / BRK-B.US',
    )
  }
  return s
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'))
  } catch (error) {
    if (error && error.code === 'ENOENT') return fallback
    throw new Error(`读取 ${file} 失败：${error.message}`)
  }
}

async function writeJson(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const tmp = file + '.tmp'
  await fs.writeFile(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8')
  await fs.rename(tmp, file)
}

async function appendJournal(dir, record) {
  await fs.mkdir(dir, { recursive: true })
  await fs.appendFile(journalPath(dir), JSON.stringify(record) + '\n', 'utf8')
}

async function loadDossier(dir, symbol) {
  const dossier = await readJson(dossierPath(dir, symbol), undefined)
  if (!dossier) throw new Error(`没有 ${symbol} 的档案。先执行 stock_os action=init。`)
  return dossier
}

/** Stamp the originating session, then persist atomically. */
async function saveDossier(dir, dossier, meta) {
  stampSession(dossier, meta)
  dossier.updatedAt = dossier.updatedAt || now()
  await writeJson(dossierPath(dir, dossier.symbol), dossier)
}

function summarise(dossier) {
  const p = dossier.position || { qty: 0, avgCost: 0, openedAt: null }
  const c = dossier.constitution || null
  return {
    symbol: dossier.symbol,
    name: dossier.name || null,
    stage: dossier.stage,
    verdict: dossier.verdict ? dossier.verdict.status : null,
    holding: p.qty > 0,
    qty: p.qty || 0,
    avgCost: p.avgCost || 0,
    costValue: round((p.qty || 0) * (p.avgCost || 0)),
    maxPositionPct: c ? c.maxPositionPct : null,
    stopLossPct: c ? c.stopLossPct : null,
    reviewDueAt: (dossier.plans && dossier.plans.reviewDueAt) || null,
    sessionId: dossier.sessionId || null,
    sessionAt: dossier.sessionAt || null,
    updatedAt: dossier.updatedAt,
  }
}

/** 记住"这份档案是在哪个会话里写的"，面板才能一键跳回那个会话。 */
function stampSession(dossier, meta) {
  const id = meta && meta.sessionId
  if (!id) return dossier
  if (dossier.sessionId !== id) {
    dossier.sessionId = id
    dossier.sessionAt = now()
  }
  return dossier
}

/** Structural rules. Anything here blocks the write unless the caller forces it. */
function checkTrade(dossier, action, args) {
  const violations = []
  const c = dossier.constitution
  const p = dossier.position || { qty: 0, avgCost: 0 }
  const qty = Number(args.qty)
  const price = Number(args.price)
  if (!(qty > 0)) violations.push('数量必须大于 0')
  if (!(price > 0)) violations.push('价格必须大于 0')
  if (!c) {
    violations.push('没有策略宪法：任何买卖前必须先写 plan（仓位上限、分批、止损、回撤预案）')
    return violations
  }
  if (action === 'open') {
    if (!['plan', 'open'].includes(dossier.stage)) violations.push(`当前阶段 ${dossier.stage}，建仓只能在 plan 阶段`)
    if (!dossier.verdict || !['pass', 'watch'].includes(dossier.verdict.status)) {
      violations.push(`买前结论是 ${dossier.verdict ? dossier.verdict.status : '空'}，只有 pass 或 watch 允许建仓`)
    }
    if (!dossier.plans || !dossier.plans.drawdownPlan) violations.push('没有回撤预案：建仓前必须写"跌多少算我错了、那时怎么办"')
    const capital = Number(args.capital || dossier.account && dossier.account.capital || 0)
    if (capital > 0 && qty * price > capital * c.maxPositionPct / 100 * 1.001) {
      violations.push(`首笔 ${round(qty * price)} 元超过仓位上限 ${c.maxPositionPct}% × ${round(capital)} 元`)
    }
    if (capital > 0 && qty * price > capital * c.firstTranchePct / 100 * 1.001) {
      violations.push(`首笔 ${round(qty * price)} 元超过单笔上限 ${c.firstTranchePct}%`)
    }
  }
  if (action === 'add') {
    if (dossier.stage !== 'hold') violations.push(`当前阶段 ${dossier.stage}，加仓只能在 hold 阶段`)
    if (price < p.avgCost && !args.force) {
      violations.push(`加仓价 ${price} 低于成本 ${p.avgCost}：这是在摊薄成本，不是加仓。确认要这么做就带 force 并写清理由`)
    }
    const capital = Number(args.capital || dossier.account && dossier.account.capital || 0)
    if (capital > 0 && (p.qty * p.avgCost + qty * price) > capital * c.maxPositionPct / 100 * 1.001) {
      violations.push(`加仓后成本超过仓位上限 ${c.maxPositionPct}%`)
    }
  }
  if (action === 'reduce' || action === 'close') {
    if (!['open', 'hold'].includes(dossier.stage)) violations.push(`当前阶段 ${dossier.stage}，减仓/清仓只能在持仓阶段`)
    if (qty > (p.qty || 0)) violations.push(`卖出 ${qty} 股多于持有 ${p.qty || 0} 股`)
    if (action === 'close' && qty !== (p.qty || 0)) violations.push('清仓的数量必须等于当前持仓')
  }
  if (args.force && !args.overrideReason) violations.push('强制跳过规则时必须写 overrideReason')
  return violations
}

function applyTrade(dossier, action, args) {
  const p = dossier.position || { qty: 0, avgCost: 0, openedAt: null }
  const qty = Number(args.qty)
  const price = Number(args.price)
  if (action === 'open' || action === 'add') {
    if (p.qty === 0) {
      p.openedAt = now()
      p.avgCost = price
      p.qty = qty
    } else {
      p.avgCost = round((p.qty * p.avgCost + qty * price) / (p.qty + qty), 4)
      p.qty = round(p.qty + qty, 4)
    }
    dossier.stage = 'hold'
  } else {
    p.qty = round(p.qty - qty, 4)
    if (p.qty <= 0) {
      p.qty = 0
      p.avgCost = 0
      dossier.stage = 'closed'
    }
  }
  dossier.position = p
  return p
}

/** Scan journal for a review entry tied to this symbol. */
async function hasReviewInJournal(dir, symbol) {
  const file = journalPath(dir)
  let text = ''
  try {
    text = await fs.readFile(file, 'utf8')
  } catch (error) {
    if (error && error.code === 'ENOENT') return false
    throw error
  }
  const want = String(symbol).toUpperCase()
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    try {
      const row = JSON.parse(line)
      if (String(row.symbol || '').toUpperCase() !== want) continue
      if (row.action === 'review' || row.kind === 'review') return true
    } catch {
      // skip broken lines
    }
  }
  return false
}

async function datasetReportFor(dir, symbol) {
  const dataset = await readDataset(dir, symbol)
  return dataset ? checkDataset(dataset) : null
}

/** Shared by stock_status / stock_next tools and /api/status|/api/next. */
export async function resolveGuidance(dir, symbol, { price, mode = 'next' } = {}) {
  const dossier = await loadDossier(dir, normalizeSymbol(symbol))
  const report = await datasetReportFor(dir, dossier.symbol)
  const filingsReport = await checkFilings(dir, dossier.symbol, { name: dossier.name })
  const hasReview = await hasReviewInJournal(dir, dossier.symbol)
  const opts = {
    hasReview,
    filingsReport,
    price: price == null || price === '' ? undefined : Number(price),
  }
  if (mode === 'status') {
    return {
      ok: true,
      ...buildStatus(dossier, report, opts),
      filings: {
        ok: filingsReport.ok,
        years: filingsReport.years,
        missingSource: filingsReport.missingSource,
        needConvert: filingsReport.needConvert,
        pdfDir: filingsReport.pdfDir,
      },
      dossier: summarise(dossier),
    }
  }
  const bundle = buildNext(dossier, report, opts)
  return {
    ok: true,
    ...bundle,
    filings: {
      ok: filingsReport.ok,
      years: filingsReport.years,
      missingSource: filingsReport.missingSource,
      needConvert: filingsReport.needConvert,
      pdfDir: filingsReport.pdfDir,
    },
    dossier: summarise(dossier),
  }
}

async function handle(action, args, dir, meta = {}) {
  switch (action) {
    case 'init': {
      const symbol = normalizeSymbol(args.symbol)
      const existing = await readJson(dossierPath(dir, symbol), undefined)
      if (existing) return { ok: true, created: false, dossier: summarise(existing), message: '档案已存在' }
      const dossier = {
        schema: 1,
        symbol,
        name: args.name || null,
        stage: 'idea',
        createdAt: now(),
        updatedAt: now(),
        account: { capital: Number(args.capital) || 0 },
        verdict: null,
        constitution: null,
        position: { qty: 0, avgCost: 0, openedAt: null, tranches: [] },
        plans: null,
        notes: args.note || null,
      }
      stampSession(dossier, meta)
      await saveDossier(dir, dossier, meta)
      await appendJournal(dir, { ts: now(), symbol, action: 'init', stage: 'idea', reason: args.note || '建立档案' })
      return { ok: true, created: true, dossier: summarise(dossier), message: '档案已建立，下一步：买前调研' }
    }
    case 'get': {
      const dossier = await loadDossier(dir, normalizeSymbol(args.symbol))
      // Reading from a session is enough to link the dossier to that conversation:
      // the panel's "继续" button then has somewhere to jump back to.
      if (meta.sessionId && dossier.sessionId !== meta.sessionId) {
        stampSession(dossier, meta)
        await writeJson(dossierPath(dir, dossier.symbol), dossier)
      }
      const report = await datasetReportFor(dir, dossier.symbol)
      const filingsReport = await checkFilings(dir, dossier.symbol, { name: dossier.name })
      const hasReview = await hasReviewInJournal(dir, dossier.symbol)
      const guidance = buildNext(dossier, report, { hasReview, filingsReport })
      return {
        ok: true,
        dossier: summarise(dossier),
        verdict: dossier.verdict,
        constitution: dossier.constitution,
        plans: dossier.plans,
        nextActions: guidance.nextActions,
        guidance: guidance.guidance,
        stageLabel: STAGE_LABEL[dossier.stage] || dossier.stage,
      }
    }
    case 'list': {
      let files = []
      try {
        files = (await fs.readdir(dir)).filter(f => f.endsWith('.json'))
      } catch (error) {
        if (!error || error.code !== 'ENOENT') throw error
      }
      const rows = []
      for (const f of files) {
        const d = await readJson(path.join(dir, f), undefined)
        if (d && d.symbol) rows.push(summarise(d))
      }
      rows.sort((a, b) => String(a.updatedAt).localeCompare(String(b.updatedAt)))
      return { ok: true, dir, count: rows.length, rows }
    }
    case 'verdict': {
      const dossier = await loadDossier(dir, normalizeSymbol(args.symbol))
      if (!VERDICTS.includes(args.status)) throw new Error(`结论只能是 ${VERDICTS.join(' / ')}`)
      // Filings + dataset are both required for any real conclusion.
      // `na` is the honest answer when manuscripts/data cannot be collected —
      // and the only verdict allowed without complete filings/dataset.
      if (args.status !== 'na') {
        await requireFilings(dir, dossier.symbol, { name: dossier.name })
        await requireDataset(dir, dossier.symbol, { force: args.force, why: args.overrideReason })
      } else {
        await appendJournal(dir, { ts: now(), symbol: dossier.symbol, action: 'verdict-na', reason: args.summary || '数据不足，不出结论' })
      }
      dossier.verdict = {
        status: args.status,
        summary: args.summary || null,
        hardStops: args.hardStops || [],
        anomalies: args.anomalies || [],
        sourcedAt: args.sourcedAt || null,
        at: now(),
      }
      // A written verdict means research happened; keep the stage honest
      // without forcing the caller through a no-op transition.
      if (dossier.stage === 'idea') dossier.stage = 'research'
      dossier.updatedAt = now()
      await saveDossier(dir, dossier, meta)
      await appendJournal(dir, { ts: now(), symbol: dossier.symbol, action: 'verdict', stage: dossier.stage, status: args.status, reason: args.summary || '' })

      // Always emit the conclusion HTML after a written verdict (A/H/US alike),
      // so agents cannot stop at charts/verdict and leave reports/ empty.
      let report = null
      try {
        report = await handleReport(dir, {
          action: 'emit',
          symbol: dossier.symbol,
          force: args.status === 'na' || Boolean(args.force),
        })
      } catch (error) {
        report = {
          ok: false,
          message: `结论已写入，但自动生成报告失败：${error.message}。可手动 stock_report action=emit symbol=${dossier.symbol}`,
        }
      }
      return {
        ok: true,
        dossier: summarise(dossier),
        verdict: dossier.verdict,
        report,
        message: report && report.ok
          ? `结论 ${args.status} 已写入，结论报告：${report.path || report.url}`
          : `结论 ${args.status} 已写入` + (report && report.message ? `；${report.message}` : ''),
      }
    }
    case 'constitution': {
      const dossier = await loadDossier(dir, normalizeSymbol(args.symbol))
      const c = args.constitution || {}
      const missing = REQUIRED_CONSTITUTION.filter(k => c[k] === undefined || c[k] === null || c[k] === '')
      if (missing.length) throw new Error(`策略宪法缺字段：${missing.join(', ')}`)
      if (!Array.isArray(c.exitSignals) || c.exitSignals.length === 0) throw new Error('exitSignals 至少写一条')
      if (!Array.isArray(c.invalidations) || c.invalidations.length === 0) throw new Error('invalidations 至少写一条（什么情况下这笔投资的前提就不成立了）')
      dossier.constitution = { ...dossier.constitution, ...c, at: now() }
      dossier.updatedAt = now()
      await saveDossier(dir, dossier, meta)
      await appendJournal(dir, { ts: now(), symbol: dossier.symbol, action: 'constitution', stage: dossier.stage, reason: c.addRules || '写入策略宪法' })
      return { ok: true, dossier: summarise(dossier), constitution: dossier.constitution }
    }
    case 'plan': {
      const dossier = await loadDossier(dir, normalizeSymbol(args.symbol))
      dossier.plans = {
        drawdownPlan: args.drawdownPlan || null,
        reviewDueAt: args.reviewDueAt || null,
        missingData: args.missingData || [],
        at: now(),
      }
      dossier.updatedAt = now()
      await saveDossier(dir, dossier, meta)
      await appendJournal(dir, { ts: now(), symbol: dossier.symbol, action: 'plan', stage: dossier.stage, reason: args.drawdownPlan || '' })
      return { ok: true, plans: dossier.plans }
    }
    case 'stage': {
      const dossier = await loadDossier(dir, normalizeSymbol(args.symbol))
      const to = args.to
      if (!STAGES.includes(to)) throw new Error(`阶段只能是 ${STAGES.join(' / ')}`)
      if (!(TRANSITIONS[dossier.stage] || []).includes(to)) {
        throw new Error(`不能从 ${dossier.stage} 直接到 ${to}；允许：${(TRANSITIONS[dossier.stage] || []).join(' / ') || '无'}`)
      }
      if (to === 'plan' && !dossier.verdict) throw new Error('没有买前结论，不能进入 plan')
      if (to === 'plan' && !dossier.plans) throw new Error('没有回撤预案，不能进入 plan')
      if (to === 'open' && !dossier.constitution) throw new Error('没有策略宪法，不能进入 open')
      if (to === 'closed' && dossier.position && dossier.position.qty > 0) throw new Error('还有持仓，不能直接关闭；先 trade close')
      const from = dossier.stage
      dossier.stage = to
      dossier.updatedAt = now()
      await saveDossier(dir, dossier, meta)
      await appendJournal(dir, { ts: now(), symbol: dossier.symbol, action: 'stage', from, to, reason: args.reason || '' })
      const report = await datasetReportFor(dir, dossier.symbol)
      const filingsReport = await checkFilings(dir, dossier.symbol, { name: dossier.name })
      const hasReview = await hasReviewInJournal(dir, dossier.symbol)
      const guidance = buildNext(dossier, report, { hasReview, filingsReport })
      return {
        ok: true,
        from,
        to,
        dossier: summarise(dossier),
        nextActions: guidance.nextActions,
        guidance: guidance.guidance,
      }
    }
    case 'trade': {
      const symbol = normalizeSymbol(args.symbol)
      const dossier = await loadDossier(dir, symbol)
      const trade = args.trade
      if (!TRADE_ACTIONS.includes(trade)) throw new Error(`trade 只能是 ${TRADE_ACTIONS.join(' / ')}`)
      if (!args.reason) throw new Error('必须写 reason：这一笔是为了什么，触发的是哪条规则')
      const violations = checkTrade(dossier, trade, args)
      if (violations.length && !args.force) {
        return { ok: false, blocked: true, violations, dossier: summarise(dossier) }
      }
      const before = { qty: dossier.position.qty, avgCost: dossier.position.avgCost }
      const position = applyTrade(dossier, trade, args)
      dossier.updatedAt = now()
      await saveDossier(dir, dossier, meta)
      await appendJournal(dir, {
        ts: now(),
        symbol,
        action: 'trade',
        trade,
        stage: dossier.stage,
        qty: Number(args.qty),
        price: Number(args.price),
        value: round(Number(args.qty) * Number(args.price)),
        reason: args.reason,
        triggerId: args.triggerId || null,
        overrides: args.force ? { violations, overrideReason: args.overrideReason } : null,
        before,
        after: { qty: position.qty, avgCost: position.avgCost },
        snapshot: args.snapshot || null,
      })
      return { ok: true, trade, position: summarise(dossier), message: '已记录。没有记录的动作等于没有发生。' }
    }
    case 'journal': {
      const text = args.text == null ? '' : String(args.text).trim()
      if (!text) return { ok: false, message: 'journal 需要 text：流水记的是理由，不是动作本身' }
      const symbol = args.symbol ? normalizeSymbol(args.symbol) : null
      if (symbol && meta.sessionId) {
        try {
          const dossier = await loadDossier(dir, symbol)
          if (dossier.sessionId !== meta.sessionId) await saveDossier(dir, dossier, meta)
        } catch {
          // 没有档案时只记流水
        }
      }
      await appendJournal(dir, {
        ts: now(),
        symbol,
        action: args.kind || 'note',
        reason: text,
        data: args.data || null,
      })
      return { ok: true, message: '已写入流水' }
    }
    case 'guards': {
      const dossier = await loadDossier(dir, normalizeSymbol(args.symbol))
      const violations = []
      const c = dossier.constitution
      if (!c) violations.push('没有策略宪法')
      if (!dossier.plans || !dossier.plans.drawdownPlan) violations.push('没有回撤预案')
      if (dossier.position && dossier.position.qty > 0) {
        if (c && Number(args.price) > 0 && dossier.position.avgCost > 0) {
          const pnlPct = (Number(args.price) / dossier.position.avgCost - 1) * 100
          if (pnlPct <= -Math.abs(c.stopLossPct)) violations.push(`已跌破止损线：现价 ${args.price}，成本 ${dossier.position.avgCost}，浮亏 ${round(pnlPct)}%，规则是 ${c.stopLossPct}%`)
          if (c.takeProfitPct && pnlPct >= Math.abs(c.takeProfitPct)) violations.push(`已触及止盈线：浮盈 ${round(pnlPct)}%，规则是 ${c.takeProfitPct}%`)
        }
        if (dossier.plans && dossier.plans.reviewDueAt && new Date(dossier.plans.reviewDueAt) < new Date()) {
          violations.push(`复盘已逾期：约定 ${dossier.plans.reviewDueAt}`)
        }
      }
      return { ok: violations.length === 0, violations, dossier: summarise(dossier) }
    }
    case 'delete': {
      const symbol = normalizeSymbol(args.symbol)
      const file = dossierPath(dir, symbol)
      const dossier = await readJson(file, undefined)
      if (!dossier) throw new Error(`没有 ${symbol} 的档案`)
      if (dossier.position && dossier.position.qty > 0 && !args.force) {
        throw new Error(`还有 ${dossier.position.qty} 股持仓，不能删档案。先 trade close，或带 force 并写 overrideReason`)
      }
      if (args.force && !args.overrideReason) throw new Error('强制删除档案必须写 overrideReason')
      const grave = path.join(dir, '_deleted')
      await fs.mkdir(grave, { recursive: true })
      const stamp = now().replace(/[:.]/g, '-')
      const target = path.join(grave, `${symbol}-${stamp}.json`)
      await fs.rename(file, target)
      await appendJournal(dir, {
        ts: now(),
        symbol,
        action: 'delete',
        stage: dossier.stage,
        reason: args.overrideReason || args.reason || '档案从面板删除（已归档到 _deleted/，流水保留）',
      })
      return {
        ok: true,
        symbol,
        archived: target,
        message: `已删除 ${symbol} 的档案，归档在 ${path.relative(dir, target)}；流水不删。`,
      }
    }
    case 'report': {
      return handleReport(dir, args)
    }
    default:
      throw new Error(`未知 action：${action}`)
  }
}

const ACTION_SCHEMA = {
  type: 'string',
  required: true,
  enum: ['init', 'get', 'list', 'verdict', 'constitution', 'plan', 'stage', 'trade', 'journal', 'guards', 'delete', 'report'],
  description: '要执行的动作',
}

export const name = 'stock-os'
export const inject = ['tools', 'webServer']

async function handleData(dir, args) {
  const action = args.action || 'check'
  const symbol = args.symbol ? normalizeSymbol(args.symbol) : null
  if (action === 'check' || action === 'get') {
    if (!symbol) throw new Error('缺少 symbol')
    const dataset = await readDataset(dir, symbol)
    if (!dataset) {
      return {
        ok: false,
        found: false,
        message: `${symbol} 还没有数据集：先 stock_filings prepare 齐五年年报 TXT，再 stock_data action=set 写入科目`,
      }
    }
    const report = checkDataset(dataset)
    return jsonSafe({
      ok: report.ok,
      found: true,
      // check 只要报告；get 才回整个数据集。省略而非置 undefined，否则结果无法无损序列化。
      ...(action === 'get' ? { dataset } : {}),
      report,
      message: report.ok ? `${symbol} 数据完整，可以开始分析` : `${symbol} 数据还不完整：${report.problems.join('；')}`,
    })
  }
  if (action === 'set') {
    if (!symbol) throw new Error('缺少 symbol')
    const payload = args.dataset && typeof args.dataset === 'object' ? args.dataset : {}
    const dataset = {
      schema: 1,
      unit: '亿元',
      ...payload,
      symbol,
      name: args.name || payload.name || null,
      sourcedAt: args.sourcedAt || payload.sourcedAt || null,
      updatedAt: now(),
    }
    if (!Array.isArray(dataset.years)) throw new Error('dataset.years 必须是数组，如 [2021,2022,2023,2024,2025]')
    const file = await writeDataset(dir, symbol, dataset)
    const report = checkDataset(dataset)
    await appendJournal(dir, {
      ts: now(), symbol, action: 'dataset', stage: 'research',
      reason: report.ok ? '写入近五年数据（完整）' : `写入近五年数据（缺 ${report.problems.length} 项）`,
    })
    return {
      ok: report.ok,
      file,
      report,
      message: report.ok
        ? `${symbol} 数据写入完成，${report.years.length} 年，可以开始分析`
        : `${symbol} 已保存，但还差：${report.problems.join('；')}`,
    }
  }
  throw new Error('stock_data 的 action 只能是 set / get / check')
}

async function handleNotes(dir, args) {
  const action = args.action || 'search'
  const index = await loadIndex(NOTES_HTML())
  const parts = noteParts(index)
  if (action === 'toc') {
    const part = args.part == null ? null : Number(args.part)
    if (part != null) {
      const hit = parts.find(p => p.part === part)
      if (!hit) throw new Error(`没有第 ${part} 部分；可选 1–${parts.length}`)
      return { ok: true, part: hit.part, name: hit.name, rows: hit.sections }
    }
    return {
      ok: true,
      count: index.sections.length,
      rows: parts.map(p => ({ part: p.part, name: p.name, from: p.sections[0].no, to: p.sections[p.sections.length - 1].no, sections: p.sections.length })),
    }
  }
  if (action === 'search') {
    const rows = searchNotes(index, args.query || args.q, args.limit || 5)
    return { ok: true, count: rows.length, rows }
  }
  if (action === 'emit') {
    const symbol = args.symbol ? normalizeSymbol(args.symbol) : null
    const target = args.path
      ? path.resolve(args.path)
      : path.join(reportsDir(dir), `${symbol || 'notes'}-notes.html`)
    const out = await emitNotes(index, {
      target,
      symbol,
      name: args.name,
      sourcedAt: args.sourcedAt,
      section: args.section,
    })
    return { ok: true, ...out, message: `笔记已生成：${out.path}` }
  }
  throw new Error('stock_notes 的 action 只能是 toc / search / emit')
}

async function handleCharts(dir, args) {
  const action = args.action || 'emit'
  const symbol = normalizeSymbol(args.symbol)
  const dataset = await readDataset(dir, symbol)
  if (!dataset) {
    throw new Error(`${symbol} 还没有近五年数据：先 stock_data action=set，再出图`)
  }
  const report = checkDataset(dataset)
  if (!report.ok && !args.force) {
    throw new Error(`数据不完整，先补齐再出图：${report.problems.join('；')}（查缺用 stock_data action=check）`)
  }
  if (action === 'preview') {
    const html = buildChartsHtml(dataset)
    return { ok: true, chars: html.length, report }
  }
  const target = args.path
    ? path.resolve(args.path)
    : path.join(reportsDir(dir), `${symbol}-charts.html`)
  const html = buildChartsHtml(dataset)
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.writeFile(target, html, 'utf8')
  const figures = (html.match(/class="chart"/g) || []).length
  return {
    ok: true,
    path: target,
    bytes: Buffer.byteLength(html, 'utf8'),
    figures,
    url: `/stock-os/reports/${path.basename(target)}`,
    message: `图表概览已生成：${target}（${figures} 张图）`,
    report,
  }
}

/** 结论报告：调研阶段的最终产物，只读数据集与档案里已写入的 verdict。 */
async function handleReport(dir, args) {
  const symbol = normalizeSymbol(args.symbol)
  const dossier = await loadDossier(dir, symbol)
  if (!dossier.verdict) {
    throw new Error(`${symbol} 还没有买前结论：先完成调研并用 stock_os action=verdict 写入结论，再出报告`)
  }
  const dataset = await readDataset(dir, symbol)
  if (!dataset) {
    throw new Error(`${symbol} 还没有近五年数据：先 stock_data action=set 写入数据，再出报告`)
  }
  const datasetReport = checkDataset(dataset)
  if (!datasetReport.ok && !args.force) {
    throw new Error(`数据不完整，先补齐再出报告：${datasetReport.problems.join('；')}（查缺用 stock_data action=check）`)
  }
  const checks = computeChecks(dataset)
  const filingsReport = await checkFilings(dir, symbol, { name: dossier.name })
  const hasReview = await hasReviewInJournal(dir, symbol)
  const guidance = buildNext(dossier, datasetReport, { hasReview, filingsReport })
  const insiderRecord = await readInsiders(dir, symbol)
  const html = buildReportHtml({
    dossier,
    dataset,
    checks,
    nextActions: guidance.nextActions,
    insiders: insiderRecord,
  })
  if (args.action === 'preview') {
    const failed = checks.filter(c => c.state === 'bad').length
    return {
      ok: true,
      status: dossier.verdict.status,
      checks,
      figures: (html.match(/<figure class="chart"/g) || []).length,
      chars: html.length,
      message: `可以出报告：结论 ${dossier.verdict.status}，12 项检查里异常 ${failed} 项`,
    }
  }
  const target = args.path
    ? path.resolve(args.path)
    : path.join(reportsDir(dir), `${symbol}-report.html`)
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.writeFile(target, html, 'utf8')
  await appendJournal(dir, {
    ts: now(),
    symbol,
    action: 'report',
    stage: dossier.stage,
    reason: `生成结论报告 ${path.basename(target)}`,
  })
  const failed = checks.filter(c => c.state === 'bad').length
  return {
    ok: true,
    path: target,
    url: `/stock-os/reports/${path.basename(target)}`,
    bytes: Buffer.byteLength(html, 'utf8'),
    figures: (html.match(/<figure class="chart"/g) || []).length,
    status: dossier.verdict.status,
    checks,
    failed,
    message: `结论报告已生成：${target}（结论 ${dossier.verdict.status}，异常 ${failed} 项）`,
  }
}

async function noteInsiderChanges(dir, symbol, fresh) {
  if (!fresh || !fresh.length) return
  let dossier = null
  try {
    dossier = await loadDossier(dir, symbol)
  } catch {
    return
  }
  if (!dossier || !['open', 'hold', 'plan'].includes(dossier.stage)) return
  const lines = fresh.slice(0, 6).map(e => `${e.date || ''} ${e.actor} ${e.actionLabel || e.action}${e.shares != null ? ' ' + e.shares + ' 股' : ''}`)
  await appendJournal(dir, {
    ts: now(),
    symbol,
    action: 'notice',
    stage: dossier.stage,
    reason: `内部人行为新增 ${fresh.length} 条：${lines.join('；')}`,
    data: { count: fresh.length, ids: fresh.slice(0, 12).map(e => e.id) },
  })
}

async function handleInsiders(dir, args) {
  const action = args.action || 'get'
  const symbol = args.symbol ? normalizeSymbol(args.symbol) : null
  if (!symbol) throw new Error('缺少 symbol')

  if (action === 'get' || action === 'check') {
    const record = await readInsiders(dir, symbol)
    const snapshot = publicSnapshot(record)
    return jsonSafe({
      ok: true,
      ...snapshot,
      ready: Boolean(record && record.fetchedAt),
      summary: snapshot.summary || summarizeInsiders(record),
    })
  }

  if (action === 'refresh') {
    const result = await refreshInsiders(dir, symbol, { force: Boolean(args.force) })
    await appendJournal(dir, {
      ts: now(),
      symbol,
      action: 'insiders',
      reason: result.snapshot.summary ? result.snapshot.summary.headline : '刷新内部人行为',
    })
    await noteInsiderChanges(dir, symbol, result.fresh)
    const errs = result.snapshot.sourceErrors || []
    return jsonSafe({
      ok: true,
      ...result.snapshot,
      fresh: result.fresh.length,
      message: result.snapshot.summary.headline
        + (errs.length ? `；部分来源未取到：${errs.slice(0, 3).join('；')}` : ''),
    })
  }

  if (action === 'add') {
    const snapshot = await addInsiderEvent(dir, symbol, args.event || args.data || {})
    await appendJournal(dir, {
      ts: now(),
      symbol,
      action: 'insiders-add',
      reason: `手工补记内部人行为：${(args.event && args.event.actor) || ''} ${(args.event && args.event.action) || ''}`.trim(),
    })
    return jsonSafe({ ok: true, ...snapshot, message: '已补记内部人行为' })
  }

  throw new Error('stock_insiders 的 action 只能是 refresh / get / check / add')
}

async function handleFilings(dir, args) {
  const action = args.action || 'check'
  const symbol = args.symbol ? normalizeSymbol(args.symbol) : null
  if (!symbol) throw new Error('缺少 symbol')
  const name = args.name || null

  if (action === 'check') {
    const report = await checkFilings(dir, symbol, {
      name,
      latestYear: args.latestYear != null ? Number(args.latestYear) : undefined,
    })
    return jsonSafe({
      ok: report.ok,
      ready: report.ok,
      ...report,
      blockAnalysis: !report.ok,
    })
  }
  if (action === 'fetch') {
    const result = await fetchFilings(dir, symbol, { name })
    return jsonSafe({ ...result, ready: Boolean(result.check && result.check.ok), blockAnalysis: !result.ok })
  }
  if (action === 'convert') {
    const result = await convertFilings(dir, symbol, { name })
    return jsonSafe({ ...result, ready: result.ok, blockAnalysis: !result.ok })
  }
  if (action === 'prepare') {
    const result = await prepareFilings(dir, symbol, { name })
    if (result.ok) {
      await appendJournal(dir, {
        ts: now(),
        symbol,
        action: 'filings-ready',
        reason: result.message || '近五年年报底稿就绪',
      }).catch(() => {})
    }
    return jsonSafe(result)
  }
  if (action === 'read') {
    const result = await readFilingText(dir, symbol, {
      year: args.year,
      offset: args.offset,
      maxChars: args.maxChars,
      query: args.query,
    })
    return jsonSafe(result)
  }
  throw new Error('stock_filings 的 action 只能是 check / fetch / convert / prepare / read')
}

function registerResearchTools(ctx, dir) {
  ctx.tools.register({
    name: 'stock_filings',
    description:
      '近五年年报底稿：检查本地 PDF/TXT；自动下载 A 股（巨潮）/ H 股（披露易）/ 美股（SEC 10-K HTML）；转 TXT；按年/关键词阅读。'
      + ' 买前调研第一步：prepare 凑齐五年 TXT 后才允许财务分析；失败则停止并提示人工投放路径。'
      + ' 命名：YYYY_公司_年报.pdf|.html，目录 filings/<代码>/pdf/。',
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: ['check', 'fetch', 'convert', 'prepare', 'read'],
        description: 'check=本地盘点；fetch=自动下载（A/H/美）；convert=PDF/HTML→TXT；prepare=check+fetch+convert；read=读某年 TXT 片段',
      },
      symbol: { type: 'string', required: true, description: '股票代码，如 600519.SH' },
      name: { type: 'string', description: '公司简称（文件名用）；可省略' },
      year: { type: 'number', description: 'read：财年，如 2024' },
      query: { type: 'string', description: 'read：在 TXT 中定位关键词，返回上下文片段' },
      offset: { type: 'number', description: 'read：字符偏移，默认 0' },
      maxChars: { type: 'number', description: 'read：最多返回字数，默认 24000' },
      latestYear: { type: 'number', description: 'check：手动指定窗口最末财年（默认按 4/30 披露截止推断）' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        required: ['ok'],
        properties: {
          ok: { type: 'boolean' },
          ready: { type: 'boolean' },
          message: { type: 'string' },
          blockAnalysis: { type: 'boolean' },
          years: { type: 'array', items: { type: 'number' } },
          text: { type: 'string' },
        },
      },
      render: (_a, v) => {
        const lines = [v.message || (v.ok ? 'ok' : '未就绪')]
        if (v.years && v.years.length) lines.push(`窗口：${v.years[0]}–${v.years[v.years.length - 1]}`)
        if (v.missingSource && v.missingSource.length) lines.push(`缺原文：${v.missingSource.join('、')}`)
        if (v.needConvert && v.needConvert.length) lines.push(`待转TXT：${v.needConvert.join('、')}`)
        if (v.check) {
          if (v.check.missingSource && v.check.missingSource.length) {
            lines.push(`缺原文：${v.check.missingSource.join('、')}`)
          }
          if (v.check.needConvert && v.check.needConvert.length) {
            lines.push(`待转TXT：${v.check.needConvert.join('、')}`)
          }
        }
        if (v.pdfDir) lines.push(`PDF 目录：${v.pdfDir}`)
        if (v.blockAnalysis) lines.push('⛔ 禁止开始财务分析，直至底稿齐套')
        if (v.text && v.year) lines.push(`—— ${v.year} 年报片段（${(v.text || '').length} 字）——`)
        return [{ type: 'text', text: lines.join('\n') }]
      },
    },
    execute: args => handleFilings(dir, args).then(jsonSafe),
  })

  ctx.tools.register({
    name: 'stock_data',
    description:
      '近五年财报数据集：在年报 TXT 底稿就绪后，把利润表/资产负债表/现金流量表关键科目按年份填进来；'
      + ' 读前用 check 看还缺什么。前置：stock_filings prepare。verdict 会检查数据集——没有五年数据就写不了结论。',
    parameters: {
      action: { type: 'string', required: true, enum: ['set', 'get', 'check'], description: 'set=写入/覆盖，get=取回，check=完整性检查' },
      symbol: { type: 'string', required: true, description: '股票代码，如 600519.SH / AAPL.US / TSLA' },
      name: { type: 'string', description: '公司名' },
      sourcedAt: { type: 'string', description: '数据截止（最新报告期或行情日）' },
      dataset: {
        type: 'object',
        description: '数据体：{ years:[...], unit, series:{revenue,netProfit,grossMargin,opCash,capex,receivables,inventory,cash,debt,equity,totalAssets,netMargin,roe,basicEps,dilutedEps,dividend,buyback,equityRaise,pe,pb}, industry:{revenueGrowth,grossMargin,roe,debtRatio}, quarters:{labels,revenue,grossMargin} }。每个 series 数组长度须等于 years，缺值用 null',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        required: ['ok'],
        properties: {
          ok: { type: 'boolean' },
          message: { type: 'string' },
          file: { type: 'string' },
          found: { type: 'boolean' },
          report: { type: 'object', additionalProperties: true },
          dataset: { type: 'object', additionalProperties: true },
        },
      },
      render: (_a, v) => {
        const lines = [v.message || (v.ok ? 'ok' : '未通过')]
        if (v.report) {
          const r = v.report
          if (r.years && r.years.length) lines.push(`年份：${r.years[0]}–${r.years[r.years.length - 1]}（${r.years.length} 年），覆盖 ${Math.round(r.coverage * 100)}%`)
          if (r.present && r.present.length) lines.push(`已有：${r.present.map(k => SERIES_LABEL[k] || k).join('、')}`)
          if (r.problems && r.problems.length) for (const p of r.problems) lines.push('  ! ' + p)
          if (r.missing && r.missing.length) lines.push(`  · 缺：${r.missing.map(m => m.label).join('、')}`)
        }
        return [{ type: 'text', text: lines.join('\n') }]
      },
    },
    execute: args => handleData(dir, args).then(jsonSafe),
  })

  ctx.tools.register({
    name: 'stock_notes',
    description:
      '财报分析笔记（8 章 132 节）当工具用：search 定位到具体章节与原文摘句（结论要引用第几节），'
      + ' toc 看目录，emit 生成可交互 HTML（可带调研对象水印与锚点）。',
    parameters: {
      action: { type: 'string', required: true, enum: ['search', 'toc', 'emit'], description: 'search=检索，toc=目录，emit=生成 HTML' },
      query: { type: 'string', description: 'search：检索词，空格分隔多个词' },
      limit: { type: 'number', description: 'search：返回条数，默认 5' },
      part: { type: 'number', description: 'toc：只看第几部分（1–9）' },
      section: { type: 'number', description: 'emit：打开时定位到第几节' },
      symbol: { type: 'string', description: 'emit：调研对象代码（生成水印与文件名）' },
      name: { type: 'string', description: 'emit：公司名' },
      sourcedAt: { type: 'string', description: 'emit：数据截止' },
      path: { type: 'string', description: 'emit：自定义输出路径' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        required: ['ok'],
        properties: {
          ok: { type: 'boolean' },
          count: { type: 'integer' },
          message: { type: 'string' },
          path: { type: 'string' },
          url: { type: 'string' },
          rows: { type: 'array', items: { type: 'object', additionalProperties: true } },
        },
      },
      render: (_a, v) => {
        const lines = []
        if (v.message) lines.push(v.message)
        for (const r of v.rows || []) {
          if (r.from) lines.push(`第 ${r.part} 部分 ${r.name}：第 ${r.from}–${r.to} 节（${r.sections} 节）`)
          else if (r.excerpt) lines.push(`第 ${r.no} 节 · ${r.title}${r.part ? '（' + r.part + '）' : ''}\n  ${r.excerpt}`)
          else lines.push(`第 ${r.no} 节 · ${r.title}`)
        }
        if (v.url) lines.push(`打开：${v.url}`)
        return [{ type: 'text', text: lines.join('\n') || 'ok' }]
      },
    },
    execute: args => handleNotes(dir, args).then(jsonSafe),
  })

  ctx.tools.register({
    name: 'stock_charts',
    description:
      '把 stock_data 里的近五年数据画成图表概览 HTML（收入/利润/现金流/应收/存货/杠杆/ROE/每股收益/PE/PB/股东回报/季度）。'
      + ' 只画数据支持的图，缺的字段直接省略，不画预估线。',
    parameters: {
      action: { type: 'string', required: true, enum: ['emit', 'preview'], description: 'emit=写文件，preview=只检查能画几张' },
      symbol: { type: 'string', required: true, description: '股票代码' },
      path: { type: 'string', description: '自定义输出路径' },
      force: { type: 'boolean', description: '数据不全也出图（缺失字段会省略）' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        required: ['ok'],
        properties: {
          ok: { type: 'boolean' },
          message: { type: 'string' },
          path: { type: 'string' },
          url: { type: 'string' },
          figures: { type: 'integer' },
          bytes: { type: 'integer' },
          chars: { type: 'integer' },
          report: { type: 'object', additionalProperties: true },
        },
      },
      render: (_a, v) => {
        const lines = [v.message || 'ok']
        if (v.figures != null) lines.push(`图数：${v.figures}`)
        if (v.url) lines.push(`打开：${v.url}`)
        if (v.report && v.report.missing && v.report.missing.length) {
          lines.push('未覆盖：' + v.report.missing.map(m => m.label).join('、'))
        }
        return [{ type: 'text', text: lines.join('\n') }]
      },
    },
    execute: args => handleCharts(dir, args).then(jsonSafe),
  })

  ctx.tools.register({
    name: 'stock_report',
    description:
      '把调研结果做成一份结论报告 HTML（报告头 / 结论带 / 五维打分 / 12 项排雷 / 图表 / 证据链 / 下一步）。'
      + ' 前置条件：数据集已写入并通过 check，且档案里已有 verdict。缺数据的检查项写"无法判断"，不猜。',
    parameters: {
      action: { type: 'string', required: true, enum: ['emit', 'preview'], description: 'emit=写文件，preview=只检查能不能出' },
      symbol: { type: 'string', required: true, description: '股票代码' },
      path: { type: 'string', description: '自定义输出路径' },
      force: { type: 'boolean', description: '数据不全也出（缺的项标无法判断）' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        required: ['ok'],
        properties: {
          ok: { type: 'boolean' },
          message: { type: 'string' },
          path: { type: 'string' },
          url: { type: 'string' },
          bytes: { type: 'integer' },
          figures: { type: 'integer' },
          failed: { type: 'integer' },
          status: { type: 'string' },
          checks: { type: 'array', items: { type: 'object', additionalProperties: true } },
        },
      },
      render: (_a, v) => {
        const lines = [v.message || 'ok']
        if (v.status) lines.push(`结论：${v.status}；异常 ${v.failed == null ? '—' : v.failed} 项`)
        const bad = (v.checks || []).filter(c => c.state === 'bad')
        for (const c of bad) lines.push(`  ! ${c.name}：${c.evidence}`)
        if (v.url) lines.push(`打开：${v.url}`)
        return [{ type: 'text', text: lines.join('\n') }]
      },
    },
    execute: args => handleReport(dir, args).then(jsonSafe),
  })

  ctx.tools.register({
    name: 'stock_insiders',
    description:
      '董事会、高管与大股东行为：增减持、回购注销、回购用于股权激励或员工持股。'
      + ' 按股票写入 insiders/<代码>.json。refresh 拉取公开披露（A 股东财高管/股东/回购，港股披露易公告，美股 SEC Form 4）；'
      + ' get/check 读摘要；add 手工补一条。调研写结论前应先 refresh，持有期出现新记录会记入流水 notice。'
      + ' 这是证据，不是买卖信号。',
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: ['refresh', 'get', 'check', 'add'],
        description: 'refresh=拉取并保存；get/check=读已存摘要与时间线；add=手工补一条',
      },
      symbol: { type: 'string', required: true, description: '股票代码，如 600519.SH / 00700.HK / AAPL.US' },
      force: { type: 'boolean', description: 'refresh：忽略回购方案缓存，重新拉取' },
      event: {
        type: 'object',
        description: 'add：{ date, actor, role, action, shares, amount, price, status, purpose, note }。action 为 buy/sell/buyback_cancel/buyback_incentive/buyback_plan/buyback_other/grant/other',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        required: ['ok'],
        properties: {
          ok: { type: 'boolean' },
          message: { type: 'string' },
          found: { type: 'boolean' },
          ready: { type: 'boolean' },
          summary: { type: 'object', additionalProperties: true },
          events: { type: 'array', items: { type: 'object', additionalProperties: true } },
        },
      },
      render: (_a, v) => {
        const lines = [v.message || 'ok']
        const s = v.summary
        if (s && s.flags && s.flags.length) for (const f of s.flags) lines.push('  · ' + f)
        for (const e of (v.events || []).slice(0, 8)) {
          lines.push(`  ${e.date || '—'} ${e.actor || ''} ${e.actionLabel || e.action}${e.shares != null ? ' ' + e.shares + '股' : ''}${e.price != null ? ' @ ' + e.price : ''}`)
        }
        if (v.sourceErrors && v.sourceErrors.length) lines.push('来源提示：' + v.sourceErrors.slice(0, 3).join('；'))
        return [{ type: 'text', text: lines.join('\n') }]
      },
    },
    execute: args => handleInsiders(dir, args).then(jsonSafe),
  })

  ctx.tools.register({
    name: 'stock_ttm',
    description:
      '独立 TTM 估值模块（与买前调研流水线无关）：自动从东方财富拉取日频 PE(TTM)，'
      + '聚合成周线后按自身均值±1σ画出高估/正常/低估带，并标定各估值带对应股价，生成 HTML 图表。'
      + ` 回溯年数 years 可选，默认 ${TTM_YEARS}，范围 ${TTM_YEARS_MIN}–${TTM_YEARS_MAX}。`
      + ' 每只股票只保留一份 HTML（SYMBOL-ttm.html）。报告页内可改时间范围并手动刷新行情，不要为了换年数或更新行情再写一份新文件。'
      + ' 支持 A 股（.SH/.SZ/.BJ）、港股（.HK）、美股（.US/.NASDAQ 等）。'
      + ' A 股用东财估值日频；港美用日收盘价÷EPS(TTM) 推算。不要求 filings / dataset / verdict。',
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: ['run', 'preview'],
        description: 'run=拉数并写 HTML；preview=拉数算带但不写文件',
      },
      symbol: {
        type: 'string',
        required: true,
        description: '代码，如 600519.SH / 00700.HK / AAPL.US',
      },
      years: {
        type: 'number',
        description: `回溯年数，整数 ${TTM_YEARS_MIN}–${TTM_YEARS_MAX}，默认 ${TTM_YEARS}`,
      },
      force: { type: 'boolean', description: '忽略本地缓存，强制重拉行情' },
      path: { type: 'string', description: '自定义 HTML 输出路径' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        required: ['ok'],
        properties: {
          ok: { type: 'boolean' },
          message: { type: 'string' },
          path: { type: 'string' },
          url: { type: 'string' },
          figures: { type: 'integer' },
          bytes: { type: 'integer' },
          chars: { type: 'integer' },
          stats: { type: 'object', additionalProperties: true },
        },
      },
      render: (_a, v) => {
        const lines = [v.message || 'ok']
        const s = v.stats || {}
        if (s.latest != null) {
          lines.push(
            `近${s.years != null ? s.years : TTM_YEARS}年 · 最新 PE ${s.latest}（${s.latestDate || '—'}）· μ ${s.mean} · σ ${s.std}`
            + ` · 低估 ${s.low} / 高估 ${s.high}`
            + (s.fairPrice != null
              ? ` · 对应股价 低估 ${s.lowPrice} / 正常 ${s.fairPrice} / 高估 ${s.highPrice} ${s.priceUnit || ''}`
              : ''),
          )
        }
        if (v.url) lines.push(`打开：${v.url}`)
        return [{ type: 'text', text: lines.join('\n') }]
      },
    },
    execute: args => handleTtm(dir, args).then(jsonSafe),
  })
}

async function handleTtm(dir, args) {
  // requireTtmSymbol covers A/H/US inference (bare 600519 / 00700 / AAPL).
  const symbol = requireTtmSymbol(args.symbol).symbol
  const years = normalizeTtmYears(args.years)
  return runTtmValuation(dir, {
    symbol,
    years,
    force: !!args.force,
    path: args.path || null,
    action: args.action || 'run',
  })
}

function renderGuidanceStatus(value) {
  const lines = []
  if (value.message) lines.push(value.message)
  if (value.rows) {
    if (!value.rows.length) lines.push('还没有档案。用 stock_os action=init 建立第一份。')
    for (const r of value.rows) {
      const flags = [
        r.filings ? '底稿✓' : '底稿✗',
        r.dataset ? '数据✓' : '数据✗',
        r.verdict || '未出结论',
        r.reviewOverdue ? '复盘逾期' : null,
        r.holding ? `${r.qty} 股` : '空仓',
      ].filter(Boolean)
      lines.push(`${r.symbol} ${r.name || ''} · ${r.stageLabel || r.stage} · ${flags.join(' · ')}`)
    }
    if (value.dir) lines.push(`档案目录：${value.dir}`)
    return [{ type: 'text', text: lines.join('\n') }]
  }
  lines.push(
    `${value.symbol}${value.name ? ' ' + value.name : ''} · ${value.stageLabel || value.stage}`,
  )
  const ready = value.readiness || {}
  lines.push(
    `就绪：底稿${ready.filings ? '✓' : '✗'} 数据${ready.dataset ? '✓' : '✗'} `
    + `结论${ready.verdict ? '✓(' + ready.verdictStatus + ')' : '✗'} `
    + `宪法${ready.constitution ? '✓' : '✗'} 回撤${ready.drawdownPlan ? '✓' : '✗'}`
    + (ready.reviewOverdue ? ' 复盘逾期!' : ''),
  )
  for (const b of value.blockers || []) lines.push('  ! ' + b.message)
  if (value.next && value.next.title) {
    lines.push(`下一步：${value.next.title}`)
    if (value.next.why) lines.push(`  ${value.next.why}`)
  }
  return [{ type: 'text', text: lines.join('\n') }]
}

function renderGuidanceNext(value) {
  const lines = []
  const n = value.next || {}
  lines.push(`${value.symbol}${value.name ? ' ' + value.name : ''} · ${value.stageLabel || value.stage}`)
  lines.push(`▶ ${n.title || '—'}`)
  if (n.why) lines.push(n.why)
  if (n.playbook) lines.push(`手册：stock_playbook stage=${n.playbook}`)
  if (n.suggestedCalls && n.suggestedCalls.length) {
    lines.push('建议调用：')
    for (const c of n.suggestedCalls) {
      const args = Object.entries(c.args || {})
        .map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`)
        .join(' ')
      lines.push(`  · ${c.tool} ${args}`)
    }
  }
  for (const b of value.blockers || []) lines.push('  ! ' + b.message)
  if (value.guardsHint) lines.push(value.guardsHint)
  if (n.chatPrompt) lines.push(`对话提示：${n.chatPrompt}`)
  return [{ type: 'text', text: lines.join('\n') }]
}

function registerOrchestrationTools(ctx, dir) {
  ctx.tools.register({
    name: 'stock_status',
    description:
      '投资账本导航（只读）：看一只股票现在在哪一阶段、数据/结论/宪法是否就绪、有哪些硬拦。'
      + ' 不传 symbol 则列出全部档案摘要。涉及个股时优先先调这个（或已知代码时调 stock_next）。',
    parameters: {
      symbol: { type: 'string', description: '股票代码；省略则列出全部档案的阶段与就绪摘要' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        required: ['ok'],
        properties: {
          ok: { type: 'boolean' },
          message: { type: 'string' },
          rows: { type: 'array', items: { type: 'object', additionalProperties: true } },
          stage: { type: 'string' },
          stageLabel: { type: 'string' },
          readiness: { type: 'object', additionalProperties: true },
          blockers: { type: 'array', items: { type: 'object', additionalProperties: true } },
          next: { type: 'object', additionalProperties: true },
        },
      },
      render: (_a, v) => renderGuidanceStatus(v),
    },
    async execute(args) {
      if (!args.symbol) {
        let files = []
        try {
          files = (await fs.readdir(dir)).filter(f => f.endsWith('.json'))
        } catch (error) {
          if (!error || error.code !== 'ENOENT') throw error
        }
        const rows = []
        for (const f of files) {
          const d = await readJson(path.join(dir, f), undefined)
          if (!d || !d.symbol) continue
          const report = await datasetReportFor(dir, d.symbol)
          const filingsReport = await checkFilings(dir, d.symbol, { name: d.name })
          rows.push(summariseStatusRow(d, report, { filingsReport }))
        }
        rows.sort((a, b) => String(a.updatedAt || '').localeCompare(String(b.updatedAt || '')))
        return jsonSafe({
          ok: true,
          dir,
          count: rows.length,
          rows,
          message: rows.length
            ? `共 ${rows.length} 份档案。下一步用 stock_next symbol=代码 看该做什么。`
            : '还没有档案。用 stock_os action=init 建立第一份。',
        })
      }
      const bundle = await resolveGuidance(dir, args.symbol, { mode: 'next' })
      return jsonSafe(bundle)
    },
  })

  ctx.tools.register({
    name: 'stock_next',
    description:
      '投资账本导航（只读）：给定股票代码，返回唯一主路径——该读哪本手册、建议调用哪些工具、面板可塞进对话的 chatPrompt。'
      + ' 写操作仍用 stock_os / stock_data 等；本工具不改档案。',
    parameters: {
      symbol: { type: 'string', required: true, description: '股票代码' },
      price: { type: 'number', description: '可选现价；持有期会附上先跑 guards 的提示' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        required: ['ok'],
        properties: {
          ok: { type: 'boolean' },
          stage: { type: 'string' },
          stageLabel: { type: 'string' },
          next: { type: 'object', additionalProperties: true },
          blockers: { type: 'array', items: { type: 'object', additionalProperties: true } },
          nextActions: { type: 'array', items: { type: 'string' } },
          chatPrompt: { type: 'string' },
        },
      },
      render: (_a, v) => renderGuidanceNext(v),
    },
    async execute(args) {
      const bundle = await resolveGuidance(dir, args.symbol, {
        mode: 'next',
        price: args.price,
      })
      if (bundle.next && bundle.next.chatPrompt) {
        bundle.chatPrompt = bundle.next.chatPrompt
      }
      return jsonSafe(bundle)
    },
  })
}

export function registerTools(ctx, config = {}) {
  const dir = dataDir(config)

  registerOrchestrationTools(ctx, dir)
  registerResearchTools(ctx, dir)

  ctx.tools.register({
    name: 'stock_os',
    description:
      '投资决策账本：每只股票一份档案，记录买前结论、策略宪法、仓位与每笔动作。'
      + ' 它不预测股价；它保证"先有规则再动手、每个动作留痕、规则不能被事后悄悄改掉"。',
    parameters: {
      action: ACTION_SCHEMA,
      symbol: { type: 'string', description: '股票代码，如 600519.SH / 00700.HK / AAPL.US / TSLA' },
      name: { type: 'string', description: 'init 时的公司名' },
      capital: { type: 'number', description: 'init 时的账户总资金，用于仓位上限校验' },
      note: { type: 'string', description: 'init 时的备注' },
      status: { type: 'string', enum: VERDICTS, description: 'verdict：pass/watch/fail/suspect/na' },
      summary: { type: 'string', description: 'verdict 时的一句话结论' },
      hardStops: { type: 'array', items: { type: 'string' }, description: 'verdict：触发的硬性排除条件' },
      anomalies: { type: 'array', items: { type: 'string' }, description: 'verdict：未排除但需跟踪的异常' },
      sourcedAt: { type: 'string', description: 'verdict：数据截止日（财报期/行情日期）' },
      constitution: { type: 'object', description: 'constitution：策略宪法，必填 maxPositionPct/tranches/firstTranchePct/stopLossPct/maxDrawdownPct/takeProfitPct/addRules/reduceRules/exitSignals/invalidations/reviewCadenceDays' },
      drawdownPlan: { type: 'string', description: 'plan：回撤预案（跌多少算错、那时怎么办）' },
      reviewDueAt: { type: 'string', description: 'plan：下次复盘日期 ISO' },
      missingData: { type: 'array', items: { type: 'string' }, description: 'plan：缺哪些数据、缺了怎么降级' },
      to: { type: 'string', enum: STAGES, description: 'stage：目标阶段' },
      reason: { type: 'string', description: 'stage/trade：理由。trade 必填，写未来可验证的那一句' },
      trade: { type: 'string', enum: TRADE_ACTIONS, description: 'trade：open/add/reduce/close' },
      qty: { type: 'number', description: 'trade：股数' },
      price: { type: 'number', description: 'trade：成交价；guards 时传当前价' },
      triggerId: { type: 'string', description: 'trade：触发的规则编号（如 stop-loss、exit-3）' },
      force: { type: 'boolean', description: 'trade：跳过规则检查（必须同时给 overrideReason）；verdict：没有五年数据也写入（留痕）' },
      overrideReason: { type: 'string', description: 'trade/verdict：为什么值得破例' },
      snapshot: { type: 'object', description: 'trade：动作当时的估值与关键指标快照' },
      text: { type: 'string', description: 'journal：这一条要记什么' },
      kind: { type: 'string', description: 'journal：记录类型，如 review/notice/error' },
      data: { type: 'object', description: 'journal：附带结构化数据' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        required: ['ok'],
        properties: {
          ok: { type: 'boolean' },
          message: { type: 'string' },
          blocked: { type: 'boolean' },
          violations: { type: 'array', items: { type: 'string' } },
          dossier: { type: 'object', additionalProperties: true },
          rows: { type: 'array', items: { type: 'object', additionalProperties: true } },
          count: { type: 'integer' },
          nextActions: { type: 'array', items: { type: 'string' } },
        },
      },
      render: (_args, value) => {
        const lines = []
        if (value.message) lines.push(value.message)
        if (value.dossier) {
          const d = value.dossier
          lines.push(`${d.symbol}${d.name ? ' ' + d.name : ''} · 阶段 ${d.stage} · 结论 ${d.verdict || '未出'} · 持仓 ${d.qty} 股 @ ${d.avgCost}`)
        }
        if (value.rows) {
          if (value.rows.length === 0) lines.push('还没有档案')
          for (const r of value.rows) lines.push(`${r.symbol} ${r.name || ''} · ${r.stage} · ${r.verdict || '-'} · ${r.qty ? r.qty + ' 股' : '空仓'}`)
        }
        if (value.dir) lines.push(`档案目录：${value.dir}`)
        if (value.violations && value.violations.length) {
          lines.push('规则检查：')
          for (const v of value.violations) lines.push('  ! ' + v)
        }
        if (value.nextActions && value.nextActions.length) {
          lines.push('下一步：')
          for (const n of value.nextActions) lines.push('  - ' + n)
        }
        return [{ type: 'text', text: lines.join('\n') || 'ok' }]
      },
    },
    async execute(args, exec) {
      const sessionId = exec && exec.agent && exec.agent.session ? exec.agent.session.id : undefined
      return jsonSafe(await handle(args.action, args, dir, { sessionId }))
    },
  })

  ctx.tools.register({
    name: 'stock_playbook',
    description: '读取某一阶段的操作手册（八步能力拆分：调研/宪法/建仓/加仓/持有/减仓/清仓/复盘）。先读手册再动手。',
    parameters: {
      stage: {
        type: 'string',
        required: true,
        enum: ['conductor', 'research', 'plan', 'entry', 'add', 'hold', 'reduce', 'exit', 'review'],
        description: 'conductor=总纲与路由，其余对应八步中的一步',
      },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, required: ['text'], properties: { text: { type: 'string' } } },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    async execute(args) {
      const file = path.join(HERE, 'playbooks', args.stage + '.md')
      try {
        return { text: await fs.readFile(file, 'utf8') }
      } catch {
        throw new Error(`没有 ${args.stage} 的手册`)
      }
    },
  })

  try {
    ctx.systemPrompt && ctx.systemPrompt.section({
      name: 'tool:stock-os',
      order: 900,
      text: '涉及个股买卖、持仓管理、交易记录时：先 stock_status（或已知代码则 stock_next）看阶段与就绪度，'
        + '再按返回的 playbook / suggestedCalls 执行；写操作仍用 stock_os / stock_filings / stock_data / stock_notes / stock_charts / stock_report / stock_insiders。'
        + ' 买前调研硬顺序：stock_filings prepare（近五年年报 TXT；A/H/美自动下载）→ 从 TXT 填 stock_data 且 check 通过 → stock_insiders refresh（董事会/高管增减持与回购用途）→ stock_notes → stock_charts（可选）→ stock_os verdict（写入后自动生成结论报告 HTML）。'
        + ' 年报底稿凑不齐则停止分析，告知用户把文字型完整年报放到 filings/<代码>/pdf/ 并命名 YYYY_公司_年报.pdf（或 .html），再 prepare；不得跳过。'
        + ' "无法判断"就写无法判断，不要用行业均值或上年外推。'
        + ` 独立 TTM 估值带用 stock_ttm（A/H/美周频 PE±1σ 及对应股价 HTML；years 默认 ${TTM_YEARS}，范围 ${TTM_YEARS_MIN}–${TTM_YEARS_MAX}），与买前调研流水线无关，不要为此去跑 filings/dataset/verdict。`
        + ' 本工具不预测涨跌；任何买卖判断都要落到规则条文与流水上。',
    })
  } catch {
    // A profile without the system-prompt service still gets both tools.
  }
}

export function registerWorkbench(ctx, config = {}) {
  const dir = dataDir(config)
  return registerApi(ctx, {
    dir,
    handle,
    resolveGuidance,
    playbooksDir: path.join(HERE, 'playbooks'),
    labDir: path.join(HERE, 'lab'),
    reportsDir: reportsDir(dir),
    handleInsiders,
  })
}

export function apply(ctx, config = {}) {
  registerWorkbench(ctx, config)
  registerTools(ctx, config)
}
