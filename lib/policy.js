/**
 * 政策日历：抓取国务院政策文件库 / 中国政府网要闻，合并后写入本地。
 * Runtime payload: ~/.stock-os/macro/policy-calendar.json
 *
 * 筛选、去重、分类与 lab/policy-calendar.html 中的浏览器版本逐行对应；
 * 关键词表和内置快照直接读取该 HTML，两边不会各改一份。
 */
import { existsSync, readFileSync, unlinkSync, writeFileSync, mkdirSync, renameSync } from 'node:fs'
import path from 'node:path'
import { macroDir } from './treasury.js'

export function policyPayloadPath(dataDir) {
  return path.join(macroDir(dataDir), 'policy-calendar.json')
}

let pageCache = null
function page(labDir) {
  const file = path.join(labDir, 'policy-calendar.html')
  if (pageCache?.file === file) return pageCache
  const html = readFileSync(file, 'utf8')
  const seed = html.match(/<script type="application\/json" id="seed">([\s\S]*?)<\/script>/)
  const keys = html.match(/keys=(\{[\s\S]*?\}),domains=base\.domains/)
  if (!seed || !keys) throw new Error('policy-calendar.html 中找不到内置快照或关键词表')
  pageCache = { file, base: JSON.parse(seed[1]), keys: JSON.parse(keys[1]) }
  return pageCache
}

const validDay = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s
const stamp = iso => new Date(new Date(iso).getTime() + 28800000).toISOString().slice(0, 16).replace('T', ' ')
const clean = (s, n = 300) => String(s || '').replace(/<[^>]+>/g, '').replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim().slice(0, n)
function urlOf(raw) { try { const u = new URL(String(raw)); if (['https:', 'http:'].includes(u.protocol) && !u.username && !u.password && /(^|\.)gov\.cn$/i.test(u.hostname)) return u.href } catch {} return '' }
const classifier = keys => txt => Object.keys(keys).filter(k => keys[k].some(key => (k === 'consume' ? txt.replace(/消费税|应税消费品/g, '') : k === 'appliance' ? txt.replaceAll('国家电网', '') : txt).includes(key)))
const normTitle = t => t.replace(/[\s“”‘’《》「」：:，。、]/g, '')
const idOf = x => x.url ? x.url.replace(/^https?:/, '').replace(/[#?].*/, '').replace(/\/$/, '') : normTitle(x.title)

function dedupe(rows, keys) {
  const classify = classifier(keys)
  const seen = new Map(), list = []
  for (const item of rows) {
    if (!item || typeof item.title !== 'string' || !validDay(item.date)) continue
    const title = clean(item.title), url = urlOf(item.url)
    if (!title) continue
    const tags = Array.isArray(item.domains) ? item.domains.filter(k => typeof k === 'string' && Object.hasOwn(keys, k)) : []
    const obj = { title, url, date: item.date, cat: clean(item.cat, 24), summary: clean(item.summary, 480), docNo: clean(item.docNo, 100), org: clean(item.org), domains: [...new Set(tags.length ? tags : classify(title + ' ' + clean(item.summary)))] }
    const k = idOf(obj), t = normTitle(obj.title), prev = seen.get(k) || seen.get(t)
    if (prev) { prev.domains = [...new Set([...prev.domains, ...obj.domains])]; for (const f of ['url', 'summary', 'org', 'docNo']) prev[f] ||= obj[f]; continue }
    seen.set(k, obj); seen.set(t, obj); list.push(obj)
  }
  return list.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 1500)
}

function parseData(p, keys) {
  p = p?.payload || p
  if (!Array.isArray(p?.live)) throw Object.assign(new Error('请选用包含 live 列表的政策数据文件。'), { status: 400 })
  const rows = dedupe([...p.live, ...(p.domains || []).flatMap(d => d.latest || []), ...(p.fiscal?.latest || [])], keys)
  if (!rows.length || p.liveOk === false) throw Object.assign(new Error('没有有效的带日期条目，已保留原有数据。'), { status: 400 })
  const sources = (Array.isArray(p.sources) ? p.sources : []).slice(0, 100).map(x => ({ name: clean(x.name, 80), ok: !!x.ok, count: Math.max(0, Number(x.count) || 0) }))
  return { live: rows, refreshedAt: Number.isFinite(Date.parse(p.refreshedAt)) ? new Date(p.refreshedAt).toISOString() : null, sources, added: Array.isArray(p.added) ? p.added.filter(x => typeof x === 'string').slice(0, 1500) : [], origin: clean(p.origin, 40) || '导入文件' }
}

function readDate(it) {
  const date = String(it.pubtimeStr || it.DOCRELPUBTIME || '').slice(0, 10).replace(/[./]/g, '-')
  if (validDay(date)) return date
  const ts = Number(it.pubtime || it.ptime); return ts && Number.isFinite(ts) && ts < 8640000000000000 && ts > 0 ? stamp(ts < 1e11 ? ts * 1000 : ts).slice(0, 10) : ''
}

const queries = [['', 20], ['', 20, 1], ['人工智能', 10], ['算力', 8], ['智算', 6], ['新型电力系统', 8], ['新能源', 10], ['以旧换新', 10], ['智能家居', 6], ['跨境电商', 8], ['对外投资', 8], ['消费税', 8], ['出口退税', 6], ['财政', 8], ['中央经济工作会议', 10], ['政府工作报告', 8], ['就业', 8], ['要闻', 30]]

async function getSource([term, n, pageNo = 0], classify) {
  const news = term === '要闻', params = new URLSearchParams({ t: 'zhengcelibrary', q: term || '的', sort: 'pubtime', sortType: '1', p: pageNo, n, type: 'gwyzcwjk' })
  if (term) params.set('searchfield', 'title')
  const url = news ? 'https://www.gov.cn/yaowen/liebiao/YAOWENLIEBIAO.json' : 'https://sousuo.www.gov.cn/search-gov/data?' + params
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 18000)
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } })
    if (!res.ok) throw Error()
    const raw = await res.json(), rows = []
    function add(it, cat) {
      const title = clean(it.TITLE || it.title), summary = clean(it.summary, 360), date = readDate(it), url = urlOf(it.URL || it.url)
      if (!title || !validDay(date) || !url) return
      const tags = classify(title + ' ' + summary)
      rows.push({ title, summary, date, url, cat, domains: tags, docNo: clean(it.pcode), org: clean(it.puborg || it.source || (news ? '中国政府网' : '')) })
    }
    if (news) raw.slice(0, n).forEach(it => add(it, 'yaowen'))
    else for (const [cat, group] of Object.entries(raw.searchVO.catMap)) if (cat !== 'gongbao') for (const it of group.listVO || []) add(it, cat)
    if (!rows.length) throw Error()
    return rows
  } finally { clearTimeout(timer) }
}

