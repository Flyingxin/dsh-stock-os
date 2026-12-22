// Runs inside a packaged srcdoc. Its sandbox has no access to the parent DOM.
window.stockSheet = {
  call(action, body) {
    return new Promise((resolve, reject) => {
      const { port1, port2 } = new MessageChannel()
      port1.onmessage = ({ data }) => {
        port1.close()
        if (data.error) reject(new Error(data.error))
        else resolve(data.value)
      }
      parent.postMessage({ type: 'stock-sheet', action, body }, '*', [port2])
    })
  },
  async request(action, body) {
    const result = await this.call(action, body)
    return new Response(result.body, { status: result.status, headers: { 'Content-Type': 'application/json' } })
  },
}
document.addEventListener('DOMContentLoaded', () => {
  parent.postMessage({ type: 'stock-sheet', action: 'ready' }, '*')
  // A srcdoc otherwise resolves fragment links against the host's URL.
  document.addEventListener('click', event => {
    const link = event.target.closest('a[href^="#"]')
    if (!link || event.defaultPrevented) return
    event.preventDefault()
    location.hash = link.getAttribute('href')
  })
})
