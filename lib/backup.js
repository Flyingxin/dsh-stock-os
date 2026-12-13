/**
 * 本地数据备份：把 dataDir 打成 zip，导入时追加到另一台电脑。
 * 不引入第三方压缩库。解压后的文件布局与数据目录一致，手动放进对应目录也能直接读取。
 */

import { promises as fs } from 'node:fs'
import path from 'node:path'
import { deflateRawSync, inflateRawSync } from 'node:zlib'

const MARKER = 'stock-os-export.json'
const MAX_ENTRIES = 20000
const MAX_TOTAL = 1024 * 1024 * 1024
const MAX_FILE = 256 * 1024 * 1024

const CRC_TABLE = new Uint32Array(256)
for (let i = 0; i < 256; i++) {
  let c = i
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  CRC_TABLE[i] = c >>> 0
}

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function dosDateTime(date) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date()
  const year = Math.max(1980, d.getFullYear())
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2)
  const day = ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
  return { time, day }
}

function skipName(name) {
  return name.endsWith('.tmp') || name.endsWith('.tmp.json') || name === MARKER
}

async function walk(dir, rel, out) {
  let entries
  try {
    entries = await fs.readdir(path.join(dir, rel), { withFileTypes: true })
  } catch (error) {
    if (error && error.code === 'ENOENT') return
    throw error
  }
  for (const entry of entries) {
    const child = rel ? `${rel}/${entry.name}` : entry.name
    if (entry.isSymbolicLink()) continue
    if (entry.isDirectory()) {
      await walk(dir, child, out)
      continue
    }
    if (!entry.isFile() || skipName(entry.name)) continue
    const abs = path.join(dir, child)
    const stat = await fs.stat(abs)
    out.push({ name: child.replace(/\\/g, '/'), abs, mtime: stat.mtime, size: stat.size })
  }
}

function u16(n) {
  const b = Buffer.alloc(2)
  b.writeUInt16LE(n)
  return b
}
function u32(n) {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(n >>> 0)
  return b
}

export async function exportBackupZip(dir) {
  const files = []
  await walk(dir, '', files)
  files.sort((a, b) => a.name.localeCompare(b.name))
  const marker = Buffer.from(JSON.stringify({
    format: 'dsh-stock-os-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    files: files.length,
  }, null, 2) + '\n', 'utf8')
  const records = [{ name: MARKER, data: marker, mtime: new Date() }]
  let total = marker.length
  for (const file of files) {
    if (file.size > MAX_FILE) throw new Error(`文件过大，无法导出：${file.name}`)
    total += file.size
    if (total > MAX_TOTAL) throw new Error('数据总量超过 1GB，无法一次导出')
    records.push({ name: file.name, data: await fs.readFile(file.abs), mtime: file.mtime })
  }
  if (records.length > 65535) throw new Error('文件数量过多，无法导出')

  const locals = []
  const centrals = []
  let offset = 0
  for (const rec of records) {
    const name = Buffer.from(rec.name, 'utf8')
    const raw = rec.data
    const deflated = deflateRawSync(raw)
    const useDeflate = deflated.length < raw.length
    const payload = useDeflate ? deflated : raw
    const method = useDeflate ? 8 : 0
    const crc = crc32(raw)
    const { time, day } = dosDateTime(rec.mtime)
    const local = Buffer.concat([
      u32(0x04034b50), u16(20), u16(0x0800), u16(method), u16(time), u16(day),
      u32(crc), u32(payload.length), u32(raw.length), u16(name.length), u16(0),
      name, payload,
    ])
    const central = Buffer.concat([
      u32(0x02014b50), u16(20), u16(20), u16(0x0800), u16(method), u16(time), u16(day),
      u32(crc), u32(payload.length), u32(raw.length), u16(name.length), u16(0), u16(0),
      u16(0), u16(0), u32(0), u32(offset), name,
    ])
    locals.push(local)
    centrals.push(central)
    offset += local.length
  }
  const centralBuf = Buffer.concat(centrals)
  const end = Buffer.concat([
    u32(0x06054b50), u16(0), u16(0), u16(records.length), u16(records.length),
    u32(centralBuf.length), u32(offset), u16(0),
  ])
  const stamp = new Date()
  const p = n => String(n).padStart(2, '0')
  const filename = `stock-os-backup-${stamp.getFullYear()}${p(stamp.getMonth() + 1)}${p(stamp.getDate())}-${p(stamp.getHours())}${p(stamp.getMinutes())}${p(stamp.getSeconds())}.zip`
  return { zip: Buffer.concat([...locals, centralBuf, end]), filename, files: files.length }
}

function findEocd(buf) {
  const min = Math.max(0, buf.length - 65557)
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) return i
  }
  return -1
}

