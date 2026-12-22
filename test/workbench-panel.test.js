import test from 'node:test'
import assert from 'node:assert/strict'
import { callWorkbenchApi } from '../workbench/server.js'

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
