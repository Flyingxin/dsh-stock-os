import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { callWorkbenchApi } from '../workbench/server.js'

test('MCP advertises and serves the panel for the installed plugin version', () => {
  const manifest = file => JSON.parse(readFileSync(new URL('../' + file, import.meta.url), 'utf8'))
  const { name, version } = manifest('plugin.json')
  assert.equal(manifest('package.json').version, version)
  assert.equal(manifest('package-lock.json').packages[''].version, version)
  const uri = `ui://${name}/${version}/workbench.html`
  const input = ['initialize', 'tools/list', 'resources/list', 'resources/read'].map((method, id) =>
    JSON.stringify({ jsonrpc: '2.0', id, method, params: method === 'resources/read' ? { uri } : {} })
  ).join('\n') + '\n'
  const entry = fileURLToPath(new URL('../mcp-server.js', import.meta.url))
  const output = execFileSync(process.execPath, [entry], {
    input, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024, timeout: 10000,
  })
  const [init, tools, resources, read] = output.trim().split('\n').map(line => JSON.parse(line).result)
  assert.deepEqual(init.serverInfo, { name, version })
  assert.equal(tools.tools.find(t => t.name === 'stock_workbench')._meta.ui.resourceUri, uri)
  assert.equal(resources.resources[0].uri, uri)
  const [panel] = read.contents
  assert.equal(panel.uri, uri)
  assert.ok(panel.text.includes('function createPanelSheet('))
  assert.ok(panel.text.includes(`, true, ${JSON.stringify({ name, version })})</script>`))
})

function read(id, offset = 0) {
  return callWorkbenchApi(() => assert.fail('Unexpected data API call'), {
    method: 'GET', path: '/stock-os/api/sheet/' + id + '?offset=' + offset,
  })
}

for (const id of ['meetings', 'macro', 'treasury', 'timeline', 'learn', 'lifetime', 'notes']) {
  test('panel can load ' + id + ' without loopback or CDN script tags', async () => {
    let html = ''
    for (;;) {
      const { status, body } = await read(id, html.length)
      assert.ok(body.length > 0 && body.length <= 128 * 1024)
      assert.ok(!/[\uD800-\uDBFF]$/.test(body))
      html += body
      if (status === 200) break
      assert.equal(status, 206)
    }
    assert.ok(html.trimEnd().endsWith('</html>'))
    assert.ok(html.includes('window.stockSheet ='))
    assert.ok(html.includes('body[data-sheet]'))
    assert.ok(!/<script[^>]+src=|<link[^>]+stylesheet/i.test(html))
    if (id === 'macro' || id === 'lifetime') assert.ok(html.includes('Chart.js v'))
  })
}

test('sheet requests only serve named bundled pages', async () => {
  await assert.rejects(read('unknown'), /未知/)
  await assert.rejects(read('../client.js'), /无效/)
  await assert.rejects(read('macro', 99999999), /偏移量/)
})
