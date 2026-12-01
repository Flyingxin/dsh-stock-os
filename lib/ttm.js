/**
 * Independent TTM valuation band: weekly PE history, μ±σ lines, industry PE,
 * self-contained ECharts HTML (trend + distribution).
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { loadTtmMarket, requireTtmSymbol, normalizeTtmYears, TTM_YEARS } from './market.js'

const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const round = (v, d = 2) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d)

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
}

function percentile(sortedAsc, value) {
  if (!sortedAsc.length || value == null) return null
  const below = sortedAsc.filter(v => v < value).length
  return Math.round((below / sortedAsc.length) * 100)
}

/** Sample mean / std (n−1) over positive finite PE weeks. */
export function calcBands(weekly) {
  const samples = (weekly || []).map(r => num(r.pe)).filter(v => v != null && v > 0)
  const n = samples.length
  if (n < 2) {
    return {
      ok: false,
      n,
      mean: null,
      std: null,
      high: null,
      fair: null,
      low: null,
      latest: null,
      latestDate: null,
      percentile: null,
      samples,
    }
  }
  const mean = samples.reduce((a, b) => a + b, 0) / n
  const variance = samples.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)
  const std = Math.sqrt(variance)
  const high = mean + std
  const fair = mean
  const low = mean - std

  let latest = null
  let latestDate = null
  for (let i = (weekly || []).length - 1; i >= 0; i -= 1) {
    const pe = num(weekly[i].pe)
    if (pe != null && pe > 0) {
      latest = pe
      latestDate = weekly[i].date
      break
    }
  }
  const sorted = [...samples].sort((a, b) => a - b)
  return {
    ok: true,
    n,
    mean: round(mean, 4),
    std: round(std, 4),
    high: round(high, 4),
    fair: round(fair, 4),
    low: round(low, 4),
    latest: round(latest, 4),
    latestDate,
    percentile: percentile(sorted, latest),
    samples,
  }
}

function bandPosition(latest, { high, fair, low }) {
  if (latest == null || fair == null) return '样本不足，无法定位'
  if (high != null && latest >= high) return '处于自身历史高估带（≥ μ+σ）'
  if (low != null && latest <= low) return '处于自身历史低估带（≤ μ−σ）'
  return '处于自身历史正常估值带（μ±σ 之间）'
}

function currencyUnit(kind) {
  if (kind === 'HK') return '港元'
  if (kind === 'US') return '美元'
  return '元'
}

/**
 * Map PE bands → implied prices via latest close / PE (= EPS TTM).
 * price@band = bandPe × (close / latestPe)
 */
export function attachBandPrices(bands, weekly, { kind = 'A' } = {}) {
  const unit = currencyUnit(kind)
  let close = null
  let pe = null
  let date = null
  for (let i = (weekly || []).length - 1; i >= 0; i -= 1) {
    const c = num(weekly[i].close)
    const p = num(weekly[i].pe)
    if (c != null && c > 0 && p != null && p > 0) {
      close = c
      pe = p
      date = weekly[i].date
      break
    }
  }
  if (close == null || pe == null || !(pe > 0)) {
    return {
      ...bands,
      latestClose: null,
      eps: null,
      highPrice: null,
      fairPrice: null,
      lowPrice: null,
      priceUnit: unit,
      priceDate: null,
    }
  }
  const eps = close / pe
  const px = peVal => (peVal == null ? null : round(peVal * eps, 2))
  return {
    ...bands,
    latestClose: round(close, 2),
    eps: round(eps, 4),
    highPrice: px(bands.high),
    fairPrice: px(bands.fair),
    lowPrice: px(bands.low),
    priceUnit: unit,
    priceDate: date,
  }
}

function formatPrice(v, unit) {
  if (v == null) return '—'
  return `${round(v, 2)} ${unit}`
}

