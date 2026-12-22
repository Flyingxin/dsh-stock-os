/**
 * Panel data plane for the stock-os Client page.
 * Prefix: /stock-os
 *   GET  /api/health
 *   GET  /api/list
 *   GET  /api/dossier?symbol=
 *   GET  /api/status?symbol=
 *   GET  /api/next?symbol=&price=
 *   GET  /api/journal?symbol=&limit=   → { rows, tree }  tree = group by symbol (compat flat jsonl)
 *   GET  /api/playbooks
 *   GET  /api/playbook?stage=
 *   GET  /api/guards?symbol=&price=
 *   GET  /api/data?symbol=
 *   GET  /api/insiders?symbol=
 *   GET  /api/insiders/study?symbol=   price对照、相关系数与三张图的数据
 *   POST /api/insiders/refresh   { symbol, force? }
 *   GET  /api/backup/export      zip of the local data directory
 *   POST /api/backup/import      zip body, merge into the local data directory
 *   GET  /api/notes/toc?part=
 *   GET  /api/notes/search?q=&limit=
 *   POST /api/init
 *   POST /api/journal
 *   POST /api/journal/delete   { id }  remove one timeline entry (not the dossier)
 *   POST /api/charts
 *   POST /api/ttm                 { symbol, years?, force?, action?: run|preview|live }
 *   GET  /api/ttm/history?symbol=&limit=
 *   POST /api/ttm/history/delete   { file|id }
 *   GET  /api/portfolio           ?date=YYYY-MM-DD optional history day
 *   POST /api/portfolio           { currency?, items[] }  saves current + today's history
 *   GET  /api/portfolio/history   list saved dates
 *   GET  /api/portfolio/export    ?from=&to= CSV (range adds 日期 column)
 *   POST /api/portfolio/import
 *   GET  /  or /fin-notes.html   static lab pages (财报笔记等)
 *   GET  /value-learn.html       慢慢学
 *   GET  /policy-calendar.html   政策日历
 *   GET  /macro/forecast-charts.html  宏观图表页
 *   GET  /macro/treasury-issuance.html  美债新发/到期
 *   POST /api/macro/refresh      拉取宏观接口并重建 payload
 *   GET  /api/macro/payload      当前宏观 payload
 *   POST /api/macro/treasury/refresh  拉取美债发行/兑付
 *   GET  /api/macro/treasury/payload  美债发行/兑付 payload
 *   GET  /api/policy/payload     政策日历本地快照
 *   POST /api/policy/payload     整份保存（导入 / 迁移浏览器缓存）
 *   POST /api/policy/reset       删除本地快照，回到内置数据
 *   POST /api/policy/refresh     抓取 gov.cn 并合并写入
 *   GET  /reports/<file>         generated notes / chart pages
 */
import { createReadStream, existsSync, realpathSync, statSync } from 'node:fs'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { readMacroPayload, refreshMacro } from './macro.js'
import { readTreasuryPayload, refreshTreasury } from './treasury.js'
import { readPolicyPayload, refreshPolicy, resetPolicyPayload, savePolicyPayload } from './policy.js'
import { checkDataset, readDataset } from './dataset.js'
import { publicSnapshot, readInsiders, refreshInsiders } from './insiders.js'
import { studyInsiders } from './insider-study.js'
import { exportBackupZip, importBackupZip } from './backup.js'
import { emit as emitNotes, loadIndex, parts as noteParts, search as searchNotes } from './notes.js'
import { buildChartsHtml } from './charts.js'
import { STAGE_PROMPTS, USAGE_HINT } from './prompts.js'
import { normalizeTtmYears } from './market.js'
import { listTtmHistory, removeTtmHistory, runTtmValuation } from './ttm.js'
import {
  PORTFOLIO_TAXONOMY,
  buildPortfolioChatPrompt,
  exportPortfolioCsv,
  listPortfolioHistoryDates,
  loadPortfolio,
  loadPortfolioHistory,
  parsePortfolioImport,
  savePortfolio,
  summarizePortfolio,
} from './portfolio.js'