function decodeName(bytes, utf8) {
  if (utf8) return bytes.toString('utf8')
  const asUtf8 = bytes.toString('utf8')
  if (!asUtf8.includes('\uFFFD')) return asUtf8
  return bytes.toString('latin1')
}

export function readBackupZip(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw new Error('不是可用的 zip 压缩包')
  const eocd = findEocd(buf)
  if (eocd < 0) throw new Error('不是可用的 zip 压缩包')
  const count = buf.readUInt16LE(eocd + 10)
  const centralSize = buf.readUInt32LE(eocd + 12)
  const centralOffset = buf.readUInt32LE(eocd + 16)
  if (count === 0xffff || centralOffset === 0xffffffff) throw new Error('暂不支持 ZIP64 压缩包')
  if (count > MAX_ENTRIES) throw new Error('压缩包里的文件过多')
  if (centralOffset + centralSize > buf.length) throw new Error('压缩包目录损坏')

  const entries = []
  let cursor = centralOffset
  let total = 0
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > buf.length || buf.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('压缩包目录损坏')
    }
    const flags = buf.readUInt16LE(cursor + 8)
    const method = buf.readUInt16LE(cursor + 10)
    const compSize = buf.readUInt32LE(cursor + 20)
    const rawSize = buf.readUInt32LE(cursor + 24)
    const nameLen = buf.readUInt16LE(cursor + 28)
    const extraLen = buf.readUInt16LE(cursor + 30)
    const commentLen = buf.readUInt16LE(cursor + 32)
    const localOffset = buf.readUInt32LE(cursor + 42)
    const name = decodeName(buf.subarray(cursor + 46, cursor + 46 + nameLen), Boolean(flags & 0x0800))
    cursor += 46 + nameLen + extraLen + commentLen
    if (name.endsWith('/')) continue
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error(`压缩包条目损坏：${name}`)
    }
    const localNameLen = buf.readUInt16LE(localOffset + 26)
    const localExtraLen = buf.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLen + localExtraLen
    let packedSize = compSize
    let expectSize = rawSize
    if (flags & 0x0008) {
      packedSize = buf.readUInt32LE(localOffset + 18) || compSize
      expectSize = buf.readUInt32LE(localOffset + 22) || rawSize
    }
    if (dataStart + packedSize > buf.length) throw new Error(`压缩包条目不完整：${name}`)
    if (expectSize > MAX_FILE) throw new Error(`压缩包里的文件过大：${name}`)
    const packed = buf.subarray(dataStart, dataStart + packedSize)
    let data
    if (method === 0) data = Buffer.from(packed)
    else if (method === 8) data = inflateRawSync(packed)
    else throw new Error(`不支持的压缩方式：${name}`)
    if (data.length !== expectSize && expectSize !== 0) {
      // data descriptor archives may leave local sizes empty; trust inflated length
      if (!(flags & 0x0008)) throw new Error(`压缩包条目长度不符：${name}`)
    }
    total += data.length
    if (total > MAX_TOTAL) throw new Error('解压后的数据超过 1GB')
    entries.push({ name, data })
  }
  return stripCommonRoot(entries)
}

function safeRelative(name) {
  const raw = String(name || '').replace(/\\/g, '/')
  if (!raw || raw.startsWith('/') || /^[a-zA-Z]:/.test(raw)) return null
  const parts = raw.split('/').filter(Boolean)
  if (!parts.length || parts.some(p => p === '..' || p === '.')) return null
  return parts.join('/')
}

function stripCommonRoot(entries) {
  const cleaned = []
  for (const entry of entries) {
    const rel = safeRelative(entry.name)
    if (!rel) throw new Error(`压缩包里有不安全的路径：${entry.name}`)
    cleaned.push({ name: rel, data: entry.data })
  }
  const roots = new Set(cleaned.map(e => e.name.split('/')[0]))
  if (roots.size === 1) {
    const root = [...roots][0]
    const nested = cleaned.every(e => e.name.startsWith(root + '/'))
    if (nested && (root === '.stock-os' || root === 'stock-os' || root === 'stock-os-backup')) {
      return cleaned.map(e => ({ name: e.name.slice(root.length + 1), data: e.data }))
        .filter(e => e.name)
    }
  }
  return cleaned
}

function looksLikeBackup(entries) {
  if (entries.some(e => e.name === MARKER)) return true
  return entries.some(e => (
    e.name === 'journal.jsonl'
    || e.name === 'portfolio.json'
    || /^[A-Z0-9._-]+\.json$/i.test(e.name)
    || e.name.startsWith('filings/')
    || e.name.startsWith('data/')
    || e.name.startsWith('insiders/')
    || e.name.startsWith('reports/')
  ))
}

async function exists(file) {
  try {
    await fs.access(file)
    return true
  } catch {
    return false
  }
}