function buildHistogram(samples, mean, std, bins = 24) {
  if (!samples.length) return { centers: [], counts: [], density: [] }
  const min = Math.min(...samples)
  const max = Math.max(...samples)
  const width = max > min ? (max - min) / bins : 1
  const counts = Array(bins).fill(0)
  for (const v of samples) {
    let i = Math.floor((v - min) / width)
    if (i >= bins) i = bins - 1
    if (i < 0) i = 0
    counts[i] += 1
  }
  const centers = counts.map((_, i) => round(min + (i + 0.5) * width, 3))
  const n = samples.length
  const density = centers.map(x => {
    if (std == null || std <= 0 || mean == null) return null
    const z = (x - mean) / std
    // Scale normal pdf to histogram counts: n * width * φ(x)
    return round(n * width * (1 / (std * Math.sqrt(2 * Math.PI))) * Math.exp(-0.5 * z * z), 3)
  })
  return { centers, counts, density, binWidth: round(width, 4) }
}

function markLine(name, value, color, priceLabel) {
  if (value == null) return null
  const pricePart = priceLabel ? `\n≈${priceLabel}` : ''
  return {
    name,
    yAxis: value,
    lineStyle: { color, type: 'dashed', width: 1.8 },
    label: {
      formatter: `${name} {c}${pricePart}`,
      position: 'insideEndTop',
      color,
      fontSize: 11,
    },
  }
}

function buildCharts(payload, bands) {
  const years = Number(payload.years) || TTM_YEARS
  const weekly = payload.weekly || []
  const dates = weekly.map(r => r.date)
  const pe = weekly.map(r => {
    const v = num(r.pe)
    return v != null && v > 0 ? round(v, 3) : null
  })
  const unit = bands.priceUnit || currencyUnit(payload.kind)
  const marks = [
    markLine('高估 μ+σ', bands.high, '#dc2626', bands.highPrice != null ? `${bands.highPrice}${unit}` : null),
    markLine('正常 μ', bands.fair, '#ca8a04', bands.fairPrice != null ? `${bands.fairPrice}${unit}` : null),
    markLine('低估 μ−σ', bands.low, '#2563eb', bands.lowPrice != null ? `${bands.lowPrice}${unit}` : null),
  ].filter(Boolean)

  const hist = buildHistogram(bands.samples || [], bands.mean, bands.std)
  const priceHint = bands.fairPrice != null
    ? `对应股价：低估 ${formatPrice(bands.lowPrice, unit)} / 正常 ${formatPrice(bands.fairPrice, unit)} / 高估 ${formatPrice(bands.highPrice, unit)}（按最新收盘与 PE 反推 EPS）`
    : '暂无收盘价，未能标定估值带对应股价'

  return [
    {
      key: 'trend',
      title: `近${years}年周频 PE(TTM) 与估值带`,
      read: `实线为个股周度 PE；红/黄/蓝虚线为自身${years}年 μ±σ，旁注为该 PE 对应的股价`,
      wide: true,
      conclusion: `${bandPosition(bands.latest, bands)}；${priceHint}`,
      option: {
        tooltip: { trigger: 'axis', confine: true, textStyle: { fontSize: 12 } },
        legend: {
          top: 0,
          right: 0,
          itemWidth: 10,
          itemHeight: 10,
          textStyle: { color: '#5b6472', fontSize: 11.5 },
        },
        grid: { left: 52, right: 28, top: 44, bottom: 36 },
        xAxis: {
          type: 'category',
          data: dates,
          boundaryGap: false,
          axisLine: { lineStyle: { color: '#e6e9ef' } },
          axisTick: { show: false },
          axisLabel: {
            color: '#8b94a3',
            fontSize: 10.5,
            hideOverlap: true,
          },
        },
        yAxis: {
          type: 'value',
          name: 'PE(TTM)',
          nameTextStyle: { color: '#8b94a3', fontSize: 11 },
          splitLine: { lineStyle: { color: '#eef1f5' } },
          axisLabel: { color: '#8b94a3', fontSize: 11 },
        },
        series: [
          {
            name: 'PE(TTM)',
            type: 'line',
            data: pe,
            connectNulls: false,
            showSymbol: false,
            itemStyle: { color: '#0f172a' },
            lineStyle: { width: 2.2, color: '#0f172a' },
            markLine: {
              symbol: 'none',
              silent: true,
              data: marks.map(m => ({
                name: m.name,
                yAxis: m.yAxis,
                lineStyle: m.lineStyle,
                label: m.label,
              })),
            },
          },
        ],
      },
    },
    {
      key: 'dist',
      title: `${years}年周频 PE 分布（近似正态）`,
      read: '柱为历史周频样本直方图；曲线为以 μ、σ 拟合的正态密度（按柱宽缩放）。适合业绩稳定高分红标的的读法',
      conclusion: bands.ok
        ? `n=${bands.n}，μ=${round(bands.mean, 2)}，σ=${round(bands.std, 2)}；最新落在 ${bands.percentile}% 分位`
        : '有效正 PE 样本不足，无法拟合分布',
      option: {
        tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, confine: true, textStyle: { fontSize: 12 } },
        legend: {
          top: 0,
          right: 0,
          itemWidth: 10,
          itemHeight: 10,
          textStyle: { color: '#5b6472', fontSize: 11.5 },
        },
        grid: { left: 52, right: 28, top: 36, bottom: 36 },
        xAxis: {
          type: 'category',
          data: hist.centers.map(String),
          axisLabel: { color: '#8b94a3', fontSize: 10.5, hideOverlap: true },
          axisTick: { show: false },
          axisLine: { lineStyle: { color: '#e6e9ef' } },
        },
        yAxis: {
          type: 'value',
          name: '周数',
          nameTextStyle: { color: '#8b94a3', fontSize: 11 },
          splitLine: { lineStyle: { color: '#eef1f5' } },
          axisLabel: { color: '#8b94a3', fontSize: 11 },
        },
        series: [
          {
            name: '周频样本',
            type: 'bar',
            data: hist.counts,
            itemStyle: { color: '#94a3b8', borderRadius: [3, 3, 0, 0] },
            barMaxWidth: 18,
          },
          {
            name: '正态拟合',
            type: 'line',
            data: hist.density,
            smooth: true,
            showSymbol: false,
            itemStyle: { color: '#ca8a04' },
            lineStyle: { width: 2.2, color: '#ca8a04' },
          },
        ],
      },
    },
  ]
}