const BASE = '/stock-os'
const PLAYBOOK_STAGES = [
  'conductor', 'research', 'plan', 'entry', 'add', 'hold', 'reduce', 'exit', 'review',
]
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.woff2': 'font/woff2',
}

function json(res, status, value) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(JSON.stringify(value))
}

function requestRejection(ctx, req) {
  const connection = ctx.get && ctx.get('connection')
  if (typeof connection?.requestRejection !== 'function') return false
  return connection.requestRejection({ headers: req.headers })
}

function readBinaryBody(req, max = 512 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const origin = req.headers.origin
    if (req.method !== 'POST') return reject(Object.assign(new Error('method'), { status: 405 }))
    if (origin && origin.replace(/^https?:\/\//, '') !== req.headers.host) {
      return reject(Object.assign(new Error('origin'), { status: 403 }))
    }
    let size = 0
    const chunks = []
    req.on('data', (c) => {
      size += c.length
      if (size > max) {
        req.destroy()
        reject(Object.assign(new Error('压缩包超过 512MB'), { status: 413 }))
      } else chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

function readJsonBody(req, max = 16 * 1024) {
  return new Promise((resolve, reject) => {
    const origin = req.headers.origin
    if (req.method !== 'POST') return reject(Object.assign(new Error('method'), { status: 405 }))
    if (!/^application\/json\b/.test(req.headers['content-type'] || '')) {
      return reject(Object.assign(new Error('type'), { status: 415 }))
    }
    if (origin && origin.replace(/^https?:\/\//, '') !== req.headers.host) {
      return reject(Object.assign(new Error('origin'), { status: 403 }))
    }
    let size = 0
    const chunks = []
    req.on('data', (c) => {
      size += c.length
      if (size > max) req.destroy()
      else chunks.push(c)
    })
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'))
      } catch (error) {
        reject(Object.assign(error, { status: 400 }))
      }
    })
    req.on('error', reject)
  })
}

async function readJournal(dir, { symbol = null, limit = 80 } = {}) {
  const file = path.join(dir, 'journal.jsonl')
  let text = ''
  try {
    text = await fs.readFile(file, 'utf8')
  } catch (error) {
    if (error && error.code === 'ENOENT') return []
    throw error
  }
  const want = symbol ? String(symbol).toUpperCase() : null
  const rows = []
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line.trim()) continue
    try {
      const row = JSON.parse(line)
      const rowSymbol = row.symbol != null && String(row.symbol).trim()
        ? String(row.symbol).toUpperCase()
        : ''
      if (want && rowSymbol !== want) continue
      rows.push({ ...row, id: String(i) })
    } catch {
      // skip broken lines
    }
  }
  return rows.slice(-Math.max(1, Math.min(500, Number(limit) || 80))).reverse()
}

/** Remove one journal.jsonl line by id (= original line index). Does not touch dossiers. */
async function deleteJournalEntry(dir, id) {
  const lineIndex = Number(id)
  if (!Number.isInteger(lineIndex) || lineIndex < 0) {
    const err = new Error('缺少有效的流水 id')
    err.status = 400
    throw err
  }
  const file = path.join(dir, 'journal.jsonl')
  let text = ''
  try {
    text = await fs.readFile(file, 'utf8')
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      const err = new Error('没有流水可删')
      err.status = 404
      throw err
    }
    throw error
  }
  const lines = text.split('\n')
  if (lineIndex >= lines.length || !String(lines[lineIndex] || '').trim()) {
    const err = new Error('流水条目不存在或已删除')
    err.status = 404
    throw err
  }
  try {
    JSON.parse(lines[lineIndex])
  } catch {
    const err = new Error('流水条目损坏，无法删除')
    err.status = 400
    throw err
  }
  lines.splice(lineIndex, 1)
  while (lines.length && lines[lines.length - 1] === '') lines.pop()
  const next = lines.length ? lines.join('\n') + '\n' : ''
  const tmp = file + '.tmp'
  await fs.writeFile(tmp, next, 'utf8')
  await fs.rename(tmp, file)
  return { ok: true, deleted: String(lineIndex) }
}

