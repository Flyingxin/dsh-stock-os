import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { once } from 'node:events'
import { Readable } from 'node:stream'
import { registerWorkbench } from '../index.js'

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8')
export const { name, version } = JSON.parse(read('../plugin.json'))
const sheets = new Map([
  ['/stock-os/life-time.html', '../lab/life-time.html'],
  ['/stock-os/macro/forecast-charts.html', '../lab/macro/forecast-charts.html'],
  ['/stock-os/macro/treasury-issuance.html', '../lab/macro/treasury-issuance.html'],
])

// Embedded panels cannot rely on loopback frames or external scripts. Only
// package-owned documents can be read here, never generated reports or paths
// supplied by the caller.
const panelFiles = new Map([
  ['meetings', '../lab/policy-calendar.html'],
  ['macro', '../lab/macro/forecast-charts.html'],
  ['treasury', '../lab/macro/treasury-issuance.html'],
  ['timeline', '../lab/macro/fomc-timeline.html'],
  ['learn', '../lab/value-learn.html'],
  ['lifetime', '../lab/life-time.html'],
  ['notes', '../lab/fin-notes.html'],
])
const documents = new Map()
const script = source => '<script>' + source.replace(/<\/script/gi, '<\\/script') + '\n</script>'

function panelDocument(id) {
  if (!panelFiles.has(id)) throw new Error('未知的账本页面')
  if (!documents.has(id)) {
    const html = read(panelFiles.get(id))
      .replace(/<link [^>]*href="https:\/\/fonts\.[^>]*>/g, '')
      .replace(/<link rel="stylesheet" href="(?:\.\.\/)?workbench\.css">/, () => '<style>' + read('../lab/workbench.css') + '</style>')
      .replace(/<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/chart\.js@[^"]+"><\/script>/, () => script(read('vendor/chart.js')))
      .replace(/<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/chartjs-plugin-datalabels@[^"]+"><\/script>/, () => script(read('vendor/datalabels.js')))
      .replace('</head>', () => script(read('sheet-client.js')) + '</head>')
    documents.set(id, html)
  }
  return documents.get(id)
}

function renderApp(base, embedded) {
  const scripts = ['vendor/react.js', 'vendor/react-dom.js', '../client.js', 'panel.js', 'bridge.js']
    .map(file => script(read(file)))
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>投资账本 · Stock OS</title><style>
    :root { --landscape: url("data:image/svg+xml,${encodeURIComponent(read('landscape.svg'))}") }
    ${read('theme.css')}</style></head>
    <body><div id="root">正在打开投资账本…</div>
    <dialog id="prompt"><form method="dialog"><strong>在 Codex 中继续</strong>
    <textarea aria-label="提示词" rows="8"></textarea><p role="status"></p>
    <footer><button>关闭</button><button type="button" id="copy">复制提示词</button>
    <button type="button" id="send" hidden>发送到对话</button></footer></form></dialog>
    ${scripts.join('\n')}<script>startWorkbench(${JSON.stringify(base)}, ${embedded}, ${JSON.stringify({ name, version })})</script></body></html>`
}

// Use the same routes in an embedded panel without requiring a loopback fetch.
export function createWorkbenchHandler(config) {
  return registerWorkbench({ webServer: { register: route => route.handler } }, config)
}

export async function callWorkbenchApi(handler, { path, method, body }) {
  const sheet = /^\/stock-os\/api\/sheet\/([a-z]+)\?offset=(\d{1,8})$/.exec(path)
  if (sheet && method === 'GET') {
    const html = panelDocument(sheet[1])
    const start = Number(sheet[2])
    if (start >= html.length) throw new Error('无效的页面偏移量')
    // Bound individual tool responses, including the illustrated course.
    let end = Math.min(start + 128 * 1024, html.length)
    if (/[\uD800-\uDBFF]/.test(html[end - 1])) end--
    return { status: end < html.length ? 206 : 200, type: 'text/html; charset=utf-8', body: html.slice(start, end) }
  }
  if (!/^\/stock-os\/api\/[a-z/]+(?:\?[^#]*)?$/.test(path)) throw new Error('无效的账本路径')
  const req = Readable.from([Buffer.from(body || '{}')])
  req.url = path
  req.method = method
  req.headers = { 'content-type': 'application/json' }
  const result = {}
  await handler(req, {
    writeHead(status, headers) {
      result.status = status
      result.type = headers['content-type']
    },
    end(data) {
      result.body = data.toString()
    },
  })
  return result
}

export async function startWorkbenchServer(handler) {
  const prefix = '/' + randomBytes(24).toString('hex')
  const server = createServer((req, res) => {
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cache-Control', 'no-store')
    const { origin, host } = req.headers
    if (host !== address.host || (origin && origin !== address.origin) ||
        !req.url.startsWith(prefix + '/')) {
      res.writeHead(403).end()
      return
    }
    req.url = req.url.slice(prefix.length)
    const pathname = req.url.split('?')[0]
    if (pathname === '/' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'X-Frame-Options': 'DENY' })
      res.end(renderApp(base, false))
      return
    }
    if (sheets.has(pathname)) {
      const html = read(sheets.get(pathname))
        .replaceAll("'/stock-os/", "'" + prefix + "/stock-os/")
        .replace('https://cdn.jsdelivr.net/npm/chart.js@4.4.8/dist/chart.umd.min.js', prefix + '/chart.js')
        .replace('https://cdn.jsdelivr.net/npm/chartjs-plugin-datalabels@2.2.0/dist/chartjs-plugin-datalabels.min.js', prefix + '/datalabels.js')
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(html)
      return
    }
    if (pathname === '/chart.js' || pathname === '/datalabels.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' })
      res.end(read('vendor' + pathname))
      return
    }
    handler(req, res)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = new URL('http://127.0.0.1:' + server.address().port)
  const base = address.origin + prefix
  return {
    url: base + '/',
    origin: address.origin,
    html: () => renderApp(base, true),
    close() {
      server.close()
      server.closeAllConnections()
    },
  }
}