async function writeNew(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const tmp = file + '.tmp'
  await fs.writeFile(tmp, data)
  await fs.rename(tmp, file)
}

async function mergeJournal(file, incoming) {
  const current = await fs.readFile(file, 'utf8')
  const have = new Set(current.split(/\r?\n/).map(l => l.trim()).filter(Boolean))
  const extra = []
  for (const line of incoming.toString('utf8').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || have.has(trimmed)) continue
    try { JSON.parse(trimmed) } catch { continue }
    have.add(trimmed)
    extra.push(trimmed)
  }
  if (!extra.length) return false
  const prefix = current && !current.endsWith('\n') ? '\n' : ''
  await fs.appendFile(file, prefix + extra.join('\n') + '\n', 'utf8')
  return true
}

async function mergeInsiders(file, incoming) {
  let local
  let next
  try {
    local = JSON.parse(await fs.readFile(file, 'utf8'))
    next = JSON.parse(incoming.toString('utf8'))
  } catch {
    return false
  }
  if (!local || !Array.isArray(local.events) || !next || !Array.isArray(next.events)) return false
  const ids = new Set(local.events.map(e => e && e.id).filter(Boolean))
  const extra = next.events.filter(e => e && e.id && !ids.has(e.id))
  if (!extra.length) return false
  local.events = local.events.concat(extra)
  await writeNew(file, Buffer.from(JSON.stringify(local, null, 2) + '\n', 'utf8'))
  return true
}

async function mergePortfolio(file, incoming) {
  let local
  let next
  try {
    local = JSON.parse(await fs.readFile(file, 'utf8'))
    next = JSON.parse(incoming.toString('utf8'))
  } catch {
    return false
  }
  if (!local || !Array.isArray(local.items) || !next || !Array.isArray(next.items)) return false
  const ids = new Set(local.items.map(it => it && it.id).filter(Boolean))
  const extra = next.items.filter(it => it && it.id && !ids.has(it.id))
  if (!extra.length) return false
  local.items = local.items.concat(extra)
  local.updatedAt = new Date().toISOString()
  await writeNew(file, Buffer.from(JSON.stringify(local, null, 2) + '\n', 'utf8'))
  return true
}

async function mergeTtmHistory(file, incoming) {
  let local
  let next
  try {
    local = JSON.parse(await fs.readFile(file, 'utf8'))
    next = JSON.parse(incoming.toString('utf8'))
  } catch {
    return false
  }
  const localRows = Array.isArray(local?.rows) ? local.rows : Array.isArray(local) ? local : null
  const nextRows = Array.isArray(next?.rows) ? next.rows : Array.isArray(next) ? next : null
  if (!localRows || !nextRows) return false
  const keyOf = row => JSON.stringify([row && row.file, row && row.symbol, row && row.savedAt, row && row.at])
  const have = new Set(localRows.map(keyOf))
  const extra = nextRows.filter(row => !have.has(keyOf(row)))
  if (!extra.length) return false
  const rows = localRows.concat(extra)
  await writeNew(file, Buffer.from(JSON.stringify({ schema: 1, rows }, null, 2) + '\n', 'utf8'))
  return true
}

export async function importBackupZip(dir, buf) {
  const entries = readBackupZip(buf)
  if (!entries.length || !looksLikeBackup(entries)) {
    throw new Error('这不是投资账本的数据压缩包')
  }
  await fs.mkdir(dir, { recursive: true })
  const root = path.resolve(dir)
  const result = { added: 0, merged: 0, kept: 0, skipped: 0 }
  for (const entry of entries) {
    if (entry.name === MARKER) {
      result.skipped++
      continue
    }
    const dest = path.resolve(root, ...entry.name.split('/'))
    const prefix = root.endsWith(path.sep) ? root : root + path.sep
    if (dest !== root && !dest.startsWith(prefix)) {
      throw new Error(`压缩包里有不安全的路径：${entry.name}`)
    }
    if (!(await exists(dest))) {
      await writeNew(dest, entry.data)
      result.added++
      continue
    }
    const rel = entry.name
    let changed = false
    if (rel === 'journal.jsonl') changed = await mergeJournal(dest, entry.data)
    else if (rel.startsWith('insiders/') && rel.endsWith('.json') && !path.basename(rel).startsWith('_')) {
      changed = await mergeInsiders(dest, entry.data)
    } else if (rel === 'portfolio.json') changed = await mergePortfolio(dest, entry.data)
    else if (rel === 'ttm/history.json') changed = await mergeTtmHistory(dest, entry.data)
    if (changed) result.merged++
    else result.kept++
  }
  return {
    ok: true,
    ...result,
    message: `导入完成：新增 ${result.added} 个文件，合并 ${result.merged} 个，保留本机已有 ${result.kept} 个`,
  }
}
