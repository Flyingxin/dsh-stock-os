/**
 * Independent TTM valuation band: weekly PE history, μ±σ lines, industry PE,
 * self-contained ECharts HTML (trend + distribution).
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { loadTtmMarket, requireTtmSymbol } from './market.js'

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

function vsIndustry(latest, industryPe) {
  if (latest == null || industryPe == null || industryPe <= 0) return '行业市盈率暂缺'
  const ratio = latest / industryPe
  if (ratio <= 0.9) return `低于行业约 ${round((1 - ratio) * 100, 1)}%`
  if (ratio >= 1.1) return `高于行业约 ${round((ratio - 1) * 100, 1)}%`
  return '与行业市盈率大致持平'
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

function markLine(name, value, color) {
  if (value == null) return null
  return {
    name,
    yAxis: value,
    lineStyle: { color, type: 'dashed', width: 1.8 },
    label: {
      formatter: `${name} {c}`,
      position: 'insideEndTop',
      color,
      fontSize: 11,
    },
  }
}

function buildCharts(payload, bands) {
  const weekly = payload.weekly || []
  const dates = weekly.map(r => r.date)
  const pe = weekly.map(r => {
    const v = num(r.pe)
    return v != null && v > 0 ? round(v, 3) : null
  })
  const marks = [
    markLine('高估 μ+σ', bands.high, '#dc2626'),
    markLine('正常 μ', bands.fair, '#ca8a04'),
    markLine('低估 μ−σ', bands.low, '#2563eb'),
    markLine('行业', payload.industryPe, '#16a34a'),
  ].filter(Boolean)

  const hist = buildHistogram(bands.samples || [], bands.mean, bands.std)

  return [
    {
      key: 'trend',
      title: '近五年周频 PE(TTM) 与估值带',
      read: '实线为个股周度 PE；红/黄/蓝虚线为自身五年 μ±σ；绿虚线为行业市盈率（水平）',
      wide: true,
      conclusion: `${bandPosition(bands.latest, bands)}；${vsIndustry(bands.latest, payload.industryPe)}`,
      option: {
        tooltip: { trigger: 'axis', confine: true, textStyle: { fontSize: 12 } },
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
      title: '五年周频 PE 分布（近似正态）',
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
  const industryTxt = payload.industryPe != null
    ? `${round(payload.industryPe, 2)}（${payload.industryLabel || '行业'}）`
    : '—'
  const kpis = [
    {
      k: '最新 PE(TTM)',
      v: bands.latest == null ? '—' : round(bands.latest, 2),
      d: bands.latestDate || '—',
      tone: '',
    },
    {
      k: '正常估值 μ',
      v: bands.fair == null ? '—' : round(bands.fair, 2),
      d: `σ=${bands.std == null ? '—' : round(bands.std, 2)} · n=${bands.n}`,
      tone: '',
    },
    {
      k: '低估 / 高估',
      v: bands.ok ? `${round(bands.low, 2)} / ${round(bands.high, 2)}` : '—',
      d: 'μ−σ / μ+σ',
      tone: '',
    },
    {
      k: '行业市盈率',
      v: industryTxt === '—' ? '—' : round(payload.industryPe, 2),
      d: payload.boardName
        ? `${payload.boardName} · ${payload.industryLabel || '参考'}`
        : (payload.industryLabel || '暂缺'),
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

  const summary = bands.ok
    ? `${bandPosition(bands.latest, bands)}；五年分位 ${bands.percentile}%；${vsIndustry(bands.latest, payload.industryPe)}。`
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
    <span><b>行业</b> ${escapeHtml(payload.boardName || '—')}</span>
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
  <span><i class="sw" style="border-color:#dc2626"></i>高估 μ+σ</span>
  <span><i class="sw" style="border-color:#ca8a04"></i>正常 μ</span>
  <span><i class="sw" style="border-color:#2563eb"></i>低估 μ−σ</span>
  <span><i class="sw" style="border-color:#16a34a"></i>行业市盈率</span>
</div>
<div class="grid">
${body}
</div>
<div class="note">
  <b>口径</b>：${escapeHtml((!payload.kind || payload.kind === 'A')
    ? 'A 股取东财日频 PE(TTM)；'
    : '港股/美股用东财日收盘价 ÷ 报告期 EPS(TTM) 推算日频 PE；')}按自然周取该周最后一个交易日；μ/σ 仅用正 PE 周样本；高估=μ+σ、正常=μ、低估=μ−σ；行业线取同行比较表中的行业中值（无则平均；港美暂缺）。
  <br><b>边界</b>：本页只描述相对历史带与行业线的位置，不构成买卖建议；与买前调研流水线（filings / dataset / verdict）相互独立。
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

/**
 * Pull (or reuse cache), compute bands, optionally write HTML.
 */
export async function runTtmValuation(dir, {
  symbol,
  force = false,
  path: outPath = null,
  action = 'run',
} = {}) {
  const { symbol: sym } = requireTtmSymbol(symbol)
  const market = await loadTtmMarket(dir, sym, { force: !!force, years: 5 })
  const bands = calcBands(market.weekly)
  if (!bands.ok) {
    throw new Error(
      `${sym} 有效正 PE 周样本不足（n=${bands.n}），无法计算估值带。可 force 重拉或换一只业绩稳定的标的。`,
    )
  }

  const stats = {
    mean: bands.mean,
    std: bands.std,
    latest: bands.latest,
    latestDate: bands.latestDate,
    high: bands.high,
    fair: bands.fair,
    low: bands.low,
    industryPe: market.industryPe,
    industryLabel: market.industryLabel,
    boardName: market.boardName,
    weeks: (market.weekly || []).length,
    positiveWeeks: bands.n,
    percentile: bands.percentile,
    fromCache: !!market.fromCache,
  }

  const html = buildTtmHtml(market, bands)
  if (action === 'preview') {
    return {
      ok: true,
      symbol: sym,
      name: market.name,
      chars: html.length,
      figures: 2,
      stats,
      message: `可出图：最新 PE ${round(bands.latest, 2)}，μ ${round(bands.mean, 2)} ± σ ${round(bands.std, 2)}`,
    }
  }

  const target = outPath
    ? path.resolve(outPath)
    : path.join(dir, 'reports', `${sym}-ttm.html`)
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.writeFile(target, html, 'utf8')
  return {
    ok: true,
    symbol: sym,
    name: market.name,
    path: target,
    bytes: Buffer.byteLength(html, 'utf8'),
    figures: 2,
    url: `/stock-os/reports/${path.basename(target)}`,
    stats,
    message: `TTM 估值图已生成：${target}（最新 ${round(bands.latest, 2)}，μ ${round(bands.mean, 2)}，行业 ${market.industryPe == null ? '—' : round(market.industryPe, 2)}）`,
  }
}