/** Flat journal rows → tree groups by symbol (newest first). Compatible with old jsonl. */
function buildJournalTree(rows) {
  const groups = new Map()
  for (const row of rows || []) {
    const raw = row && row.symbol != null ? String(row.symbol).trim() : ''
    const symbol = raw ? raw.toUpperCase() : ''
    const key = symbol || '__unbound__'
    let group = groups.get(key)
    if (!group) {
      group = {
        key,
        symbol: symbol || null,
        label: symbol || '未绑定标的',
        entries: [],
        latestTs: '',
        count: 0,
      }
      groups.set(key, group)
    }
    group.entries.push(row)
    const ts = row && row.ts ? String(row.ts) : ''
    if (ts && (!group.latestTs || ts > group.latestTs)) group.latestTs = ts
  }
  for (const group of groups.values()) {
    group.entries.sort((a, b) => String(b.ts || '').localeCompare(String(a.ts || '')))
    group.count = group.entries.length
  }
  return Array.from(groups.values()).sort((a, b) => {
    if (a.key === '__unbound__') return 1
    if (b.key === '__unbound__') return -1
    return String(b.latestTs || '').localeCompare(String(a.latestTs || ''))
  })
}

async function listPlaybooks(playbooksDir) {
  const out = []
  for (const stage of PLAYBOOK_STAGES) {
    const file = path.join(playbooksDir, stage + '.md')
    try {
      const text = await fs.readFile(file, 'utf8')
      const title = (text.match(/^#\s+(.+)$/m) || [])[1] || stage
      out.push({ stage, title, chars: text.length })
    } catch {
      // missing stage file
    }
  }
  return out
}

/** Only serve files under labDir; reject .. and dotted segments. */
function safeLabFile(labDir, rel) {
  if (!labDir) return null
  const parts = String(rel || '').replace(/^\/+/, '').split(/[/\\]/)
  if (!parts.length || parts.some((p) => !p || p.startsWith('.'))) return null
  let base
  try { base = realpathSync(labDir) } catch { return null }
  const file = path.normalize(path.join(base, ...parts))
  const under = (child, root) => {
    const a = child.toLowerCase()
    const b = root.toLowerCase()
    return a === b || a.startsWith(b.endsWith(path.sep) ? b : b + path.sep)
  }
  if (!under(file, base)) return null
  if (!existsSync(file)) return null
  const real = realpathSync(file)
  if (!under(real, base) || !statSync(real).isFile()) return null
  return real
}

function serveFile(req, res, file) {
  const ext = path.extname(file).toLowerCase()
  res.writeHead(200, {
    'content-type': MIME[ext] || 'application/octet-stream',
    'content-length': statSync(file).size,
    'cache-control': 'no-cache',
  })
  if (req.method === 'HEAD') return res.end()
  createReadStream(file).pipe(res)
}

/** webServer may pass either `/stock-os/...` or already-stripped `/...`. */
function routeFromReq(reqUrl) {
  const url = new URL(reqUrl, 'http://x')
  let pathname = decodeURIComponent(url.pathname || '/')
  if (pathname === BASE || pathname.startsWith(BASE + '/')) {
    pathname = pathname.slice(BASE.length) || '/'
  }
  if (!pathname.startsWith('/')) pathname = '/' + pathname
  return { url, route: pathname }
}

export function registerApi(ctx, { dir, handle, handleInsiders, resolveGuidance, playbooksDir, labDir, reportsDir, notesFile }) {
  const NOTES = notesFile || (labDir ? path.join(labDir, 'fin-notes.html') : null)
  // webServer.register() 只返回解绑函数，不自动挂到插件生命周期上。
  // 交给 ctx.effect 才能保证插件卸载时路由被摘掉；否则重载会撞
  // "webserver: duplicate prefix route"，插件永久变成“只能重启才能重载”。
  const register = () => ctx.webServer.register({
    kind: 'prefix',
    path: BASE,
    async handler(req, res) {
      try {
        const rejection = requestRejection(ctx, req)
        if (typeof rejection === 'number') return json(res, rejection, { error: '未授权' })

        const { url, route } = routeFromReq(req.url)

        if (route === '/api/health' && req.method === 'GET') {
          return json(res, 200, { ok: true, dir })
        }

        if (route === '/api/list' && req.method === 'GET') {
          const result = await handle('list', {}, dir)
          const rows = result.rows || []
          const holding = rows.filter((r) => r.qty > 0).length
          const byStage = {}
          for (const r of rows) byStage[r.stage] = (byStage[r.stage] || 0) + 1
          return json(res, 200, {
            ok: true,
            dir: result.dir,
            count: result.count,
            rows,
            stats: { holding, byStage },
          })
        }

        if (route === '/api/dossier' && req.method === 'GET') {
          const symbol = url.searchParams.get('symbol') || ''
          if (!symbol) return json(res, 400, { error: '缺少 symbol' })
          try {
            const result = await handle('get', { symbol }, dir)
            return json(res, 200, result)
          } catch (error) {
            return json(res, 404, { error: error.message })
          }
        }

        if (route === '/api/status' && req.method === 'GET') {
          const symbol = url.searchParams.get('symbol') || ''
          if (!symbol) return json(res, 400, { error: '缺少 symbol' })
          if (typeof resolveGuidance !== 'function') {
            return json(res, 503, { error: 'guidance 未绑定' })
          }
          try {
            const result = await resolveGuidance(dir, symbol, { mode: 'status' })
            return json(res, 200, result)
          } catch (error) {
            return json(res, 404, { error: error.message })
          }
        }

        if (route === '/api/next' && req.method === 'GET') {
          const symbol = url.searchParams.get('symbol') || ''
          const price = url.searchParams.get('price')
          if (!symbol) return json(res, 400, { error: '缺少 symbol' })
          if (typeof resolveGuidance !== 'function') {
            return json(res, 503, { error: 'guidance 未绑定' })
          }
          try {
            const result = await resolveGuidance(dir, symbol, {
              mode: 'next',
              price: price == null || price === '' ? undefined : Number(price),
            })
            if (result.next && result.next.chatPrompt) {
              result.chatPrompt = result.next.chatPrompt
            }
            return json(res, 200, result)
          } catch (error) {
            return json(res, 404, { error: error.message })
          }
        }

        if (route === '/api/journal' && req.method === 'GET') {
          const symbol = url.searchParams.get('symbol')
          const limit = url.searchParams.get('limit')
          const rows = await readJournal(dir, {
            symbol: symbol ? String(symbol).toUpperCase() : null,
            limit,
          })
          const tree = buildJournalTree(rows)
          return json(res, 200, { ok: true, count: rows.length, rows, tree })
        }

        if (route === '/api/playbooks' && req.method === 'GET') {
          return json(res, 200, { ok: true, stages: await listPlaybooks(playbooksDir) })
        }

        if (route === '/api/playbook' && req.method === 'GET') {
          const stage = url.searchParams.get('stage') || ''
          if (!PLAYBOOK_STAGES.includes(stage)) {
            return json(res, 400, { error: `stage 只能是 ${PLAYBOOK_STAGES.join(' / ')}` })
          }
          try {
            const text = await fs.readFile(path.join(playbooksDir, stage + '.md'), 'utf8')
            return json(res, 200, { ok: true, stage, text })
          } catch {
            return json(res, 404, { error: `没有 ${stage} 的手册` })
          }
        }

        if (route === '/api/guards' && req.method === 'GET') {
          const symbol = url.searchParams.get('symbol') || ''
          const price = url.searchParams.get('price')
          if (!symbol) return json(res, 400, { error: '缺少 symbol' })
          try {
            const result = await handle('guards', {
              symbol,
              price: price == null || price === '' ? undefined : Number(price),
            }, dir)
            return json(res, 200, result)
          } catch (error) {
            return json(res, 404, { error: error.message })
          }
        }

        if (route === '/api/init' && req.method === 'POST') {
          try {
            const body = await readJsonBody(req)
            const result = await handle('init', body, dir)
            return json(res, 200, result)
          } catch (error) {
            return json(res, error.status || 400, { ok: false, error: error.message })
          }
        }

        if (route === '/api/journal' && req.method === 'POST') {
          try {
            const body = await readJsonBody(req)
            const result = await handle('journal', body, dir)
            return json(res, 200, result)
          } catch (error) {
            return json(res, error.status || 400, { ok: false, error: error.message })
          }
        }

        if (route === '/api/journal/delete' && req.method === 'POST') {
          try {
            const body = await readJsonBody(req)
            const result = await deleteJournalEntry(dir, body.id)
            return json(res, 200, result)
          } catch (error) {
            return json(res, error.status || 400, { ok: false, error: error.message })
          }
        }

        if (route === '/api/backup/export' && req.method === 'GET') {
          try {
            const packed = await exportBackupZip(dir)
            res.writeHead(200, {
              'content-type': 'application/zip',
              'content-length': packed.zip.length,
              'content-disposition': `attachment; filename="${packed.filename}"`,
              'cache-control': 'no-store',
              'x-stock-os-files': String(packed.files),
            })
            return res.end(packed.zip)
          } catch (error) {
            return json(res, 400, { ok: false, error: error.message })
          }
        }

        if (route === '/api/backup/import' && req.method === 'POST') {
          try {
            const body = await readBinaryBody(req)
            const result = await importBackupZip(dir, body)
            return json(res, 200, result)
          } catch (error) {
            return json(res, error.status || 400, { ok: false, error: error.message })
          }
        }

        if (route === '/api/insiders/study' && req.method === 'GET') {
          const symbol = (url.searchParams.get('symbol') || '').toUpperCase()
          if (!symbol) return json(res, 400, { error: '缺少 symbol' })
          try {
            return json(res, 200, await studyInsiders(dir, symbol))
          } catch (error) {
            return json(res, 400, { ok: false, error: error.message })
          }
        }

        if (route === '/api/insiders' && req.method === 'GET') {
          const symbol = (url.searchParams.get('symbol') || '').toUpperCase()
          if (!symbol) return json(res, 400, { error: '缺少 symbol' })
          try {
            if (typeof handleInsiders === 'function') {
              const result = await handleInsiders(dir, { action: 'get', symbol })
              return json(res, 200, result)
            }
            const record = await readInsiders(dir, symbol)
            return json(res, 200, { ok: true, ...publicSnapshot(record) })
          } catch (error) {
            return json(res, 400, { ok: false, error: error.message })
          }
        }

        if (route === '/api/insiders/refresh' && req.method === 'POST') {
          try {
            const body = await readJsonBody(req)
            if (typeof handleInsiders === 'function') {
              const result = await handleInsiders(dir, { action: 'refresh', symbol: body.symbol, force: body.force })
              return json(res, 200, result)
            }
            const result = await refreshInsiders(dir, String(body.symbol || '').toUpperCase(), { force: Boolean(body.force) })
            return json(res, 200, { ok: true, ...result.snapshot })
          } catch (error) {
            return json(res, 400, { ok: false, error: error.message })
          }
        }

        if (route === '/api/data' && req.method === 'GET') {
          const symbol = (url.searchParams.get('symbol') || '').toUpperCase()
          if (!symbol) return json(res, 400, { error: '缺少 symbol' })
          const dataset = await readDataset(dir, symbol)
          if (!dataset) return json(res, 200, { ok: false, found: false, symbol })
          const report = checkDataset(dataset)
          const full = url.searchParams.get('full') === '1'
          return json(res, 200, { ok: report.ok, found: true, report, dataset: full ? dataset : undefined })
        }

        if (route === '/api/notes/toc' && req.method === 'GET') {
          if (!NOTES) return json(res, 503, { error: '笔记未绑定' })
          const index = await loadIndex(NOTES)
          const part = url.searchParams.get('part')
          const parts = noteParts(index)
          if (part) {
            const hit = parts.find(p => String(p.part) === String(part))
            if (!hit) return json(res, 404, { error: `没有第 ${part} 部分` })
            return json(res, 200, { ok: true, part: hit.part, name: hit.name, rows: hit.sections })
          }
          return json(res, 200, {
            ok: true,
            count: index.sections.length,
            rows: parts.map(p => ({
              part: p.part, name: p.name,
              from: p.sections[0].no, to: p.sections[p.sections.length - 1].no,
              sections: p.sections.length,
            })),
          })
        }

        if (route === '/api/notes/search' && req.method === 'GET') {
          if (!NOTES) return json(res, 503, { error: '笔记未绑定' })
          const q = url.searchParams.get('q') || url.searchParams.get('query') || ''
          if (!q.trim()) return json(res, 400, { error: '缺少 q' })
          const index = await loadIndex(NOTES)
          const rows = searchNotes(index, q, Number(url.searchParams.get('limit')) || 5)
          return json(res, 200, { ok: true, count: rows.length, rows })
        }

        if (route === '/api/charts' && req.method === 'POST') {
          try {
            const body = await readJsonBody(req)
            const symbol = String(body.symbol || '').toUpperCase()
            if (!symbol) return json(res, 400, { error: '缺少 symbol' })
            const dataset = await readDataset(dir, symbol)
            if (!dataset) return json(res, 404, { error: `${symbol} 没有近五年数据` })
            const report = checkDataset(dataset)
            if (!report.ok && !body.force) {
              return json(res, 409, { ok: false, error: '数据不完整', report })
            }
            const html = buildChartsHtml(dataset)
            const target = path.join(reportsDir, `${symbol}-charts.html`)
            await fs.mkdir(reportsDir, { recursive: true })
            await fs.writeFile(target, html, 'utf8')
            return json(res, 200, {
              ok: true,
              figures: (html.match(/class="chart"/g) || []).length,
              url: `/stock-os/reports/${symbol}-charts.html`,
              report,
            })
          } catch (error) {
            return json(res, error.status || 400, { ok: false, error: error.message })
          }
        }

        if (route === '/api/ttm/history' && req.method === 'GET') {
          try {
            const symbol = url.searchParams.get('symbol')
            const limit = url.searchParams.get('limit')
            const result = await listTtmHistory(dir, {
              symbol: symbol || null,
              limit: limit == null || limit === '' ? 50 : Number(limit),
            })
            return json(res, 200, result)
          } catch (error) {
            return json(res, error.status || 400, { ok: false, error: error.message })
          }
        }

        if (route === '/api/ttm/history/delete' && req.method === 'POST') {
          try {
            const body = await readJsonBody(req)
            const result = await removeTtmHistory(dir, {
              id: body.id || null,
              file: body.file || null,
            })
            return json(res, 200, result)
          } catch (error) {
            return json(res, error.status || 400, { ok: false, error: error.message })
          }
        }

        if (route === '/api/ttm' && req.method === 'POST') {
          try {
            const body = await readJsonBody(req)
            const symbol = String(body.symbol || '').trim().toUpperCase()
            if (!symbol) return json(res, 400, { ok: false, error: '缺少 symbol' })
            const action = body.action === 'preview'
              ? 'preview'
              : body.action === 'live'
                ? 'live'
                : 'run'
            const result = await runTtmValuation(dir, {
              symbol,
              years: normalizeTtmYears(body.years),
              force: !!body.force,
              path: body.path || null,
              action,
            })
            return json(res, 200, result)
          } catch (error) {
            return json(res, error.status || 400, { ok: false, error: error.message })
          }
        }

        if (route === '/api/report' && req.method === 'POST') {
          try {
            const body = await readJsonBody(req)
            const result = await handle('report', body, dir)
            return json(res, 200, result)
          } catch (error) {
            return json(res, error.status || 400, { ok: false, error: error.message })
          }
        }

        if (route === '/api/delete' && req.method === 'POST') {
          try {
            const body = await readJsonBody(req)
            const result = await handle('delete', body, dir)
            return json(res, 200, result)
          } catch (error) {
            return json(res, error.status || 400, { ok: false, error: error.message })
          }
        }

        if (route === '/api/prompts' && req.method === 'GET') {
          return json(res, 200, { ok: true, stages: STAGE_PROMPTS, hint: USAGE_HINT })
        }

        if (route === '/api/portfolio' && req.method === 'GET') {
          try {
            const date = url.searchParams.get('date')
            const historyDates = await listPortfolioHistoryDates(dir)
            const portfolio = date
              ? await loadPortfolioHistory(dir, date)
              : await loadPortfolio(dir)
            return json(res, 200, {
              ok: true,
              portfolio,
              summary: summarizePortfolio(portfolio),
              taxonomy: PORTFOLIO_TAXONOMY,
              chatPrompt: buildPortfolioChatPrompt(portfolio),
              historyDates,
              viewingDate: date || null,
            })
          } catch (error) {
            return json(res, error.status || 500, { ok: false, error: error.message })
          }
        }

        if (route === '/api/portfolio/history' && req.method === 'GET') {
          try {
            const date = url.searchParams.get('date')
            if (date) {
              const portfolio = await loadPortfolioHistory(dir, date)
              return json(res, 200, {
                ok: true,
                portfolio,
                summary: summarizePortfolio(portfolio),
                date,
              })
            }
            const dates = await listPortfolioHistoryDates(dir)
            return json(res, 200, { ok: true, dates, count: dates.length })
          } catch (error) {
            return json(res, error.status || 500, { ok: false, error: error.message })
          }
        }

        if (route === '/api/portfolio' && req.method === 'POST') {
          try {
            const body = await readJsonBody(req, 256 * 1024)
            const portfolio = await savePortfolio(dir, {
              currency: body.currency,
              items: body.items,
            })
            const historyDates = await listPortfolioHistoryDates(dir)
            return json(res, 200, {
              ok: true,
              portfolio,
              summary: summarizePortfolio(portfolio),
              chatPrompt: buildPortfolioChatPrompt(portfolio),
              historyDates,
            })
          } catch (error) {
            return json(res, error.status || 400, { ok: false, error: error.message })
          }
        }

        if (route === '/api/portfolio/export' && req.method === 'GET') {
          try {
            const result = await exportPortfolioCsv(dir, {
              from: url.searchParams.get('from'),
              to: url.searchParams.get('to'),
              date: url.searchParams.get('date'),
            })
            const buf = Buffer.from(result.csv, 'utf8')
            res.writeHead(200, {
              'content-type': 'text/csv; charset=utf-8',
              'content-disposition': `attachment; filename="${result.filename}"`,
              'content-length': buf.length,
              'cache-control': 'no-store',
            })
            return res.end(buf)
          } catch (error) {
            return json(res, error.status || 500, { ok: false, error: error.message })
          }
        }

        if (route === '/api/portfolio/import' && req.method === 'POST') {
          try {
            const body = await readJsonBody(req, 1024 * 1024)
            const text = body.text != null ? String(body.text) : ''
            const portfolio = parsePortfolioImport(text, { taxonomy: PORTFOLIO_TAXONOMY })
            return json(res, 200, {
              ok: true,
              portfolio,
              summary: summarizePortfolio(portfolio),
            })
          } catch (error) {
            return json(res, error.status || 400, { ok: false, error: error.message })
          }
        }

        if (route.startsWith('/reports/') && (req.method === 'GET' || req.method === 'HEAD')) {
          const file = safeLabFile(reportsDir, route.slice('/reports/'.length))
          if (!file) return json(res, 404, { error: 'not found' })
          return serveFile(req, res, file)
        }

        if (route === '/api/macro/payload' && req.method === 'GET') {
          const payload = readMacroPayload(dir)
          if (!payload) {
            return json(res, 404, {
              error: 'payload missing',
              hint: '点击页面「手动刷新」，或调用 POST /stock-os/api/macro/refresh',
              dir: path.join(dir, 'macro'),
            })
          }
          return json(res, 200, payload)
        }

        if (route === '/api/macro/refresh' && (req.method === 'POST' || req.method === 'GET')) {
          try {
            const result = await refreshMacro(dir)
            return json(res, 200, result.payload)
          } catch (error) {
            return json(res, 500, { error: error.message || String(error) })
          }
        }

        if (route === '/api/macro/treasury/payload' && req.method === 'GET') {
          const payload = readTreasuryPayload(dir)
          if (!payload) {
            return json(res, 404, {
              error: 'treasury payload missing',
              hint: '点击页面「手动刷新」，或调用 POST /stock-os/api/macro/treasury/refresh',
              dir: path.join(dir, 'macro'),
            })
          }
          return json(res, 200, payload)
        }

        if (route === '/api/macro/treasury/refresh' && (req.method === 'POST' || req.method === 'GET')) {
          try {
            const result = await refreshTreasury(dir)
            return json(res, 200, result.payload)
          } catch (error) {
            return json(res, 500, { error: error.message || String(error) })
          }
        }

        if (route === '/api/policy/payload' && req.method === 'GET') {
          try {
            const payload = readPolicyPayload(dir, labDir)
            if (!payload) return json(res, 404, { error: 'policy payload missing', dir: path.join(dir, 'macro') })
            return json(res, 200, payload)
          } catch (error) {
            return json(res, 500, { error: error.message || String(error) })
          }
        }

        if (route === '/api/policy/payload' && req.method === 'POST') {
          try {
            const body = await readJsonBody(req, 12 * 1024 * 1024)
            return json(res, 200, savePolicyPayload(dir, labDir, body))
          } catch (error) {
            return json(res, error.status || 500, { error: error.message || String(error) })
          }
        }

        if (route === '/api/policy/reset' && req.method === 'POST') {
          try {
            return json(res, 200, resetPolicyPayload(dir))
          } catch (error) {
            return json(res, 500, { error: error.message || String(error) })
          }
        }

        if (route === '/api/policy/refresh' && req.method === 'POST') {
          try {
            return json(res, 200, await refreshPolicy(dir, labDir))
          } catch (error) {
            return json(res, 500, { error: error.message || String(error), sources: error.sources || [] })
          }
        }

        if (route.startsWith('/api/')) return json(res, 404, { error: 'not found' })

        // Static lab pages (财报笔记等)
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          return json(res, 405, { error: 'method' })
        }
        let rel = (!route || route === '/') ? 'fin-notes.html' : route.replace(/^\/+/, '')
        // Accept short aliases from the Client tab.
        if (rel === 'notes' || rel === 'notes.html' || rel === '财报笔记.html') rel = 'fin-notes.html'
        if (rel === 'macro' || rel === 'macro.html' || rel === '美元潮汐.html') rel = 'macro/forecast-charts.html'
        if (rel === 'treasury' || rel === 'treasury.html' || rel === '美债.html') rel = 'macro/treasury-issuance.html'
        if (rel === 'lifetime' || rel === 'life-time' || rel === 'life-time.html' || rel === '可支配时间.html') rel = 'life-time.html'
        if (rel === 'learn' || rel === 'value-learn' || rel === 'value-learn.html' || rel === '慢慢学.html') rel = 'value-learn.html'
        if (rel === 'meetings' || rel === 'policy-calendar' || rel === 'policy-calendar.html' || rel === '政策日历.html') rel = 'policy-calendar.html'
        const file = safeLabFile(labDir, rel)
        if (!file) {
          return json(res, 404, {
            error: 'not found',
            route,
            rel,
            labDir: labDir || null,
          })
        }
        return serveFile(req, res, file)
      } catch (error) {
        return json(res, 500, { error: error.message || String(error) })
      }
    },
  })
  return typeof ctx.effect === 'function' ? ctx.effect(register) : register()
}
