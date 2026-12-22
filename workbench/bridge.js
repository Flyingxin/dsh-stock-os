function startWorkbench(base, embedded) {
  const pending = new Map()
  let nextId = 1
  const dialog = document.getElementById('prompt')
  const textarea = dialog.querySelector('textarea')
  const status = dialog.querySelector('[role=status]')
  const send = document.getElementById('send')

  function request(method, params, timeout = 15000) {
    const id = nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error('Codex 响应超时，请重新打开工作台。'))
      }, timeout)
      pending.set(id, { resolve, reject, timer })
      window.parent.postMessage({ jsonrpc: '2.0', id, method, params }, '*')
    })
  }

  function showPrompt(prompt) {
    textarea.value = prompt
    status.textContent = ''
    dialog.showModal()
    textarea.select()
  }

  document.getElementById('copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(textarea.value)
      status.textContent = '已复制，可粘贴到 Codex 对话。'
    } catch {
      textarea.select()
      status.textContent = '请手动复制所选文字。'
    }
  }
  send.onclick = async () => {
    send.disabled = true
    try {
      const result = await request('ui/message', {
        role: 'user', content: [{ type: 'text', text: textarea.value }],
      })
      if (result?.isError) throw new Error('发送失败，请复制提示词。')
      dialog.close()
    } catch (error) {
      status.textContent = error.message
    } finally {
      send.disabled = false
    }
  }

  const workbenchUrl = path => base + path
  async function workbenchFetch(path, options = {}) {
    if (!embedded) return fetch(workbenchUrl(path), options)
    const result = await request('tools/call', {
      name: 'stock_workbench_api',
      arguments: { path, method: options.method || 'GET', body: options.body },
    }, 180000)
    if (result.isError) throw new Error(result.content[0].text)
    const { body, status, type } = result.structuredContent
    return new Response(body, { status, headers: { 'Content-Type': type } })
  }

  const mount = () => mountLedger({
    workbenchFetch, workbenchUrl, showPrompt,
    PanelSheet: embedded && typeof createPanelSheet === 'function'
      ? createPanelSheet(workbenchFetch, () => link.click()) : null,
  })
  if (!embedded) return mount()

  window.addEventListener('message', event => {
    if (event.source !== window.parent || event.data?.jsonrpc !== '2.0') return
    const { id, result, error, method } = event.data
    if (method) return
    const call = pending.get(id)
    if (!call) return
    clearTimeout(call.timer)
    pending.delete(id)
    if (error) call.reject(new Error(error.message))
    else call.resolve(result)
  })
  const link = document.createElement('a')
  link.href = base + '/'
  link.textContent = '在浏览器中打开投资账本 ↗'
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
  document.body.prepend(link)
  document.body.classList.add('embedded')
  request('ui/initialize', {
    appInfo: { name: 'stock-os', version: '0.6.0' },
    protocolVersion: '2026-01-26',
    appCapabilities: {},
  }).then(host => {
    window.parent.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} }, '*')
    send.hidden = !host.hostCapabilities?.message
    if (host.hostCapabilities?.openLinks) {
      link.onclick = event => {
        event.preventDefault()
        request('ui/open-link', { url: link.href }).catch(() => { link.onclick = null })
      }
    }
    mount()
  }).catch(error => {
    document.getElementById('root').textContent = error.message
  })
}
