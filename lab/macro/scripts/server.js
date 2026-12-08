/**
 * Local viewer for macro pages.
 *   node lab/macro/scripts/server.js
 * Open http://127.0.0.1:8787/
 */
import http from 'http'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { spawnSync } from 'child_process'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(__dirname, '..')
const PORT = Number(process.env.MACRO_PORT || 8787)

function send(res, status, body, type = 'text/plain; charset=utf-8') {
  const buf = Buffer.from(body)
  res.writeHead(status, {
    'Content-Type': type,
    'Content-Length': buf.length,
    'Cache-Control': 'no-store',
  })
  res.end(buf)
}

function refreshPayload() {
  const r = spawnSync(process.execPath, [path.join(__dirname, 'fetch.js')], {
    cwd: path.join(root, '..', '..'),
    encoding: 'utf8',
  })
  if (r.status !== 0) {
    throw new Error((r.stderr || r.stdout || 'refresh failed').trim() || `exit ${r.status}`)
  }
  return fs.readFileSync(path.join(root, 'cache', 'macro-payload.json'), 'utf8')
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`)
  const p = url.pathname

  if ((p === '/api/refresh' || p === '/api/macro/refresh') && (req.method === 'POST' || req.method === 'GET')) {
    try {
      const json = refreshPayload()
      return send(res, 200, json, 'application/json; charset=utf-8')
    } catch (e) {
      return send(res, 500, JSON.stringify({ error: String(e.message || e) }), 'application/json; charset=utf-8')
    }
  }

  if (p === '/api/payload' || p === '/api/macro/payload') {
    try {
      const json = fs.readFileSync(path.join(root, 'cache', 'macro-payload.json'), 'utf8')
      return send(res, 200, json, 'application/json; charset=utf-8')
    } catch (e) {
      return send(res, 500, JSON.stringify({ error: String(e.message || e) }), 'application/json; charset=utf-8')
    }
  }

  let file = 'forecast-charts.html'
  if (p === '/fomc-timeline.html' || p === '/macro/fomc-timeline.html') file = 'fomc-timeline.html'
  else if (p !== '/' && p !== '/forecast-charts.html' && p !== '/macro/forecast-charts.html') {
    return send(res, 404, 'not found')
  }
  const full = path.join(root, file)
  if (!fs.existsSync(full)) return send(res, 404, 'missing ' + file)
  return send(res, 200, fs.readFileSync(full), 'text/html; charset=utf-8')
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`macro: http://127.0.0.1:${PORT}/`)
})
