/**
 * Independent TTM valuation band: weekly PE history, μ±σ lines, industry PE,
 * self-contained ECharts HTML (trend + distribution).
 * One HTML file per symbol. The page can change the year window and refresh quotes.
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'
import {
  loadTtmMarket,
  requireTtmSymbol,
  normalizeTtmYears,
  TTM_YEARS,
  TTM_YEARS_MIN,
  TTM_YEARS_MAX,
} from './market.js'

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

function safeJson(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

/**
 * Keep weekly points from the last sample backward `years` calendar years.
 * Shorter history is returned as-is.
 */
export function sliceWeeklyByYears(weekly, years) {
  const y = normalizeTtmYears(years)
  const rows = (weekly || []).filter(r => r && r.date)
  if (!rows.length) return []
  const latest = rows[rows.length - 1].date
  const end = new Date(`${latest}T00:00:00Z`)
  if (Number.isNaN(end.getTime())) return rows
  end.setUTCFullYear(end.getUTCFullYear() - y)
  const cutoff = end.toISOString().slice(0, 10)
  const sliced = rows.filter(r => r.date >= cutoff)
  return sliced.length ? sliced : rows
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

function legendItems(bands, unit) {
  return [
    {
      color: '#dc2626',
      text: `高估 μ+σ${bands.highPrice != null ? ` · ≈${formatPrice(bands.highPrice, unit)}` : ''}`,
    },
    {
      color: '#ca8a04',
      text: `正常 μ${bands.fairPrice != null ? ` · ≈${formatPrice(bands.fairPrice, unit)}` : ''}`,
    },
    {
      color: '#2563eb',
      text: `低估 μ−σ${bands.lowPrice != null ? ` · ≈${formatPrice(bands.lowPrice, unit)}` : ''}`,
    },
  ]
}

export function buildTtmView(payload, bands, { generatedAt = new Date().toISOString() } = {}) {
  const years = Number(payload.years) || TTM_YEARS
  const charts = buildCharts({ ...payload, years }, bands)
  const unit = bands.priceUnit || currencyUnit(payload.kind)
  const summary = bands.ok
    ? `${bandPosition(bands.latest, bands)}；${years}年分位 ${bands.percentile}%`
      + (bands.fairPrice != null
        ? `；对应股价 低估 ${formatPrice(bands.lowPrice, unit)} / 正常 ${formatPrice(bands.fairPrice, unit)} / 高估 ${formatPrice(bands.highPrice, unit)}。`
        : '。')
    : '有效正 PE 周样本不足，未画出估值带。'
  const kpis = [
    {
      k: '最新 PE / 股价',
      v: bands.latest == null ? '—' : String(round(bands.latest, 2)),
      d: bands.latestClose != null
        ? `${formatPrice(bands.latestClose, unit)} · ${bands.latestDate || bands.priceDate || '—'}`
        : (bands.latestDate || '—'),
    },
    {
      k: '正常估值 μ',
      v: bands.fair == null ? '—' : String(round(bands.fair, 2)),
      d: bands.fairPrice != null
        ? `≈${formatPrice(bands.fairPrice, unit)} · σ=${round(bands.std, 2)}`
        : `σ=${bands.std == null ? '—' : round(bands.std, 2)} · n=${bands.n}`,
    },
    {
      k: '低估 μ−σ',
      v: bands.low == null ? '—' : String(round(bands.low, 2)),
      d: bands.lowPrice != null ? `≈${formatPrice(bands.lowPrice, unit)}` : '—',
    },
    {
      k: '高估 μ+σ',
      v: bands.high == null ? '—' : String(round(bands.high, 2)),
      d: bands.highPrice != null ? `≈${formatPrice(bands.highPrice, unit)}` : '—',
    },
  ]
  return {
    symbol: payload.symbol || '',
    name: payload.name || '',
    kind: payload.kind || 'A',
    boardName: payload.boardName || '',
    source: payload.source || '',
    years,
    yearsMin: TTM_YEARS_MIN,
    yearsMax: TTM_YEARS_MAX,
    weeks: (payload.weekly || []).length,
    positiveWeeks: bands.n,
    fetchedAt: payload.fetchedAt || null,
    generatedAt,
    spanText: payload.spanStart && payload.spanEnd
      ? `${payload.spanStart} → ${payload.spanEnd}`
      : '—',
    summary,
    kpis,
    legend: legendItems(bands, unit),
    charts: charts.map(c => ({
      key: c.key,
      title: c.title,
      read: c.read,
      conclusion: c.conclusion,
      wide: !!c.wide,
      option: c.option,
    })),
    noteAshare: !payload.kind || payload.kind === 'A',
    derived: payload.source === 'eastmoney-derived',
  }
}

export function buildTtmHtml(payload, bands, opts) {
  return renderTtmHtml(buildTtmView(payload, bands, opts))
}

function browserScript(view) {
  return [
    '<script>',
    'var VIEW = ' + safeJson(view) + ';',
    'var charts = {};',
    'var inflight = false;',
    'var refreshPending = false;',
    'function apiUrls() {',
    '  var urls = [];',
    '  if (location.pathname.indexOf("/stock-os/") >= 0) urls.push("/stock-os/api/ttm");',
    '  if (location.protocol.indexOf("http") === 0) urls.push("/api/ttm");',
    '  return urls;',
    '}',
    'function setStatus(msg, kind) {',
    '  var el = document.getElementById("status");',
    '  if (!el) return;',
    '  el.textContent = msg || "";',
    '  el.className = "status" + (kind ? " " + kind : "");',
    '}',
    'function fmtTime(iso) {',
    '  if (!iso) return "—";',
    '  var d = new Date(iso);',
    '  if (isNaN(d.getTime())) return String(iso);',
    '  return d.toLocaleString("zh-CN", { hour12: false });',
    '}',
    'function render(view) {',
    '  VIEW = view;',
    '  var title = document.getElementById("page-title");',
    '  if (title) title.textContent = (view.name || view.symbol || "") + " · TTM估值";',
    '  document.title = (view.symbol || "") + " " + (view.name || "") + " · TTM估值";',
    '  var summary = document.getElementById("summary");',
    '  if (summary) summary.textContent = view.summary || "";',
    '  var kpis = view.kpis || [];',
    '  for (var i = 0; i < kpis.length; i++) {',
    '    var v = document.getElementById("kpi-v-" + i);',
    '    var d = document.getElementById("kpi-d-" + i);',
    '    if (v) v.textContent = kpis[i].v;',
    '    if (d) d.textContent = kpis[i].d;',
    '  }',
    '  var legend = document.getElementById("legend");',
    '  if (legend) {',
    '    while (legend.firstChild) legend.removeChild(legend.firstChild);',
    '    (view.legend || []).forEach(function (item) {',
    '      var span = document.createElement("span");',
    '      var sw = document.createElement("i");',
    '      sw.className = "sw";',
    '      sw.style.borderColor = item.color;',
    '      span.appendChild(sw);',
    '      span.appendChild(document.createTextNode(item.text));',
    '      legend.appendChild(span);',
    '    });',
    '  }',
    '  var yearsEl = document.getElementById("meta-years");',
    '  if (yearsEl) yearsEl.textContent = String(view.years);',
    '  var fetched = document.getElementById("meta-fetched");',
    '  if (fetched) fetched.textContent = fmtTime(view.fetchedAt);',
    '  var weeks = document.getElementById("meta-weeks");',
    '  if (weeks) weeks.textContent = (view.weeks || 0) + "（有效正 PE " + (view.positiveWeeks || 0) + "）";',
    '  var gen = document.getElementById("meta-gen");',
    '  if (gen) gen.textContent = fmtTime(view.generatedAt);',
    '  var spanEl = document.getElementById("meta-span");',
    '  if (spanEl) spanEl.textContent = view.spanText || "—";',
    '  var range = document.getElementById("years-range");',
    '  var num = document.getElementById("years-num");',
    '  if (range && document.activeElement !== range) range.value = view.years;',
    '  if (num && document.activeElement !== num) num.value = view.years;',
    '  (view.charts || []).forEach(function (c) {',
    '    var titleEl = document.getElementById("title-" + c.key);',
    '    var read = document.getElementById("read-" + c.key);',
    '    var cc = document.getElementById("cc-" + c.key);',
    '    if (titleEl) titleEl.textContent = c.title;',
    '    if (read) read.textContent = "读法：" + c.read;',
    '    if (cc) cc.textContent = c.conclusion;',
    '  });',
    '  if (!window.echarts) {',
    '    document.querySelectorAll(".chart").forEach(function (el) {',
    '      el.style.padding = "16px";',
    '      el.style.color = "#8b94a3";',
    '      el.style.fontSize = "12.5px";',
    '      el.textContent = "需要联网加载 ECharts 才能画图；上方摘要仍有效。";',
    '    });',
    '    return;',
    '  }',
    '  (view.charts || []).forEach(function (c) {',
    '    var el = document.getElementById("ch-" + c.key);',
    '    if (!el) return;',
    '    try {',
    '      if (!charts[c.key]) {',
    '        el.textContent = "";',
    '        el.style.padding = "";',
    '        charts[c.key] = echarts.init(el, null, { renderer: "canvas" });',
    '        window.addEventListener("resize", function () { if (charts[c.key]) charts[c.key].resize(); });',
    '      }',
    '      charts[c.key].setOption(c.option, true);',
    '    } catch (err) {',
    '      el.textContent = "图表渲染失败：" + err.message;',
    '    }',
    '  });',
    '}',
    'function clampYears(raw) {',
    '  var min = VIEW.yearsMin || 1;',
    '  var max = VIEW.yearsMax || 10;',
    '  var n = Math.round(Number(raw));',
    '  if (!isFinite(n)) n = VIEW.years || 8;',
    '  if (n < min) n = min;',
    '  if (n > max) n = max;',
    '  return n;',
    '}',
    'function syncInputs(y) {',
    '  var range = document.getElementById("years-range");',
    '  var num = document.getElementById("years-num");',
    '  if (range) range.value = y;',
    '  if (num) num.value = y;',
    '}',
    'function setBusy(on) {',
    '  ["refresh", "years-range", "years-num"].forEach(function (id) {',
    '    var el = document.getElementById(id);',
    '    if (el) el.disabled = on;',
    '  });',
    '}',
    'async function postLive(years, force) {',
    '  var urls = apiUrls();',
    '  if (!urls.length) throw new Error("请通过 stock-os 打开此页后再调整");',
    '  var last = null;',
    '  for (var i = 0; i < urls.length; i++) {',
    '    try {',
    '      var res = await fetch(urls[i], {',
    '        method: "POST",',
    '        credentials: "same-origin",',
    '        headers: { "content-type": "application/json" },',
    '        cache: "no-store",',
    '        body: JSON.stringify({ symbol: VIEW.symbol, years: years, force: !!force, action: "live" })',
    '      });',
    '      var text = await res.text();',
    '      var json;',
    '      try { json = JSON.parse(text); } catch (e) { throw new Error(text.slice(0, 180) || res.statusText); }',
    '      if (!res.ok || !json.ok) throw new Error(json.error || res.statusText);',
    '      if (!json.view) throw new Error(json.message || "没有返回图表数据");',
    '      return json;',
    '    } catch (e) { last = e; }',
    '  }',
    '  throw last || new Error("请求失败");',
    '}',
    'async function applyYears(years, force) {',
    '  var y = clampYears(years);',
    '  syncInputs(y);',
    '  if (!force && Number(VIEW.years) === y) {',
    '    setStatus("当前已是近 " + y + " 年", "ok");',
    '    return;',
    '  }',
    '  if (inflight) return;',
    '  inflight = true;',
    '  setBusy(true);',
    '  setStatus(force ? "正在重新拉取行情…" : "正在按近 " + y + " 年重算…");',
    '  try {',
    '    var json = await postLive(y, force);',
    '    render(json.view);',
    '    setStatus(json.message || (force ? "已刷新" : "已更新时间范围"), "ok");',
    '  } catch (e) {',
    '    syncInputs(VIEW.years);',
    '    setStatus(String((e && e.message) || e), "err");',
    '  } finally {',
    '    inflight = false;',
    '    setBusy(false);',
    '  }',
    '}',
    'function bind() {',
    '  var range = document.getElementById("years-range");',
    '  var num = document.getElementById("years-num");',
    '  var btn = document.getElementById("refresh");',
    '  if (range) {',
    '    range.addEventListener("input", function () { if (num) num.value = range.value; });',
    '    range.addEventListener("change", function () { applyYears(range.value, false); });',
    '  }',
    '  if (num) {',
    '    num.addEventListener("change", function () {',
    '      var y = clampYears(num.value);',
    '      num.value = y;',
    '      if (range) range.value = y;',
    '      if (refreshPending) return;',
    '      applyYears(y, false);',
    '    });',
    '  }',
    '  if (btn) {',
    '    btn.addEventListener("mousedown", function () { refreshPending = true; });',
    '    btn.addEventListener("click", function () {',
    '      refreshPending = false;',
    '      var y = clampYears((num && num.value) || (range && range.value));',
    '      applyYears(y, true);',
    '    });',
    '  }',
    '  window.addEventListener("mouseup", function () {',
    '    setTimeout(function () { refreshPending = false; }, 0);',
    '  });',
    '  if (location.protocol === "file:") setStatus("时间范围和手动刷新需要从 stock-os 打开此页");',
    '}',
    'bind();',
    'function boot() { render(VIEW); }',
    'if (document.readyState === "complete") boot(); else window.addEventListener("load", boot);',
    '</script>',
  ].join('\n')
}

function renderTtmHtml(view) {
  const stamp = view.generatedAt
    ? new Date(view.generatedAt).toLocaleString('zh-CN', { hour12: false })
    : '—'
  const fetched = view.fetchedAt
    ? new Date(view.fetchedAt).toLocaleString('zh-CN', { hour12: false })
    : '—'
  const weeksLabel = `${view.weeks}（有效正 PE ${view.positiveWeeks}）`
  const body = (view.charts || []).map((c, i) => {
    const no = String(i + 1).padStart(2, '0')
    return `<article class="card${c.wide ? ' wide' : ''}">
  <div class="ct"><span class="no">${no}</span><span id="title-${c.key}">${escapeHtml(c.title)}</span></div>
  <div class="chart" id="ch-${c.key}" data-key="${c.key}"></div>
  <div class="read" id="read-${c.key}">读法：${escapeHtml(c.read)}</div>
  <div class="cc"><i class="dot"></i><span id="cc-${c.key}">${escapeHtml(c.conclusion)}</span></div>
</article>`
  }).join('\n')
  const kpis = (view.kpis || []).map((k, i) => `  <div class="kpi"><div class="k">${escapeHtml(k.k)}</div><div class="v" id="kpi-v-${i}">${escapeHtml(String(k.v))}</div><div class="d" id="kpi-d-${i}">${escapeHtml(k.d)}</div></div>`).join('\n')
  const legend = (view.legend || []).map(item => `  <span><i class="sw" style="border-color:${escapeHtml(item.color)}"></i>${escapeHtml(item.text)}</span>`).join('\n')
  const noteLead = view.noteAshare
    ? 'A 股取东财日频 PE(TTM) 与收盘价；'
    : '港股/美股用东财日收盘价 ÷ 报告期 EPS(TTM) 推算日频 PE；'

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(view.symbol || '')} ${escapeHtml(view.name || '')} · TTM估值</title>
<style>
:root{--txt:#16181d;--sub:#5b6472;--mute:#8b94a3;--line:#e6e9ef;--bg:#f5f6f8;--card:#fff;--self:#0f172a;--good:#16a34a;--warn:#ca8a04;--bad:#dc2626;--blue:#2563eb}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--txt);font:14px/1.65 -apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
.wrap{max-width:1280px;margin:0 auto;padding:22px 26px 70px}
header{display:flex;flex-direction:column;align-items:stretch;gap:8px;padding-bottom:12px;border-bottom:1px solid var(--line)}
.head-row{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:12px 18px}
h1{font-size:23px;margin:0}
.controls{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.controls label{display:inline-flex;align-items:center;gap:8px;color:var(--sub);font-size:12.5px}
.controls input[type=range]{width:148px;accent-color:#0f172a}
.controls input[type=number]{width:68px;border:1px solid var(--line);border-radius:8px;padding:5px 8px;font:inherit;color:var(--txt);background:#fff}
.btn{border:1px solid var(--line);background:#fff;color:var(--txt);border-radius:8px;padding:6px 12px;font:inherit;font-size:12.5px;cursor:pointer}
.btn:hover{border-color:#cbd2dc}
.btn:disabled{opacity:.55;cursor:progress}
.btn.primary{background:var(--self);color:#fff;border-color:var(--self)}
.status{min-height:1.4em;font-size:12px;color:var(--mute)}
.status.ok{color:var(--good)}
.status.err{color:var(--bad)}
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
@media(max-width:820px){.grid,.band{grid-template-columns:1fr}.wrap{padding:16px}.controls input[type=range]{width:120px}}
</style>
</head>
<body>
<div class="wrap">
<header>
  <div class="head-row">
    <h1 id="page-title">${escapeHtml(view.name || view.symbol || '')} · TTM估值</h1>
    <div class="controls">
      <label>
        <span>时间范围</span>
        <input id="years-range" type="range" min="${view.yearsMin}" max="${view.yearsMax}" step="1" value="${view.years}" aria-label="时间范围（年）">
        <input id="years-num" type="number" min="${view.yearsMin}" max="${view.yearsMax}" step="1" value="${view.years}" inputmode="numeric" aria-label="回溯年数">
        <span>年</span>
      </label>
      <button class="btn primary" id="refresh" type="button">手动刷新</button>
    </div>
  </div>
  <div class="meta">
    <span><b>代码</b> ${escapeHtml(view.symbol || '—')}</span>
    <span><b>回溯</b> <span id="meta-years">${escapeHtml(String(view.years))}</span> 年</span>
    <span><b>板块</b> ${escapeHtml(view.boardName || '—')}</span>
    <span><b>周样本</b> <span id="meta-weeks">${escapeHtml(weeksLabel)}</span></span>
    <span><b>样本区间</b> <span id="meta-span">${escapeHtml(view.spanText || '—')}</span></span>
    <span><b>行情抓取</b> <span id="meta-fetched">${escapeHtml(fetched)}</span></span>
    <span><b>生成</b> <span id="meta-gen">${escapeHtml(stamp)}</span></span>
  </div>
  <div id="status" class="status">拖动时间范围会重算图表；点「手动刷新」重新拉取行情。</div>
</header>
<div class="summary" id="summary">${escapeHtml(view.summary)}</div>
<div class="band">
${kpis}
</div>
<div class="legend-row" id="legend">
${legend}
</div>
<div class="grid">
${body}
</div>
<div class="note">
  <b>口径</b>：${escapeHtml(noteLead)}按自然周取该周最后一个交易日；μ/σ 仅用正 PE 周样本；高估=μ+σ、正常=μ、低估=μ−σ；对应股价 = 估值带 PE ×（最新收盘价 / 最新 PE）。
  <br><b>更新</b>：拖动时间范围只按已有行情重算这一份报告；「手动刷新」会重新向东方财富拉取近 ${TTM_YEARS_MAX} 年数据，再按当前窗口出图。同一标的不会因为换年数或重新生成而多出一份报告。
  <br><b>边界</b>：本页只描述相对自身历史估值带的位置，不构成买卖建议；与买前调研流水线（filings / dataset / verdict）相互独立。
</div>
<footer>由 stock-os TTM 估值模块生成 · 数据源东方财富${view.derived ? '（价格/EPS 推算）' : ''}</footer>
</div>
<script src="https://cdn.jsdelivr.net/npm/echarts@5.5.0/dist/echarts.min.js"></script>
${browserScript(view)}
</body>
</html>`
}

function ttmHistoryPath(dir) {
  return path.join(dir, 'ttm', 'history.json')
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

function rowIsLatest(row) {
  const parsed = parseTtmReportName(row && row.file)
  return !!(parsed && parsed.latest)
}

/** >0 when a should win over b. Canonical SYMBOL-ttm.html beats stamped snapshots. */
function preferTtmRow(a, b) {
  const aLatest = rowIsLatest(a)
  const bLatest = rowIsLatest(b)
  if (aLatest !== bLatest) return aLatest ? 1 : -1
  const ta = Date.parse(a.generatedAt) || a.mtimeMs || 0
  const tb = Date.parse(b.generatedAt) || b.mtimeMs || 0
  if (ta !== tb) return ta - tb
  return 0
}

function combineTtmRows(primary, secondary) {
  if (!secondary) return primary
  if (!primary) return secondary
  return {
    ...secondary,
    ...primary,
    symbol: String(primary.symbol || secondary.symbol || '').toUpperCase(),
    name: primary.name || secondary.name || null,
    years: primary.years != null ? primary.years : (secondary.years != null ? secondary.years : null),
    stats: primary.stats || secondary.stats || null,
    url: primary.url || secondary.url,
    file: primary.file || secondary.file,
    generatedAt: primary.generatedAt || secondary.generatedAt,
  }
}

/** One card per symbol. Different years or generation times do not create extra rows. */
export function collapseTtmHistoryRows(rows) {
  const best = new Map()
  for (const row of rows || []) {
    if (!row || !row.symbol) continue
    const sym = String(row.symbol).toUpperCase()
    const curr = { ...row, symbol: sym }
    const prev = best.get(sym)
    if (!prev) {
      best.set(sym, curr)
      continue
    }
    const primary = preferTtmRow(curr, prev) > 0 ? curr : prev
    const secondary = primary === curr ? prev : curr
    best.set(sym, combineTtmRows(primary, secondary))
  }
  return [...best.values()]
}

/**
 * List TTM report history (index + scanned report files), newest first.
 * One row per symbol.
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

  const rows = collapseTtmHistoryRows(
    [...map.values()].filter(r => r && parseTtmReportName(r.file)),
  ).sort((a, b) => {
    const ta = Date.parse(a.generatedAt) || a.mtimeMs || 0
    const tb = Date.parse(b.generatedAt) || b.mtimeMs || 0
    return tb - ta
  })
  const lim = Math.max(1, Math.min(200, Number(limit) || 50))
  return {
    ok: true,
    count: Math.min(rows.length, lim),
    total: rows.length,
    rows: rows.slice(0, lim),
  }
}

async function removeOtherTtmReports(dir, sym, keepName) {
  const reports = path.join(dir, 'reports')
  let names = []
  try {
    names = await fs.readdir(reports)
  } catch (error) {
    if (error && error.code === 'ENOENT') return []
    throw error
  }
  const removed = []
  for (const name of names) {
    if (keepName && name === keepName) continue
    const parsed = parseTtmReportName(name)
    if (!parsed || parsed.symbol !== sym) continue
    try {
      await fs.unlink(path.join(reports, name))
      removed.push(name)
    } catch (error) {
      if (!(error && error.code === 'ENOENT')) throw error
    }
  }
  return removed
}

export async function removeTtmHistory(dir, { id = null, file = null } = {}) {
  const key = String(file || id || '').trim()
  if (!key) throw new Error('缺少 id/file')
  const parsed = parseTtmReportName(path.basename(key))
  if (!parsed) throw new Error(`不是 TTM 报告文件：${key}`)

  const removedFiles = await removeOtherTtmReports(dir, parsed.symbol, null)
  const rows = (await readHistoryIndex(dir)).filter(r => {
    if (!r) return false
    if (String(r.symbol || '').toUpperCase() === parsed.symbol) return false
    const name = parseTtmReportName(r.file || '')
    return !(name && name.symbol === parsed.symbol)
  })
  await writeHistoryIndex(dir, rows)
  return {
    ok: true,
    removed: parsed.file,
    removedFiles,
    symbol: parsed.symbol,
    message: `已删除 ${parsed.symbol} 的 TTM 报告`,
  }
}

async function recordTtmHistory(dir, entry) {
  const rows = await readHistoryIndex(dir)
  const sym = String(entry.symbol || '').toUpperCase()
  const next = [entry, ...rows.filter(r => {
    if (!r) return false
    if (r.file && r.file === entry.file) return false
    if (sym && String(r.symbol || '').toUpperCase() === sym) return false
    return true
  })].slice(0, 200)
  await writeHistoryIndex(dir, next)
  return entry
}

function liveMessage({ force, fromCache, stale, years, fetchedAt }) {
  const when = fetchedAt
    ? new Date(fetchedAt).toLocaleString('zh-CN', { hour12: false })
    : '—'
  if (force) return `已重新拉取行情（${when}），并按近 ${years} 年更新图表`
  if (fromCache && stale) return `已按近 ${years} 年重算。行情仍是 ${when} 的缓存，可点「手动刷新」更新`
  if (fromCache) return `已按近 ${years} 年重算估值带（行情 ${when}，未重新拉取）`
  return `已拉取行情（${when}），并按近 ${years} 年更新图表`
}

/**
 * Pull (or reuse cache), compute bands, optionally write one HTML per symbol.
 * `action=live` is the in-report year window / manual refresh: it rewrites the
 * same file and returns a view the page can paint without a reload.
 */
export async function runTtmValuation(dir, {
  symbol,
  force = false,
  path: outPath = null,
  action = 'run',
  years: yearsRaw = TTM_YEARS,
} = {}) {
  const { symbol: sym } = requireTtmSymbol(symbol)
  const viewYears = normalizeTtmYears(yearsRaw)
  const live = action === 'live'
  const market = await loadTtmMarket(dir, sym, {
    force: !!force,
    years: force ? TTM_YEARS_MAX : viewYears,
    allowStale: live && !force,
    fillTo: action === 'preview' ? viewYears : TTM_YEARS_MAX,
  })
  const fullWeekly = market.weekly || []
  const weekly = sliceWeeklyByYears(fullWeekly, viewYears)
  const bands = attachBandPrices(calcBands(weekly), weekly, { kind: market.kind })
  if (!bands.ok) {
    throw new Error(
      `${sym} 近 ${viewYears} 年有效正 PE 周样本不足（n=${bands.n}），无法计算估值带。可手动刷新或换一只业绩稳定的标的。`,
    )
  }

  const unit = bands.priceUnit || currencyUnit(market.kind)
  const stats = {
    years: viewYears,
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
    weeks: weekly.length,
    positiveWeeks: bands.n,
    percentile: bands.percentile,
    fromCache: !!market.fromCache,
    stale: !!market.stale,
  }
  const viewPayload = {
    ...market,
    years: viewYears,
    weekly,
    spanStart: fullWeekly[0]?.date || null,
    spanEnd: fullWeekly[fullWeekly.length - 1]?.date || null,
  }
  const priceMsg = bands.fairPrice != null
    ? `，对应股价 低估 ${formatPrice(bands.lowPrice, unit)} / 正常 ${formatPrice(bands.fairPrice, unit)} / 高估 ${formatPrice(bands.highPrice, unit)}`
    : ''
  if (action === 'preview') {
    const html = buildTtmHtml(viewPayload, bands)
    return {
      ok: true,
      symbol: sym,
      name: market.name,
      chars: html.length,
      figures: 2,
      stats,
      message: `可出图：近${viewYears}年 · 最新 PE ${round(bands.latest, 2)}，μ ${round(bands.mean, 2)} ± σ ${round(bands.std, 2)}${priceMsg}`,
    }
  }

  let generatedAt = new Date()
  if (live && !force) {
    const prev = (await readHistoryIndex(dir)).find(r => r
      && String(r.symbol || '').toUpperCase() === sym
      && r.generatedAt)
    if (prev) {
      const kept = new Date(prev.generatedAt)
      if (!Number.isNaN(kept.getTime())) generatedAt = kept
    }
  }

  const view = buildTtmView(viewPayload, bands, { generatedAt: generatedAt.toISOString() })
  const html = renderTtmHtml(view)
  const reports = path.join(dir, 'reports')
  await fs.mkdir(reports, { recursive: true })

  let target
  let historyFile
  if (outPath) {
    target = path.resolve(outPath)
    await fs.mkdir(path.dirname(target), { recursive: true })
    await fs.writeFile(target, html, 'utf8')
    historyFile = path.basename(target)
    const parsedOut = parseTtmReportName(historyFile)
    if (parsedOut && parsedOut.latest && path.resolve(path.dirname(target)) === path.resolve(reports)) {
      await removeOtherTtmReports(dir, sym, historyFile)
    }
  } else {
    const latestName = `${sym}-ttm.html`
    const latestPath = path.join(reports, latestName)
    await fs.writeFile(latestPath, html, 'utf8')
    await removeOtherTtmReports(dir, sym, latestName)
    target = latestPath
    historyFile = latestName
  }

  const entry = {
    id: historyFile,
    symbol: sym,
    name: market.name || null,
    years: viewYears,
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

  const message = live
    ? liveMessage({
      force: !!force,
      fromCache: !!market.fromCache,
      stale: !!market.stale,
      years: viewYears,
      fetchedAt: market.fetchedAt,
    })
    : `TTM 估值图已生成：${target}（近${viewYears}年 · 最新 ${round(bands.latest, 2)}，μ ${round(bands.mean, 2)}${priceMsg}）。页内可改时间范围或手动刷新。`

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
    ...(live ? { view, fromCache: !!market.fromCache, stale: !!market.stale } : {}),
    message,
  }
}