export function buildTtmHtml(payload, bands, { generatedAt = new Date().toISOString() } = {}) {
  const charts = buildCharts(payload, bands)
  const stamp = new Date(generatedAt).toLocaleString('zh-CN', { hour12: false })
  const unit = bands.priceUnit || currencyUnit(payload.kind)
  const kpis = [
    {
      k: '最新 PE / 股价',
      v: bands.latest == null ? '—' : round(bands.latest, 2),
      d: bands.latestClose != null
        ? `${formatPrice(bands.latestClose, unit)} · ${bands.latestDate || bands.priceDate || '—'}`
        : (bands.latestDate || '—'),
      tone: '',
    },
    {
      k: '正常估值 μ',
      v: bands.fair == null ? '—' : round(bands.fair, 2),
      d: bands.fairPrice != null
        ? `≈${formatPrice(bands.fairPrice, unit)} · σ=${round(bands.std, 2)}`
        : `σ=${bands.std == null ? '—' : round(bands.std, 2)} · n=${bands.n}`,
      tone: '',
    },
    {
      k: '低估 μ−σ',
      v: bands.low == null ? '—' : round(bands.low, 2),
      d: bands.lowPrice != null ? `≈${formatPrice(bands.lowPrice, unit)}` : '—',
      tone: '',
    },
    {
      k: '高估 μ+σ',
      v: bands.high == null ? '—' : round(bands.high, 2),
      d: bands.highPrice != null ? `≈${formatPrice(bands.highPrice, unit)}` : '—',
      tone: '',
    },
  ]

  const body = charts.map((c, i) => {
    const no = String(i + 1).padStart(2, '0')
    return `<article class="card${c.wide ? ' wide' : ''}">
  <div class="ct"><span class="no">${no}</span>${escapeHtml(c.title)}</div>
  <div class="chart" id="ch-${c.key}" data-key="${c.key}"></div>
  <div class="read">读法：${escapeHtml(c.read)}</div>
  <div class="cc"><i class="dot"></i>${escapeHtml(c.conclusion)}</div>
</article>`
  }).join('\n')

  const years = Number(payload.years) || TTM_YEARS
  const summary = bands.ok
    ? `${bandPosition(bands.latest, bands)}；${years}年分位 ${bands.percentile}%`
      + (bands.fairPrice != null
        ? `；对应股价 低估 ${formatPrice(bands.lowPrice, unit)} / 正常 ${formatPrice(bands.fairPrice, unit)} / 高估 ${formatPrice(bands.highPrice, unit)}。`
        : '。')
    : '有效正 PE 周样本不足，未画出估值带。'

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(payload.symbol || '')} ${escapeHtml(payload.name || '')} · TTM估值</title>
<style>
:root{--txt:#16181d;--sub:#5b6472;--mute:#8b94a3;--line:#e6e9ef;--bg:#f5f6f8;--card:#fff;--self:#0f172a;--good:#16a34a;--warn:#ca8a04;--bad:#dc2626;--blue:#2563eb}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--txt);font:14px/1.65 -apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
.wrap{max-width:1280px;margin:0 auto;padding:22px 26px 70px}
header{display:flex;flex-wrap:wrap;align-items:flex-end;gap:10px 22px;padding-bottom:12px;border-bottom:1px solid var(--line)}
h1{font-size:23px;margin:0}
header .meta{color:var(--mute);font-size:12.5px;display:flex;flex-wrap:wrap;gap:12px}
header .meta b{color:var(--sub);font-weight:500}
.summary{margin:14px 0 0;padding:12px 14px;background:var(--card);border:1px solid var(--line);border-radius:10px;font-size:13.5px;color:var(--sub)}
.band{margin:14px 0 4px;display:grid;grid-template-columns:repeat(4,1fr);gap:12px}
.kpi{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:11px 14px}
.kpi .k{font-size:12px;color:var(--mute)}
.kpi .v{font-size:22px;font-weight:650}
.kpi .d{font-size:11.5px;color:var(--mute)}
.legend-row{display:flex;flex-wrap:wrap;gap:14px;margin:10px 0 0;font-size:12px;color:var(--sub)}
.legend-row span{display:inline-flex;align-items:center;gap:6px}
.sw{width:18px;height:0;border-top:2px dashed;display:inline-block}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:16px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px 10px;display:flex;flex-direction:column}
.card.wide{grid-column:1/-1}
.ct{font-size:13.5px;font-weight:600;display:flex;align-items:baseline;gap:8px;margin-bottom:2px}
.ct .no{font-size:11.5px;color:#fff;background:var(--self);border-radius:4px;padding:0 6px}
.chart{height:280px;width:100%}
.card.wide .chart{height:340px}
.read{font-size:12px;color:var(--mute);margin:2px 2px 4px}
.cc{font-size:12.8px;color:var(--sub);display:flex;align-items:center;gap:7px;border-top:1px dashed var(--line);padding-top:7px}
.dot{width:7px;height:7px;border-radius:50%;background:var(--self);flex:none}
.note{margin-top:22px;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 16px;font-size:12.5px;color:var(--sub)}
.note b{color:var(--txt)}
footer{margin-top:26px;color:var(--mute);font-size:11.5px}
@media(max-width:820px){.grid,.band{grid-template-columns:1fr}.wrap{padding:16px}}
</style>
</head>
<body>
<div class="wrap">
<header>
  <h1>${escapeHtml(payload.name || payload.symbol || '')} · TTM估值</h1>
  <div class="meta">
    <span><b>代码</b> ${escapeHtml(payload.symbol || '—')}</span>
    <span><b>回溯</b> ${escapeHtml(String(years))} 年</span>
    <span><b>板块</b> ${escapeHtml(payload.boardName || '—')}</span>
    <span><b>周样本</b> ${escapeHtml(String((payload.weekly || []).length))}（有效正 PE ${escapeHtml(String(bands.n))}）</span>
    <span><b>行情抓取</b> ${escapeHtml(payload.fetchedAt ? new Date(payload.fetchedAt).toLocaleString('zh-CN', { hour12: false }) : '—')}</span>
    <span><b>生成</b> ${escapeHtml(stamp)}</span>
  </div>
</header>
<div class="summary">${escapeHtml(summary)}</div>
<div class="band">
${kpis.map(k => `  <div class="kpi"><div class="k">${escapeHtml(k.k)}</div><div class="v">${escapeHtml(String(k.v))}</div><div class="d">${escapeHtml(k.d)}</div></div>`).join('\n')}
</div>
<div class="legend-row">
  <span><i class="sw" style="border-color:#dc2626"></i>高估 μ+σ${bands.highPrice != null ? ` · ≈${escapeHtml(formatPrice(bands.highPrice, unit))}` : ''}</span>
  <span><i class="sw" style="border-color:#ca8a04"></i>正常 μ${bands.fairPrice != null ? ` · ≈${escapeHtml(formatPrice(bands.fairPrice, unit))}` : ''}</span>
  <span><i class="sw" style="border-color:#2563eb"></i>低估 μ−σ${bands.lowPrice != null ? ` · ≈${escapeHtml(formatPrice(bands.lowPrice, unit))}` : ''}</span>
</div>
<div class="grid">
${body}
</div>
<div class="note">
  <b>口径</b>：${escapeHtml((!payload.kind || payload.kind === 'A')
    ? 'A 股取东财日频 PE(TTM) 与收盘价；'
    : '港股/美股用东财日收盘价 ÷ 报告期 EPS(TTM) 推算日频 PE；')}按自然周取该周最后一个交易日；μ/σ 仅用正 PE 周样本；高估=μ+σ、正常=μ、低估=μ−σ；对应股价 = 估值带 PE ×（最新收盘价 / 最新 PE）。
  <br><b>边界</b>：本页只描述相对自身历史估值带的位置，不构成买卖建议；与买前调研流水线（filings / dataset / verdict）相互独立。
</div>
<footer>由 stock-os TTM 估值模块生成 · 数据源东方财富${payload.source === 'eastmoney-derived' ? '（价格/EPS 推算）' : ''}</footer>
</div>
<script src="https://cdn.jsdelivr.net/npm/echarts@5.5.0/dist/echarts.min.js"></script>
<script>
const CH = ${JSON.stringify(charts.map(c => ({ key: c.key, option: c.option })))};
function boot(){
  if(!window.echarts){ document.querySelectorAll('.chart').forEach(el=>{ el.innerHTML='<div style="padding:16px;color:#8b94a3;font-size:12.5px;line-height:1.7">需要联网加载 ECharts 才能画图；上方摘要仍有效。</div>'; }); return; }
  CH.forEach(function(c){
    var el = document.querySelector('.chart[data-key="'+c.key+'"]');
    if(!el) return;
    try{
      var chart = echarts.init(el, null, {renderer:'canvas'});
      chart.setOption(c.option);
      window.addEventListener('resize', function(){ chart.resize(); });
    }catch(e){ el.innerHTML='<div style="padding:16px;color:#dc2626;font-size:12px">图表渲染失败：'+e.message+'</div>'; }
  });
}
if(document.readyState==='complete') boot(); else window.addEventListener('load', boot);
</script>
</body>
</html>`
}

function ttmHistoryPath(dir) {
  return path.join(dir, 'ttm', 'history.json')
}

function stampLocal(d = new Date()) {
  const p = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

function reportUrl(fileName) {
  return `/stock-os/reports/${fileName}`
}

async function readHistoryIndex(dir) {
  try {
    const text = await fs.readFile(ttmHistoryPath(dir), 'utf8')
    const json = JSON.parse(text)
    return Array.isArray(json?.rows) ? json.rows : Array.isArray(json) ? json : []
  } catch (error) {
    if (error && error.code === 'ENOENT') return []
    throw error
  }
}

async function writeHistoryIndex(dir, rows) {
  const file = ttmHistoryPath(dir)
  await fs.mkdir(path.dirname(file), { recursive: true })
  const tmp = file + '.tmp'
  await fs.writeFile(tmp, JSON.stringify({ schema: 1, rows }, null, 2) + '\n', 'utf8')
  await fs.rename(tmp, file)
}

/**
 * Parse report names under reports/:
 * - `600519.SH-ttm.html` / `600519.SH-ttm-20261201-134500.html`
 * - `600519.SH.ttm.html` / `600519.SH.ttm.20261201-134500.html`
 */
function parseTtmReportName(fileName) {
  const s = String(fileName || '')
  let m = s.match(/^(.+)-ttm(?:-(\d{8}-\d{6}))?\.html$/i)
  if (m) {
    return { symbol: m[1].toUpperCase(), stamp: m[2] || null, file: s, latest: !m[2], style: 'dash' }
  }
  m = s.match(/^(.+)\.ttm(?:\.(\d{8}-\d{6}))?\.html$/i)
  if (m) {
    return { symbol: m[1].toUpperCase(), stamp: m[2] || null, file: s, latest: !m[2], style: 'dot' }
  }
  return null
}

async function scanReportFiles(dir) {
  const reports = path.join(dir, 'reports')
  let names = []
  try {
    names = await fs.readdir(reports)
  } catch (error) {
    if (error && error.code === 'ENOENT') return []
    throw error
  }
  const out = []
  for (const name of names) {
    const parsed = parseTtmReportName(name)
    if (!parsed) continue
    let st
    try {
      st = await fs.stat(path.join(reports, name))
    } catch {
      continue
    }
    if (!st.isFile()) continue
    out.push({
      id: name,
      symbol: parsed.symbol,
      name: null,
      years: null,
      generatedAt: (parsed.stamp
        ? `${parsed.stamp.slice(0, 4)}-${parsed.stamp.slice(4, 6)}-${parsed.stamp.slice(6, 8)}T${parsed.stamp.slice(9, 11)}:${parsed.stamp.slice(11, 13)}:${parsed.stamp.slice(13, 15)}`
        : st.mtime.toISOString()),
      file: name,
      url: reportUrl(name),
      latest: parsed.latest,
      bytes: st.size,
      mtimeMs: st.mtimeMs,
      stats: null,
      source: 'scan',
    })
  }
  return out
}

/**
 * List TTM report history (index + scanned report files), newest first.
 */
export async function listTtmHistory(dir, { symbol = null, limit = 50 } = {}) {
  const want = symbol ? requireTtmSymbol(symbol).symbol : null
  const indexed = await readHistoryIndex(dir)
  const scanned = await scanReportFiles(dir)
  const map = new Map()

  for (const row of scanned) {
    if (want && row.symbol !== want) continue
    map.set(row.file, row)
  }
  for (const row of indexed) {
    if (!row || !row.file) continue
    const sym = String(row.symbol || '').toUpperCase()
    if (want && sym !== want) continue
    const prev = map.get(row.file) || {}
    map.set(row.file, {
      ...prev,
      ...row,
      symbol: sym || prev.symbol,
      url: row.url || reportUrl(row.file),
      source: 'index',
    })
  }

  // Prefer the canonical latest file per symbol; keep stamped snapshots as extra cards.
  // If only `SYMBOL-ttm.html` / `SYMBOL.ttm.html` exists, it still shows.
  const rows = [...map.values()]
    .filter(r => r && parseTtmReportName(r.file))
    .sort((a, b) => {
      const ta = Date.parse(a.generatedAt) || a.mtimeMs || 0
      const tb = Date.parse(b.generatedAt) || b.mtimeMs || 0
      if (tb !== ta) return tb - ta
      // latest alias before unrelated
      return Number(!!b.latest) - Number(!!a.latest)
    })
  const lim = Math.max(1, Math.min(200, Number(limit) || 50))
  return {
    ok: true,
    count: Math.min(rows.length, lim),
    total: rows.length,
    rows: rows.slice(0, lim),
  }
}

export async function removeTtmHistory(dir, { id = null, file = null } = {}) {
  const key = String(file || id || '').trim()
  if (!key) throw new Error('缺少 id/file')
  const parsed = parseTtmReportName(key)
  if (!parsed) throw new Error(`不是 TTM 报告文件：${key}`)

  const abs = path.join(dir, 'reports', parsed.file)
  try {
    await fs.unlink(abs)
  } catch (error) {
    if (!(error && error.code === 'ENOENT')) throw error
  }

  const rows = (await readHistoryIndex(dir)).filter(r => r && r.file !== parsed.file && r.id !== parsed.file)
  await writeHistoryIndex(dir, rows)
  return { ok: true, removed: parsed.file, message: `已删除 ${parsed.file}` }
}

async function recordTtmHistory(dir, entry) {
  const rows = await readHistoryIndex(dir)
  const next = [entry, ...rows.filter(r => r && r.file !== entry.file)].slice(0, 200)
  await writeHistoryIndex(dir, next)
  return entry
}

/**
 * Pull (or reuse cache), compute bands, optionally write HTML.
 */
export async function runTtmValuation(dir, {
  symbol,
  force = false,
  path: outPath = null,
  action = 'run',
  years: yearsRaw = TTM_YEARS,
} = {}) {
  const { symbol: sym } = requireTtmSymbol(symbol)
  const years = normalizeTtmYears(yearsRaw)
  const market = await loadTtmMarket(dir, sym, { force: !!force, years })
  const bands = attachBandPrices(calcBands(market.weekly), market.weekly, { kind: market.kind })
  if (!bands.ok) {
    throw new Error(
      `${sym} 有效正 PE 周样本不足（n=${bands.n}），无法计算估值带。可 force 重拉或换一只业绩稳定的标的。`,
    )
  }

  const unit = bands.priceUnit || currencyUnit(market.kind)
  const stats = {
    years,
    mean: bands.mean,
    std: bands.std,
    latest: bands.latest,
    latestDate: bands.latestDate,
    latestClose: bands.latestClose,
    high: bands.high,
    fair: bands.fair,
    low: bands.low,
    highPrice: bands.highPrice,
    fairPrice: bands.fairPrice,
    lowPrice: bands.lowPrice,
    priceUnit: unit,
    boardName: market.boardName,
    weeks: (market.weekly || []).length,
    positiveWeeks: bands.n,
    percentile: bands.percentile,
    fromCache: !!market.fromCache,
  }

  const html = buildTtmHtml(market, bands)
  const priceMsg = bands.fairPrice != null
    ? `，对应股价 低估 ${formatPrice(bands.lowPrice, unit)} / 正常 ${formatPrice(bands.fairPrice, unit)} / 高估 ${formatPrice(bands.highPrice, unit)}`
    : ''
  if (action === 'preview') {
    return {
      ok: true,
      symbol: sym,
      name: market.name,
      chars: html.length,
      figures: 2,
      stats,
      message: `可出图：近${years}年 · 最新 PE ${round(bands.latest, 2)}，μ ${round(bands.mean, 2)} ± σ ${round(bands.std, 2)}${priceMsg}`,
    }
  }

  const generatedAt = new Date()
  const stamp = stampLocal(generatedAt)
  const reports = path.join(dir, 'reports')
  await fs.mkdir(reports, { recursive: true })

  let target
  let historyFile
  if (outPath) {
    target = path.resolve(outPath)
    await fs.mkdir(path.dirname(target), { recursive: true })
    await fs.writeFile(target, html, 'utf8')
    historyFile = path.basename(target)
  } else {
    const latestName = `${sym}-ttm.html`
    const versionedName = `${sym}-ttm-${stamp}.html`
    const latestPath = path.join(reports, latestName)
    const versionedPath = path.join(reports, versionedName)
    await fs.writeFile(versionedPath, html, 'utf8')
    await fs.writeFile(latestPath, html, 'utf8')
    target = versionedPath
    historyFile = versionedName
  }

  const entry = {
    id: historyFile,
    symbol: sym,
    name: market.name || null,
    years,
    generatedAt: generatedAt.toISOString(),
    file: historyFile,
    url: reportUrl(historyFile),
    latestUrl: reportUrl(`${sym}-ttm.html`),
    bytes: Buffer.byteLength(html, 'utf8'),
    stats: {
      years: stats.years,
      latest: stats.latest,
      latestDate: stats.latestDate,
      mean: stats.mean,
      std: stats.std,
      low: stats.low,
      fair: stats.fair,
      high: stats.high,
      lowPrice: stats.lowPrice,
      fairPrice: stats.fairPrice,
      highPrice: stats.highPrice,
      priceUnit: stats.priceUnit,
      percentile: stats.percentile,
    },
  }
  await recordTtmHistory(dir, entry)

  return {
    ok: true,
    symbol: sym,
    name: market.name,
    path: target,
    file: historyFile,
    bytes: entry.bytes,
    figures: 2,
    url: entry.url,
    latestUrl: entry.latestUrl,
    history: entry,
    stats,
    message: `TTM 估值图已生成：${target}（近${years}年 · 最新 ${round(bands.latest, 2)}，μ ${round(bands.mean, 2)}${priceMsg}）`,
  }
}
