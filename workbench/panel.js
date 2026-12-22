// This component is only used by the Codex panel. The browser version keeps
// its normal same-origin navigation and local storage.
function createPanelSheet(workbenchFetch, openBrowser) {
  const { createElement: h, useState, useEffect, useLayoutEffect, useRef } = React
  const pages = new Map()
  const endpoints = { meetings: 'policy', macro: 'macro', treasury: 'macro/treasury' }
  const courseKey = 'value-learn-shop-v2'
  let courseState

  async function readDocument(id) {
    let html = ''
    for (;;) {
      const res = await workbenchFetch('/stock-os/api/sheet/' + id + '?offset=' + html.length)
      if (!res.ok) throw new Error('无法读取插件页面，请重新打开工作台。')
      const chunk = await res.text()
      if (!chunk) throw new Error('插件页面内容为空')
      html += chunk
      if (res.status !== 206) break
    }
    return html
  }

  function load(id) {
    if (!pages.has(id)) {
      pages.set(id, readDocument(id).catch(error => {
        pages.delete(id)
        throw error
      }))
    }
    return pages.get(id)
  }

  return function PanelSheet({ tab, title }) {
    const frame = useRef(null)
    const [id, setId] = useState(tab)
    const [html, setHtml] = useState('')
    const [error, setError] = useState('')
    const [attempt, retry] = useState(0)

    useEffect(() => {
      let current = true
      load(id).then(text => { if (current) setHtml(text) })
        .catch(err => { if (current) setError(err.message) })
      return () => { current = false }
    }, [id, attempt])

    useLayoutEffect(() => {
      if (!html) return
      const timer = setTimeout(() => setError('页面未能在面板中启动。'), 10000)

      // Each sandboxed document gets access only to its own actions. Never
      // forward arbitrary iframe URLs or tool names to the MCP server.
      async function handle(action, body) {
        if (id === 'learn') {
          if (action === 'load') {
            try { return courseState ?? localStorage.getItem(courseKey) } catch { return courseState }
          }
          if (action === 'save' && typeof body === 'string') {
            courseState = body
            try { localStorage.setItem(courseKey, body); return true } catch { return false }
          }
        }
        if (id === 'macro' && action === 'timeline') return load('timeline')
        if ((id === 'macro' && action === 'treasury') || (id === 'treasury' && action === 'macro')) {
          setHtml('')
          setId(action)
          return
        }
        const allowed = id === 'meetings' ? ['/payload', '/reset', '/refresh'] : ['/payload', '/refresh']
        if (!endpoints[id] || !allowed.includes(action)) throw new Error('不支持的页面请求')
        const method = action === '/payload' && body === undefined ? 'GET' : 'POST'
        if (id !== 'meetings' && action === '/payload' && method !== 'GET') throw new Error('仅支持读取快照')
        const res = await workbenchFetch('/stock-os/api/' + endpoints[id] + action, { method, body })
        return { status: res.status, body: await res.text() }
      }

      function receive(event) {
        if (!frame.current || event.source !== frame.current.contentWindow || event.data?.type !== 'stock-sheet') return
        const { action, body } = event.data
        if (action === 'ready') { clearTimeout(timer); return }
        const port = event.ports[0]
        if (!port) return
        handle(action, body).then(value => port.postMessage({ value }))
          .catch(err => port.postMessage({ error: err.message }))
          .finally(() => port.close())
      }
      window.addEventListener('message', receive)
      return () => { clearTimeout(timer); window.removeEventListener('message', receive) }
    }, [html, id])

    if (error) return h('div', { role: 'alert', className: 'sheet-status' },
      h('p', null, error),
      h('button', { onClick: () => { setError(''); setHtml(''); retry(n => n + 1) } }, '重试'),
      h('button', { onClick: openBrowser }, '在浏览器中打开工作台 ↗'))
    if (!html) return h('div', { role: 'status', className: 'sheet-status' }, '正在打开' + title + '…')
    return h('iframe', {
      ref: frame, title, srcDoc: html,
      sandbox: 'allow-scripts allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox',
    })
  }
}
