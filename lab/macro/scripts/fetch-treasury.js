/**
 * Refresh US Treasury issuance/redemption data into ~/.stock-os/macro.
 *   node lab/macro/scripts/fetch-treasury.js
 *   STOCK_OS_DIR=C:\Users\you\.stock-os node lab/macro/scripts/fetch-treasury.js
 */
import path from 'path'
import os from 'os'
import { pathToFileURL } from 'url'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(__dirname, '..', '..', '..')
const treasuryMod = await import(pathToFileURL(path.join(root, 'lib', 'treasury.js')).href)

const dataDir = process.env.STOCK_OS_DIR || path.join(os.homedir(), '.stock-os')
const result = await treasuryMod.refreshTreasury(dataDir, {
  log: (s) => process.stdout.write(s),
})
console.log(`wrote ${result.file} (rows=${result.rows})`)