function writePayload(dataDir, d) {
  const file = policyPayloadPath(dataDir)
  mkdirSync(path.dirname(file), { recursive: true })
  const tmp = file + '.tmp'
  writeFileSync(tmp, JSON.stringify(d, null, 2) + '\n', 'utf8')
  renameSync(tmp, file)
  return file
}

const withStorage = (dataDir, d) => ({ ...d, storage: { dir: macroDir(dataDir), file: policyPayloadPath(dataDir) } })

/** 返回本地快照；文件不存在时返回 null（页面回落到内置快照）。 */
export function readPolicyPayload(dataDir, labDir) {
  const file = policyPayloadPath(dataDir)
  if (!existsSync(file)) return null
  const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  return withStorage(dataDir, parseData({ origin: '本地快照', ...raw }, page(labDir).keys))
}

/** 页面导入 / 迁移浏览器缓存时整份保存，校验规则同页面 parseData。 */
export function savePolicyPayload(dataDir, labDir, body) {
  const d = parseData(body, page(labDir).keys)
  writePayload(dataDir, d)
  return withStorage(dataDir, d)
}

/** 「恢复内置快照」：删除本地文件，页面回到 HTML 内置数据。 */
export function resetPolicyPayload(dataDir) {
  const file = policyPayloadPath(dataDir)
  if (existsSync(file)) unlinkSync(file)
  return { ok: true, storage: { dir: macroDir(dataDir), file } }
}

export async function refreshPolicy(dataDir, labDir) {
  const { base, keys } = page(labDir)
  const classify = classifier(keys)
  const file = policyPayloadPath(dataDir)
  const data = existsSync(file)
    ? parseData({ origin: '本地快照', ...JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) }, keys)
    : parseData({ ...base, origin: '内置快照' }, keys)

  let i = 0
  const sources = [], blocks = []
  async function worker() {
    while (i < queries.length) {
      const j = i++, query = queries[j], name = query[0] || '最新文件 · 第 ' + ((query[2] || 0) + 1) + ' 页'
      try { const rows = await getSource(query, classify); blocks[j] = rows; sources[j] = { name, ok: true, count: rows.length } }
      catch { sources[j] = { name, ok: false, count: 0 } }
      await new Promise(r => setTimeout(r, 210))
    }
  }
  await Promise.all([worker(), worker(), worker()])

  const rows = blocks.flat().filter(x => x && (x.domains.length || /中央经济工作会议|全国两会|中央政治局|政府工作报告|就业|中央全会/.test(x.title)))
  const fail = sources.filter(s => !s.ok).length
  if (!rows.length) throw Object.assign(new Error('没有读到有效政策，已保留原数据。请检查网络或导入 JSON。'), { sources })
  const live = dedupe([...rows, ...data.live], keys)
  const old = new Set(data.live.flatMap(x => [idOf(x), normTitle(x.title)]))
  const added = live.filter(x => !old.has(idOf(x)) && !old.has(normTitle(x.title))).map(idOf)
  const next = { live, sources, added, refreshedAt: new Date().toISOString(), origin: fail ? '部分更新' : '联网更新' }
  writePayload(dataDir, next)
  return withStorage(dataDir, next)
}
