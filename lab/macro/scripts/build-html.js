import fs from 'fs'
import path from 'path'
import os from 'os'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(__dirname, '..')
const dataDir = process.env.STOCK_OS_DIR || path.join(os.homedir(), '.stock-os')
const candidates = [
  path.join(dataDir, 'macro', 'macro-payload.json'),
  path.join(root, 'seed', 'macro-payload.json'),
]
let payloadFile = candidates.find((p) => fs.existsSync(p))
if (!payloadFile) {
  // Keep HTML buildable before first refresh: empty-ish seed.
  const seed = {
    asOf: new Date().toISOString(),
    sources: { helious: 'https://helious.io', fedOdds: 'https://predictionmarketspicks.com/data/fed-odds-api' },
    cpi: { unit: 'MoM %', history: [], last: {}, next: {} },
    pce: { unit: 'MoM %', history: [], last: {}, next: {} },
    nfp: { unit: 'K', history: [], last: {}, next: {} },
    unemployment: { unit: '%', history: [], last: {}, next: {} },
    fed: {
      currentMid: 3.875,
      currentRange: { low: 3.75, high: 4, label: '3.75%–4.00%' },
      note: '请先点击「手动刷新」拉取数据。运行时数据保存在 ~/.stock-os/macro/。',
      meetings: [],
    },
  }
  fs.mkdirSync(path.join(root, 'seed'), { recursive: true })
  payloadFile = path.join(root, 'seed', 'macro-payload.json')
  fs.writeFileSync(payloadFile, JSON.stringify(seed, null, 2))
}
const payload = fs.readFileSync(payloadFile, 'utf8')
console.log('embed payload from', payloadFile)

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>宏观预测 vs 实际 · 利率路径</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=DM+Serif+Display&family=Outfit:wght@300;400;500;600;700&display=swap" rel="stylesheet" />
  <script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.8/dist/chart.umd.min.js"></script>
  <style>
    :root {
      --ink: #0c1a24; --muted: #4a5d6a; --line: rgba(12,26,36,.12);
      --teal: #0f6e6a; --coral: #c45c26; --sky: #2a6f97;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: Outfit, sans-serif; color: var(--ink);
      background: #f3f0e8; line-height: 1.45;
      padding: 12px 12px 28px;
    }
    .wrap { max-width: 960px; margin: 0 auto; }
    .toolbar {
      position: sticky; top: 0; z-index: 20;
      display: flex; justify-content: space-between; align-items: center;
      gap: 8px; flex-wrap: wrap;
      background: rgba(243,240,232,.94); backdrop-filter: blur(6px);
      border-bottom: 1px solid var(--line); padding: 8px 0 10px; margin-bottom: 8px;
    }
    h1 {
      font-family: "DM Serif Display", serif; font-weight: 400;
      font-size: 1.25rem; line-height: 1.2;
    }
    .actions { display: flex; gap: 6px; flex-wrap: wrap; }
    .btn {
      font-family: inherit; font-size: .78rem; font-weight: 600;
      padding: 7px 11px; cursor: pointer; border: 1px solid var(--ink);
    }
    .btn-primary { background: var(--ink); color: #f3f0e8; }
    .btn-ghost { background: transparent; color: var(--ink); }
    .btn:disabled { opacity: .55; cursor: wait; }
    .status { font-size: .72rem; color: var(--muted); min-height: 1em; margin-bottom: 8px; }
    .status.err { color: var(--coral); }
    .status.ok { color: var(--teal); }
    .meta { font-size: .72rem; color: var(--muted); margin-bottom: 10px; }
    .meta a { color: var(--teal); }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .card {
      background: rgba(255,255,255,.7); border: 1px solid var(--line);
      padding: 10px 10px 8px;
    }
    .card.wide { grid-column: 1 / -1; }
    .card h2 { font-size: .9rem; font-weight: 600; margin-bottom: 2px; }
    .card .sub { font-size: .7rem; color: var(--muted); margin-bottom: 6px; }
    .stats { display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 6px; }
    .stat {
      background: rgba(12,26,36,.04); border: 1px solid var(--line);
      padding: 5px 7px; min-width: 84px;
    }
    .stat .k { font-size: .6rem; letter-spacing: .04em; text-transform: uppercase; color: var(--muted); font-weight: 600; }
    .stat .v { font-family: "DM Serif Display", serif; font-size: .95rem; margin-top: 1px; }
    .stat .v.up { color: var(--coral); }
    .stat .v.down { color: var(--teal); }
    .stat .v.wait { color: var(--sky); }
    .chart-box { position: relative; height: 150px; }
    .chart-box.fed { height: 180px; }
    .note { margin-top: 10px; font-size: .7rem; color: var(--muted); border-top: 1px solid var(--line); padding-top: 8px; }
    .modal {
      display: none; position: fixed; inset: 0; z-index: 50;
      background: rgba(12,26,36,.45); padding: 24px 12px;
    }
    .modal.open { display: flex; align-items: center; justify-content: center; }
    .modal-panel {
      width: min(980px, 100%); height: min(86vh, 900px);
      background: #f7f4ec; border: 1px solid var(--line);
      display: flex; flex-direction: column; overflow: hidden;
    }
    .modal-head {
      display: flex; justify-content: space-between; align-items: center;
      gap: 8px; padding: 10px 12px; border-bottom: 1px solid var(--line);
      background: rgba(255,255,255,.7);
    }
    .modal-head strong { font-size: .9rem; }
    .modal-panel iframe { flex: 1; width: 100%; border: 0; background: #fff; }
    @media (max-width: 720px) {
      .grid { grid-template-columns: 1fr; }
      .card.wide { grid-column: auto; }
      .chart-box { height: 140px; }
      .chart-box.fed { height: 160px; }
    }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="toolbar">
      <h1>宏观预测 vs 实际 · 利率路径</h1>
      <div class="actions">
        <button class="btn btn-ghost" id="btn-tide" type="button">美联储议息 / 美元潮汐</button>
        <button class="btn btn-primary" id="refresh" type="button">手动刷新</button>
      </div>
    </div>
    <p class="status" id="status"></p>
    <p class="meta" id="meta"></p>

    <div class="grid">
      <section class="card wide">
        <h2>未来三次美联储基准利率（目标区间）</h2>
        <div class="sub">按期货最可能结果平移官方区间（±25 / ±50bp）；虚线为概率加权中枢</div>
        <div class="stats" id="stats-fed"></div>
        <div class="chart-box fed"><canvas id="chart-fed"></canvas></div>
      </section>

      <section class="card">
        <h2>CPI（环比 %）</h2>
        <div class="sub">上次公布 vs 共识 · 下次预测</div>
        <div class="stats" id="stats-cpi"></div>
        <div class="chart-box"><canvas id="chart-cpi"></canvas></div>
      </section>

      <section class="card">
        <h2>PCE（环比 %）</h2>
        <div class="sub">美联储官方通胀口径</div>
        <div class="stats" id="stats-pce"></div>
        <div class="chart-box"><canvas id="chart-pce"></canvas></div>
      </section>

      <section class="card">
        <h2>非农就业 NFP（千人）</h2>
        <div class="sub">与失业率同日发布</div>
        <div class="stats" id="stats-nfp"></div>
        <div class="chart-box"><canvas id="chart-nfp"></canvas></div>
      </section>

      <section class="card">
        <h2>失业率（%）</h2>
        <div class="sub">就业形势报告 · 家庭调查</div>
        <div class="stats" id="stats-unemp"></div>
        <div class="chart-box"><canvas id="chart-unemp"></canvas></div>
      </section>
    </div>
    <p class="note" id="note"></p>
  </div>

  <div class="modal" id="tide-modal" aria-hidden="true">
    <div class="modal-panel" role="dialog" aria-modal="true" aria-label="美联储议息时间线与美元潮汐">
      <div class="modal-head">
        <strong>美联储议息时间线 · 美元潮汐</strong>
        <button class="btn btn-ghost" id="tide-close" type="button">关闭</button>
      </div>
      <iframe id="tide-frame" title="美联储议息时间线与美元潮汐" src="about:blank"></iframe>
    </div>
  </div>

  <script id="payload" type="application/json">${payload.replace(/</g, '\\u003c')}</script>
  <script>
    const charts = {};
    const statusEl = document.getElementById('status');
    const refreshBtn = document.getElementById('refresh');
    const cls = (a, f) => (a == null || f == null) ? 'wait' : (a > f ? 'up' : (a < f ? 'down' : ''));

    const baseOpts = {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { labels: { boxWidth: 10, font: { family: 'Outfit', size: 10 } } },
        tooltip: { callbacks: { label: (c) => c.dataset.label + ': ' + (c.parsed.y == null ? '—' : c.parsed.y) } }
      },
      scales: {
        x: { ticks: { maxRotation: 0, autoSkipPadding: 6, font: { size: 9 } }, grid: { color: 'rgba(12,26,36,.06)' } },
        y: { ticks: { font: { size: 9 } }, grid: { color: 'rgba(12,26,36,.08)' } }
      }
    };

    function destroyCharts() {
      Object.keys(charts).forEach((k) => { charts[k]?.destroy?.(); delete charts[k]; });
    }

    function stats(el, block, unit) {
      const last = block.last || {};
      const next = block.next || {};
      const surprise = (last.actual != null && last.forecast != null)
        ? ((last.actual - last.forecast) >= 0 ? '+' : '') + (last.actual - last.forecast).toFixed(2) + unit
        : '—';
      el.innerHTML = [
        ['上次实际', last.actual != null ? last.actual + unit : '—', cls(last.actual, last.forecast)],
        ['上次预测', last.forecast != null ? last.forecast + unit : '—', ''],
        ['惊喜', surprise, cls(last.actual, last.forecast)],
        ['下次预测', next.forecast != null ? next.forecast + unit : '待公布', 'wait'],
      ].map(([k,v,c]) => '<div class="stat"><div class="k">' + k + '</div><div class="v ' + c + '">' + v + '</div></div>').join('');
    }

    function seriesWithForecast(history, last, next) {
      const labels = history.map(h => h.date);
      const actual = history.map(h => h.value);
      const forecast = history.map(() => null);
      if (history.length) forecast[forecast.length - 1] = last?.forecast ?? null;
      if (next && next.forecast != null) {
        labels.push((next.when ? next.when.slice(0, 10) : 'next') + ' 预测');
        actual.push(null);
        forecast.push(next.forecast);
      }
      return { labels, actual, forecast };
    }

    function lineChart(canvasId, labels, datasets, options) {
      charts[canvasId] = new Chart(document.getElementById(canvasId), {
        type: 'line', data: { labels, datasets }, options: options || baseOpts
      });
    }

    function mkPair(history, last, next, actualColor, forecastColor) {
      const s = seriesWithForecast(history, last, next);
      return {
        labels: s.labels,
        datasets: [
          { label: '实际值', data: s.actual, borderColor: actualColor, backgroundColor: actualColor, tension: 0.25, spanGaps: false, pointRadius: 2, borderWidth: 2 },
          { label: '共识预测', data: s.forecast, borderColor: forecastColor, backgroundColor: forecastColor, borderDash: [5, 4], tension: 0, spanGaps: true, pointRadius: 4, pointStyle: 'rectRot', borderWidth: 2 }
        ]
      };
    }

    function renderAll(DATA) {
      destroyCharts();
      document.getElementById('meta').innerHTML =
        '快照：' + new Date(DATA.asOf).toLocaleString('zh-CN', { hour12: false }) +
        ' · <a href="' + DATA.sources.helious + '" target="_blank" rel="noreferrer">Helious</a> / ' +
        '<a href="' + DATA.sources.fedOdds + '" target="_blank" rel="noreferrer">Fed odds</a>';
      document.getElementById('note').textContent = DATA.fed.note;

      const cur = DATA.fed.currentRange || { low: 3.75, high: 4, label: '3.75%–4.00%' };
      document.getElementById('stats-fed').innerHTML = [
        ['当前区间', cur.label, ''],
        ...DATA.fed.meetings.map(m => [m.label, (m.targetRange && m.targetRange.label) || (m.impliedMid + '%'), (m.modeBp > 0) ? 'up' : ((m.modeBp < 0) ? 'down' : '')])
      ].map(([k,v,c]) => '<div class="stat"><div class="k">' + k + '</div><div class="v ' + c + '">' + v + '</div></div>').join('');

      lineChart('chart-fed',
        ['当前', ...DATA.fed.meetings.map(m => m.label)],
        [
          { label: '区间下限 (%)', data: [cur.low, ...DATA.fed.meetings.map(m => m.targetRange ? m.targetRange.low : null)], borderColor: '#0f6e6a', backgroundColor: 'rgba(15,110,106,.15)', tension: 0.15, pointRadius: 3, borderWidth: 2, fill: '+1' },
          { label: '区间上限 (%)', data: [cur.high, ...DATA.fed.meetings.map(m => m.targetRange ? m.targetRange.high : null)], borderColor: '#c45c26', backgroundColor: 'rgba(196,92,38,.08)', tension: 0.15, pointRadius: 3, borderWidth: 2, fill: false },
          { label: '概率加权中枢 (%)', data: [DATA.fed.currentMid, ...DATA.fed.meetings.map(m => m.impliedMid)], borderColor: '#0c1a24', borderDash: [6, 4], tension: 0.15, pointRadius: 3, borderWidth: 1.5, fill: false }
        ],
        {
          ...baseOpts,
          plugins: {
            ...baseOpts.plugins,
            tooltip: {
              callbacks: {
                label: (c) => c.dataset.label + ': ' + (c.parsed.y == null ? '—' : Number(c.parsed.y).toFixed(2) + '%'),
                afterBody: (items) => {
                  const i = items[0].dataIndex;
                  if (i === 0) return ['官方区间：' + cur.label];
                  const m = DATA.fed.meetings[i - 1];
                  if (!m) return [];
                  return ['官方区间：' + (m.targetRange ? m.targetRange.label : '—'), '最可能：' + (m.modeOutcome || '—') + ' (' + Math.round((m.modeProb || 0) * 100) + '%)'];
                }
              }
            }
          },
          scales: {
            x: baseOpts.scales.x,
            y: { ticks: { font: { size: 9 }, callback: (v) => Number(v).toFixed(2) + '%' }, grid: { color: 'rgba(12,26,36,.08)' } }
          }
        }
      );

      stats(document.getElementById('stats-cpi'), DATA.cpi, '%');
      { const p = mkPair(DATA.cpi.history, DATA.cpi.last, DATA.cpi.next, '#c45c26', '#2a6f97'); lineChart('chart-cpi', p.labels, p.datasets); }
      stats(document.getElementById('stats-pce'), DATA.pce, '%');
      { const p = mkPair(DATA.pce.history, DATA.pce.last, DATA.pce.next, '#0f6e6a', '#a8841a'); lineChart('chart-pce', p.labels, p.datasets); }
      stats(document.getElementById('stats-nfp'), DATA.nfp, 'K');
      { const p = mkPair(DATA.nfp.history, DATA.nfp.last, null, '#0f6e6a', '#c45c26'); lineChart('chart-nfp', p.labels, p.datasets); }
      stats(document.getElementById('stats-unemp'), DATA.unemployment, '%');
      { const p = mkPair(DATA.unemployment.history, DATA.unemployment.last, null, '#2a6f97', '#c45c26'); lineChart('chart-unemp', p.labels, p.datasets); }
    }

    function setStatus(msg, kind) {
      statusEl.textContent = msg || '';
      statusEl.className = 'status' + (kind ? ' ' + kind : '');
    }

    function apiCandidates(kind) {
      const list = [];
      if (location.pathname.includes('/stock-os/')) list.push('/stock-os/api/macro/' + kind);
      if (location.protocol.startsWith('http')) {
        list.push('/api/macro/' + kind);
        if (kind === 'refresh') list.push('/api/refresh');
        if (kind === 'payload') list.push('/api/payload');
      }
      list.push('http://127.0.0.1:8787/api/macro/' + kind);
      if (kind === 'refresh') list.push('http://127.0.0.1:8787/api/refresh');
      return list;
    }

    async function fetchJson(urls, method) {
      let lastErr = null;
      for (const url of urls) {
        try {
          const res = await fetch(url, { method: method || 'GET', cache: 'no-store' });
          const text = await res.text();
          let json;
          try { json = JSON.parse(text); } catch { throw new Error(text.slice(0, 180) || res.statusText); }
          if (!res.ok) throw new Error(json.error || res.statusText);
          return json.payload || json;
        } catch (e) { lastErr = e; }
      }
      throw lastErr || new Error('request failed');
    }

    async function refresh() {
      refreshBtn.disabled = true;
      setStatus('正在拉取最新数据到 ~/.stock-os/macro …');
      try {
        const data = await fetchJson(apiCandidates('refresh'), 'POST');
        renderAll(data);
        const where = (data.storage && data.storage.dir) ? data.storage.dir : '~/.stock-os/macro';
        setStatus('已刷新并写入 ' + where + ' · ' + new Date(data.asOf).toLocaleString('zh-CN', { hour12: false }), 'ok');
      } catch (e) {
        setStatus(String(e.message || e), 'err');
      } finally {
        refreshBtn.disabled = false;
      }
    }

    async function boot() {
      const embedded = JSON.parse(document.getElementById('payload').textContent);
      try {
        const live = await fetchJson(apiCandidates('payload'), 'GET');
        renderAll(live);
        setStatus('已加载 ~/.stock-os/macro 中的数据；可点右上角手动刷新', 'ok');
      } catch (e) {
        renderAll(embedded);
        setStatus('尚未找到本地缓存，显示内置快照。请点「手动刷新」写入 ~/.stock-os/macro');
      }
    }

    // tide modal
    const modal = document.getElementById('tide-modal');
    const frame = document.getElementById('tide-frame');
    function tideSrc() {
      if (location.pathname.includes('/stock-os/')) return '/stock-os/macro/fomc-timeline.html';
      return new URL('fomc-timeline.html', location.href).href;
    }
    function openTide() {
      frame.src = tideSrc();
      modal.classList.add('open');
      modal.setAttribute('aria-hidden', 'false');
    }
    function closeTide() {
      modal.classList.remove('open');
      modal.setAttribute('aria-hidden', 'true');
      frame.src = 'about:blank';
    }
    document.getElementById('btn-tide').addEventListener('click', openTide);
    document.getElementById('tide-close').addEventListener('click', closeTide);
    modal.addEventListener('click', (e) => { if (e.target === modal) closeTide(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeTide(); });

    refreshBtn.addEventListener('click', refresh);
    boot();
  </script>
</body>
</html>
`

fs.writeFileSync(path.join(root, 'forecast-charts.html'), html)
console.log('wrote', path.join(root, 'forecast-charts.html'))
