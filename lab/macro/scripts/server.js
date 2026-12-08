/**
 * Local viewer for macro pages (optional).
 *   node lab/macro/scripts/server.js
 * Open http://127.0.0.1:8787/
 *
 * Refresh writes to ~/.stock-os/macro (or STOCK_OS_DIR).
 */
import http from 'http'
import fs from 'fs'
import path from 'path'
import os from 'os'
import { fileURLToPath, pathToFileURL } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const pages = path.join(__dirname, '..')
const root = path.join(__dirname, '..', '..', '..')
const { readMacroPayload, refreshMacro } = await import(pathToFileURL(path.join(root, 'lib', 'macro.js')).href)
const { readTreasuryPayload, refreshTreasury } = await import(pathToFileURL(path.join(root, 'lib', 'treasury.js')).href)

const PORT = Number(process.env.MACRO_PORT || 8787)
const dataDir = process.env.STOCK_OS_DIR || path.join(os.homedir(), '.stock-os')

function send(res, status, body, type = 'text/plain; charset=utf-8') {
  const buf = Buffer.from(body)
  res.writeHead(status, {
    'Content-Type': type,
    'Content-Length': buf.length,
    'Cache-Control': 'no-store',
  })
  res.end(buf)
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`)
  const p = url.pathname

  if ((p === '/api/refresh' || p === '/api/macro/refresh') && (req.method === 'POST' || req.method === 'GET')) {
    try {
      const result = await refreshMacro(dataDir)
      return send(res, 200, JSON.stringify(result.payload), 'application/json; charset=utf-8')
    } catch (e) {
      return send(res, 500, JSON.stringify({ error: String(e.message || e) }), 'application/json; charset=utf-8')
    }
  }

  if (p === '/api/payload' || p === '/api/macro/payload') {
    const payload = readMacroPayload(dataDir)
    if (!payload) return send(res, 404, JSON.stringify({ error: 'payload missing' }), 'application/json; charset=utf-8')
    return send(res, 200, JSON.stringify(payload), 'application/json; charset=utf-8')
  }

  if (
    (p === '/api/macro/treasury/refresh' || p === '/api/treasury/refresh') &&
    (req.method === 'POST' || req.method === 'GET')
  ) {
    try {
      const result = await refreshTreasury(dataDir, { log: (s) => process.stdout.write(s) })
      return send(res, 200, JSON.stringify(result.payload), 'application/json; charset=utf-8')
    } catch (e) {
      return send(res, 500, JSON.stringify({ error: String(e.message || e) }), 'application/json; charset=utf-8')
    }
  }

  if (p === '/api/macro/treasury/payload' || p === '/api/treasury/payload') {
    const payload = readTreasuryPayload(dataDir)
    if (!payload) {
      return send(res, 404, JSON.stringify({ error: 'treasury payload missing' }), 'application/json; charset=utf-8')
    }
    return send(res, 200, JSON.stringify(payload), 'application/json; charset=utf-8')
  }

  let file = 'forecast-charts.html'
  if (p === '/fomc-timeline.html' || p === '/macro/fomc-timeline.html') file = 'fomc-timeline.html'
  else if (p === '/treasury-issuance.html' || p === '/macro/treasury-issuance.html' || p === '/treasury') {
    file = 'treasury-issuance.html'
  } else if (p !== '/' && p !== '/forecast-charts.html' && p !== '/macro/forecast-charts.html') {
    return send(res, 404, 'not found')
  }
  const full = path.join(pages, file)
  if (!fs.existsSync(full)) return send(res, 404, 'missing ' + file)
  return send(res, 200, fs.readFileSync(full), 'text/html; charset=utf-8')
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`macro pages: http://127.0.0.1:${PORT}/`)
  console.log(`treasury:    http://127.0.0.1:${PORT}/treasury-issuance.html`)
  console.log(`data dir:    ${path.join(dataDir, 'macro')}`)
})
