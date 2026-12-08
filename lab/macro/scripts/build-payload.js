/**
 * Rebuild payload JSON from existing ~/.stock-os/macro cache files (no network).
 *   node lab/macro/scripts/build-payload.js
 */
import fs from 'fs'
import path from 'path'
import os from 'os'
import { pathToFileURL } from 'url'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(__dirname, '..', '..', '..')
const { buildPayloadFromCache, macroDir, payloadPath } = await import(
  pathToFileURL(path.join(root, 'lib', 'macro.js')).href
)

const dataDir = process.env.STOCK_OS_DIR || path.join(os.homedir(), '.stock-os')
const cache = macroDir(dataDir)
const payload = buildPayloadFromCache(cache)
const out = payloadPath(dataDir)
fs.mkdirSync(path.dirname(out), { recursive: true })
fs.writeFileSync(out, JSON.stringify(payload, null, 2))
console.log('wrote', out)
