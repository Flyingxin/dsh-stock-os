/**
 * Refresh macro cache + rebuild forecast-charts.html
 *   node lab/macro/scripts/fetch.js
 */
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { spawnSync } from 'child_process'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(__dirname, '..')
const cache = path.join(root, 'cache')
fs.mkdirSync(cache, { recursive: true })

const UA = 'dsh-stock-os/0.5 (+https://github.com/Flyingxin/dsh-stock-os)'

async function get(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA } })
  if (!res.ok) throw new Error(`${res.status} ${url}`)
  return res.text()
}

const jobs = [
  ['cpi.json', 'https://api.helious.io/v1/series/cpi'],
  ['pce.json', 'https://api.helious.io/v1/series/pce'],
  ['nfp.json', 'https://api.helious.io/v1/series/nonfarm-payrolls'],
  ['unemp.json', 'https://api.helious.io/v1/series/unemployment-rate'],
  ['fed-2026-12-09.json', 'https://predictionmarketspicks.com/api/public/fed-divergence?meeting=2026-12-09'],
  ['fed-2027-01-27.json', 'https://predictionmarketspicks.com/api/public/fed-divergence?meeting=2027-01-27'],
  ['fed-2027-03-17.json', 'https://predictionmarketspicks.com/api/public/fed-divergence?meeting=2027-03-17'],
]

let ok = 0
let fail = 0
for (const [name, url] of jobs) {
  process.stdout.write(`fetch ${name} ... `)
  try {
    const body = await get(url)
    fs.writeFileSync(path.join(cache, name), body)
    console.log('ok', body.length)
    ok += 1
  } catch (e) {
    fail += 1
    const cached = fs.existsSync(path.join(cache, name))
    console.log(`FAIL ${e.message}${cached ? ' (keep cache)' : ''}`)
    if (!cached) throw e
  }
}

for (const script of ['build-payload.js', 'build-html.js']) {
  const built = spawnSync(process.execPath, [path.join(__dirname, script)], { stdio: 'inherit' })
  if (built.status) process.exit(built.status)
}
console.log(`done (ok=${ok}, fail=${fail})`)
