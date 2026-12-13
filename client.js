/**
 * Client half of dsh-stock-os.
 * Sidebar panellist entry + main page: dossiers / meetings / playbooks / journal.
 * Data comes from Host prefix /stock-os/api/* (see lib/api.js).
 */
window.__ModuleLoader__.load({
  id: 'dsh-stock-os',
  factory(require) {
    const React = require('react')
    const { useState, useEffect, useCallback, useRef, createElement: h, Fragment } = React

    const NS = 'stock-os'
    const PANEL_ID = 'stock-os'
    const API = '/stock-os'
    const NOTES_URL = '/stock-os/fin-notes.html'
    const MACRO_URL = '/stock-os/macro/forecast-charts.html'
    const LIFE_TIME_URL = '/stock-os/life-time.html'
    const STAGE_ORDER = ['idea', 'research', 'plan', 'open', 'hold', 'closed']
    const STAGE_LABEL = {
      idea: '立项',
      research: '买前调研',
      plan: '立宪法',
      open: '建仓',
      hold: '持有',
      closed: '已清仓',
    }
    const PLAYBOOK_ORDER = [
      'conductor', 'research', 'plan', 'entry', 'add', 'hold', 'reduce', 'exit', 'review',
    ]
    const PLAYBOOK_LABEL = {
      conductor: '总纲',
      research: '买前调研',
      plan: '策略宪法',
      entry: '建仓',
      add: '加仓',
      hold: '持有',
      reduce: '减仓',
      exit: '清仓',
      review: '复盘',
    }
    const READY_LABEL = {
      filings: '年报底稿',
      dataset: '五年数据',
      verdict: '买前结论',
      constitution: '策略宪法',
      drawdownPlan: '回撤预案',
      review: '复盘',
    }

    // Use only semantic --dsw-alias-* tokens so light/dark/system themes apply.
    const css = {
      page: {
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        minHeight: 0,
        background: 'var(--dsw-alias-bg-base)',
        color: 'var(--dsw-alias-label-primary)',
        colorScheme: 'light dark',
        fontFamily: 'ui-sans-serif, system-ui, sans-serif',
      },
      header: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        padding: '18px 22px 12px',
        borderBottom: '0.5px solid var(--dsw-alias-border-l1)',
      },
      title: { margin: 0, fontSize: 17, fontWeight: 650, letterSpacing: '0.01em' },
      sub: { margin: '4px 0 0', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' },
      tabs: {
        display: 'flex',
        gap: 2,
        padding: '0 22px',
        borderBottom: '0.5px solid var(--dsw-alias-border-l1)',
      },
      tab: (active) => ({
        appearance: 'none',
        border: 'none',
        borderBottom: active
          ? '2px solid var(--dsw-alias-brand-primary)'
          : '2px solid transparent',
        background: 'transparent',
        color: active
          ? 'var(--dsw-alias-label-primary)'
          : 'var(--dsw-alias-label-secondary)',
        borderRadius: 0,
        padding: '10px 14px 8px',
        fontSize: 13,
        fontWeight: active ? 600 : 500,
        cursor: 'pointer',
      }),
      body: {
        flex: 1,
        minHeight: 0,
        overflow: 'auto',
        padding: '16px 22px 28px',
      },
      grid: {
        display: 'grid',
        gridTemplateColumns: 'minmax(220px, 300px) minmax(0, 1fr)',
        gap: 16,
        alignItems: 'start',
      },
      card: {
        border: '0.5px solid var(--dsw-alias-border-l1)',
        borderRadius: 10,
        background: 'var(--dsw-alias-bg-layer-1)',
        padding: 14,
        color: 'var(--dsw-alias-label-primary)',
      },
      cardActive: {
        borderColor: 'var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-interactive-bg-active)',
      },
      hero: {
        border: '0.5px solid var(--dsw-alias-border-l2)',
        borderRadius: 12,
        background: 'var(--dsw-alias-bg-layer-1)',
        padding: '16px 18px',
        marginBottom: 14,
      },
      muted: { color: 'var(--dsw-alias-label-secondary)', fontSize: 12 },
      bodyText: { fontSize: 13, lineHeight: 1.55, color: 'var(--dsw-alias-label-primary)' },
      btn: {
        appearance: 'none',
        border: '0.5px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-primary)',
        borderRadius: 8,
        padding: '7px 12px',
        fontSize: 12,
        cursor: 'pointer',
      },
      btnPrimary: {
        appearance: 'none',
        border: 'none',
        background: 'var(--dsw-alias-brand-primary)',
        color: 'var(--dsw-alias-label-primary-foreground)',
        borderRadius: 8,
        padding: '8px 14px',
        fontSize: 13,
        cursor: 'pointer',
        fontWeight: 600,
      },
      btnGhost: {
        appearance: 'none',
        border: 'none',
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)',
        borderRadius: 6,
        padding: '2px 8px',
        fontSize: 11,
        cursor: 'pointer',
      },
      input: {
        width: '100%',
        boxSizing: 'border-box',
        border: '0.5px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-base)',
        color: 'var(--dsw-alias-label-primary)',
        borderRadius: 8,
        padding: '8px 10px',
        fontSize: 13,
      },
      chip: (tone) => ({
        display: 'inline-flex',
        alignItems: 'center',
        borderRadius: 6,
        padding: '2px 8px',
        fontSize: 11,
        lineHeight: '16px',
        fontWeight: 500,
        background: tone === 'good' ? 'color-mix(in srgb, var(--dsw-alias-state-success-primary) 16%, transparent)'
          : tone === 'warn' ? 'color-mix(in srgb, var(--dsw-alias-state-warn-primary) 16%, transparent)'
            : tone === 'bad' ? 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 16%, transparent)'
              : 'var(--dsw-alias-interactive-bg-hover)',
        color: tone === 'good' ? 'var(--dsw-alias-state-success-primary)'
          : tone === 'warn' ? 'var(--dsw-alias-state-warn-primary)'
            : tone === 'bad' ? 'var(--dsw-alias-state-error-primary)'
              : 'var(--dsw-alias-label-secondary)',
      }),
      mono: {
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        fontSize: 12,
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
        color: 'var(--dsw-alias-label-primary)',
      },
      stageRow: {
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 4,
        marginTop: 10,
      },
      stageDot: (on, current) => ({
        fontSize: 11,
        padding: '4px 9px',
        borderRadius: 6,
        border: '0.5px solid ' + (current
          ? 'var(--dsw-alias-border-l2)'
          : 'transparent'),
        background: current
          ? 'var(--dsw-alias-interactive-bg-active)'
          : on
            ? 'var(--dsw-alias-bg-layer-2)'
            : 'transparent',
        color: 'var(--dsw-alias-label-primary)',
        opacity: current ? 1 : on ? 0.72 : 0.38,
        fontWeight: current ? 650 : 500,
      }),
      readyGrid: {
        display: 'grid',
        gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
        gap: 6,
        marginTop: 12,
      },
      readyCell: (ok, warn) => ({
        border: '0.5px solid var(--dsw-alias-border-l1)',
        borderRadius: 8,
        padding: '8px 6px',
        textAlign: 'center',
        background: ok
          ? 'color-mix(in srgb, var(--dsw-alias-state-success-primary) 10%, transparent)'
          : warn
            ? 'color-mix(in srgb, var(--dsw-alias-state-warn-primary) 10%, transparent)'
            : 'var(--dsw-alias-bg-layer-2)',
        fontSize: 11,
        lineHeight: 1.35,
      }),
      danger: { color: 'var(--dsw-alias-state-error-primary)' },
      success: { color: 'var(--dsw-alias-state-success-primary)' },
      warn: { color: 'var(--dsw-alias-state-warn-primary)' },
      mdWrap: {
        fontSize: 13,
        lineHeight: 1.65,
        color: 'var(--dsw-alias-label-primary)',
      },
      empty: {
        border: '0.5px dashed var(--dsw-alias-border-l1)',
        borderRadius: 12,
        padding: '28px 20px',
        textAlign: 'center',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: 13,
        lineHeight: 1.55,
      },
    }

    const MD_CSS = `
.stock-os-md h1,.stock-os-md h2,.stock-os-md h3,.stock-os-md h4{
  margin:1.1em 0 .45em;font-weight:650;line-height:1.35;
  color:var(--dsw-alias-label-primary);
}
.stock-os-md h1{font-size:1.35em}.stock-os-md h2{font-size:1.18em}.stock-os-md h3{font-size:1.05em}
.stock-os-md p{margin:.55em 0}
.stock-os-md ul,.stock-os-md ol{margin:.45em 0;padding-left:1.35em}
.stock-os-md li{margin:.18em 0}
.stock-os-md hr{
  border:0;border-top:.5px solid var(--dsw-alias-border-l1);margin:1em 0;
}
.stock-os-md blockquote{
  margin:.65em 0;padding:.35em .85em;
  border-left:3px solid var(--dsw-alias-border-l2);
  color:var(--dsw-alias-label-secondary);
  background:var(--dsw-alias-bg-layer-2);
}
.stock-os-md code{
  font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  font-size:.92em;padding:.1em .35em;border-radius:4px;
  background:var(--dsw-alias-bg-layer-2);
}
.stock-os-md pre{
  margin:.65em 0;padding:10px 12px;border-radius:8px;overflow:auto;
  border:.5px solid var(--dsw-alias-border-l1);
  background:var(--dsw-alias-bg-layer-2);
}
.stock-os-md pre code{padding:0;background:transparent}
.stock-os-md a{color:var(--dsw-alias-brand-primary);font-weight:500;text-decoration:none}
.stock-os-md a:hover{text-decoration:underline}
.stock-os-md .tbl{overflow:auto;margin:.65em 0}
.stock-os-md table{border-collapse:collapse;width:100%;font-size:12px}
.stock-os-md th,.stock-os-md td{
  border:.5px solid var(--dsw-alias-border-l1);padding:6px 8px;text-align:left;vertical-align:top;
}
.stock-os-md th{background:var(--dsw-alias-bg-layer-2);font-weight:650}
.stock-os-md strong{font-weight:650}
`

    const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]))

    function inlineMd(text) {
      return escHtml(text)
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
        .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>')
    }

    const isTableSep = (line) => /^\s*\|?[\s:-]*-[\s|:-]*$/.test(line) && line.includes('-') && line.includes('|')

    function renderMarkdown(md) {
      const lines = String(md || '').replace(/\r\n/g, '\n').split('\n')
      const out = []
      let i = 0
      while (i < lines.length) {
        const line = lines[i]
        if (/^\s*```/.test(line)) {
          const buf = []
          i++
          while (i < lines.length && !/^\s*```/.test(lines[i])) buf.push(lines[i++])
          i++
          out.push('<pre><code>' + escHtml(buf.join('\n')) + '</code></pre>')
          continue
        }
        if (!line.trim()) { i++; continue }
        if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) { out.push('<hr>'); i++; continue }
        const heading = line.match(/^(#{1,6})\s+(.*)$/)
        if (heading) {
          const level = heading[1].length
          out.push('<h' + level + '>' + inlineMd(heading[2]) + '</h' + level + '>')
          i++
          continue
        }
        if (line.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
          const cells = (l) => l.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map((c) => c.trim())
          const head = cells(line)
          i += 2
          const body = []
          while (i < lines.length && lines[i].includes('|') && lines[i].trim()) body.push(cells(lines[i++]))
          out.push(
            '<div class="tbl"><table><thead><tr>'
            + head.map((c) => '<th>' + inlineMd(c) + '</th>').join('')
            + '</tr></thead><tbody>'
            + body.map((r) => '<tr>' + r.map((c) => '<td>' + inlineMd(c) + '</td>').join('') + '</tr>').join('')
            + '</tbody></table></div>',
          )
          continue
        }
        if (/^\s*>\s?/.test(line)) {
          const buf = []
          while (i < lines.length && /^\s*>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ''))
          out.push('<blockquote>' + buf.map(inlineMd).join('<br>') + '</blockquote>')
          continue
        }
        const ol = line.match(/^\s*(\d+)[.)]\s+(.*)$/)
        const ul = line.match(/^\s*[-*+]\s+(.*)$/)
        if (ol || ul) {
          const ordered = Boolean(ol)
          const buf = []
          while (i < lines.length) {
            const m = lines[i].match(ordered ? /^\s*(\d+)[.)]\s+(.*)$/ : /^\s*[-*+]\s+(.*)$/)
            if (!m) break
            buf.push(m[ordered ? 2 : 1])
            i++
            while (
              i < lines.length
              && /^\s{2,}\S/.test(lines[i])
              && !/^\s*[-*+]\s/.test(lines[i])
            ) {
              buf[buf.length - 1] += ' ' + lines[i++].trim()
            }
          }
          const tag = ordered ? 'ol' : 'ul'
          out.push('<' + tag + '>' + buf.map((t) => '<li>' + inlineMd(t) + '</li>').join('') + '</' + tag + '>')
          continue
        }
        const buf = [line]
        i++
        while (
          i < lines.length
          && lines[i].trim()
          && !/^(#{1,6}\s|\s*[-*+]\s|\s*\d+[.)]\s|>|\s*```)/.test(lines[i])
          && !(lines[i].includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1]))
        ) {
          buf.push(lines[i++])
        }
        out.push('<p>' + buf.map(inlineMd).join('<br>') + '</p>')
      }
      return out.join('\n')
    }

    async function api(path, options) {
      const res = await fetch(API + path, {
        credentials: 'same-origin',
        headers: options && options.body
          ? { 'content-type': 'application/json' }
          : undefined,
        ...options,
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status))
      return data
    }

    function verdictTone(status) {
      if (status === 'pass') return 'good'
      if (status === 'watch') return 'warn'
      if (status === 'fail' || status === 'suspect') return 'bad'
      return 'neutral'
    }

    function LedgerIcon({ size = 18, active }) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.6,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          style: { opacity: active ? 1 : 0.72 },
          'aria-hidden': true,
        },
        h('rect', { x: 4, y: 3, width: 16, height: 18, rx: 2 }),
        h('path', { d: 'M8 8h8M8 12h8M8 16h5' }),
      )
    }

    function Section({ title, children, right }) {
      return h('section', { style: { ...css.card, marginBottom: 12 } }, [
        h('div', {
          key: 'h',
          style: {
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 8,
            gap: 8,
          },
        }, [
          h('div', { key: 't', style: { fontSize: 13, fontWeight: 600 } }, title),
          right || null,
        ]),
        children,
      ])
    }

    function StagePipeline({ stage }) {
      const idx = STAGE_ORDER.indexOf(stage)
      return h('div', { style: css.stageRow },
        STAGE_ORDER.map((s, i) => h('span', {
          key: s,
          style: css.stageDot(i <= idx, s === stage),
          title: s,
        }, STAGE_LABEL[s] || s)),
      )
    }

    function ReadinessRow({ readiness, onJump }) {
      if (!readiness) return null
      const cells = [
        { key: 'filings', ok: readiness.filings },
        { key: 'dataset', ok: readiness.dataset },
        { key: 'verdict', ok: readiness.verdict },
        { key: 'constitution', ok: readiness.constitution },
        { key: 'drawdownPlan', ok: readiness.drawdownPlan },
        {
          key: 'review',
          ok: readiness.hasReview || (readiness.reviewDueAt && !readiness.reviewOverdue),
          warn: readiness.reviewOverdue,
        },
      ]
      return h('div', { style: css.readyGrid }, cells.map((c) => h('button', {
        key: c.key,
        type: 'button',
        style: {
          ...css.readyCell(c.ok, c.warn),
          cursor: onJump ? 'pointer' : 'default',
          color: 'inherit',
        },
        onClick: () => onJump && onJump(c.key),
        title: READY_LABEL[c.key],
      }, [
        h('div', { key: 'm', style: { fontWeight: 650, marginBottom: 2 } },
          c.warn ? '!' : (c.ok ? '✓' : '·')),
        h('div', { key: 'l', style: css.muted }, READY_LABEL[c.key]),
      ])))
    }

    function DossierList({ rows, selected, onSelect, onDelete, filter, onFilter }) {
      const q = (filter || '').trim().toUpperCase()
      const [confirming, setConfirming] = useState('')
      const [hover, setHover] = useState('')
      const filtered = !q ? rows : rows.filter((r) =>
        String(r.symbol || '').includes(q)
        || String(r.name || '').toUpperCase().includes(q)
        || String(STAGE_LABEL[r.stage] || r.stage || '').toUpperCase().includes(q)
        || String(r.stage || '').toUpperCase().includes(q))

      return h('div', null, [
        h('input', {
          key: 'search',
          style: { ...css.input, marginBottom: 10 },
          placeholder: '搜索代码 / 名称 / 阶段',
          value: filter,
          onChange: (e) => onFilter(e.target.value),
        }),
        filtered.length === 0
          ? h('div', { key: 'empty', style: css.empty },
            '还没有档案。在下方开始调研，agent 会从年报底稿（filings）写起。')
          : filtered.map((r) => h('div', {
            key: r.symbol,
            role: 'button',
            tabIndex: 0,
            onClick: () => onSelect(r.symbol),
            onMouseEnter: () => setHover(r.symbol),
            onMouseLeave: () => setHover(''),
            onKeyDown: (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                onSelect(r.symbol)
              }
            },
            style: {
              ...css.card,
              ...(selected === r.symbol ? css.cardActive : null),
              width: '100%',
              textAlign: 'left',
              cursor: 'pointer',
              marginBottom: 8,
              padding: '12px 12px 10px',
            },
          }, [
            h('div', {
              key: 'top',
              style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 4 },
            }, [
              h('strong', { key: 'sym', style: { fontSize: 13 } }, r.symbol),
              h('span', { key: 'acts', style: { display: 'flex', alignItems: 'center', gap: 4 } }, [
                h('span', { key: 'v', style: css.chip(verdictTone(r.verdict)) }, r.verdict || '未出'),
                (hover === r.symbol || confirming === r.symbol || selected === r.symbol)
                  ? h('button', {
                    key: 'del',
                    type: 'button',
                    title: confirming === r.symbol ? '再点一次确认删除' : '删除这份档案',
                    onClick: (e) => {
                      e.stopPropagation()
                      if (confirming === r.symbol) {
                        setConfirming('')
                        if (onDelete) onDelete(r.symbol)
                      } else {
                        setConfirming(r.symbol)
                      }
                    },
                    style: {
                      ...css.btnGhost,
                      ...(confirming === r.symbol
                        ? { color: 'var(--dsw-alias-state-error-primary)', fontWeight: 600 }
                        : null),
                    },
                  }, confirming === r.symbol ? '确认删' : '删')
                  : null,
              ]),
            ]),
            h('div', { key: 'name', style: { ...css.muted, marginBottom: 6 } }, r.name || '未命名'),
            h('div', {
              key: 'meta',
              style: { display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 11 },
            }, [
              h('span', { key: 'st', style: { fontWeight: 550 } }, STAGE_LABEL[r.stage] || r.stage),
              h('span', { key: 'pos', style: css.muted },
                r.qty > 0 ? (r.qty + ' 股 @ ' + r.avgCost) : '空仓'),
            ]),
          ])),
      ])
    }

    /**
     * Workspace navigation service. `ctx.get` bypasses the inject gate, so this
     * works even when the plugin was not declared with `uiWorkspace` injected;
     * the direct property read stays as a fallback for older clients.
     */
    function workspaceNav(ctx) {
      try {
        if (ctx && typeof ctx.get === 'function') {
          const service = ctx.get('uiWorkspace')
          if (service) return service
        }
      } catch {
        // not injected in this build — try the property below
      }
      try {
        if (ctx && ctx.uiWorkspace) return ctx.uiWorkspace
      } catch {
        // ignore
      }
      return null
    }

    function ctxService(ctx, name) {
      try {
        if (ctx && typeof ctx.get === 'function') {
          const service = ctx.get(name)
          if (service) return service
        }
      } catch {
        // not available
      }
      try {
        if (ctx && ctx[name]) return ctx[name]
      } catch {
        // ignore
      }
      return null
    }

    /** Current main-view conversation SessionId, if any. */
    function currentMainSessionId(ctx) {
      const sessions = ctxService(ctx, 'sessions')
      if (!sessions || !sessions.list || typeof sessions.list.getSnapshot !== 'function') return null
      try {
        const byId = sessions.list.getSnapshot().byId || {}
        const hit = Object.values(byId).find((s) => ((s && s.retainedBy && s.retainedBy.mainView) || 0) > 0)
        return (hit && hit.id) || null
      } catch {
        return null
      }
    }

    /**
     * Put prompt into the current conversation draft when one exists;
     * otherwise open a new session. Returns 'current' | 'new' | 'clipboard'.
     */
    function sendPromptToChat(ctx, prompt, { forceNew = false } = {}) {
      const nav = workspaceNav(ctx)
      const sessions = ctxService(ctx, 'sessions')
      const conversation = ctxService(ctx, 'conversation')
      const layout = ctxService(ctx, 'layout')
      const currentId = forceNew ? null : currentMainSessionId(ctx)

      if (currentId && sessions && conversation && conversation.input
        && typeof conversation.input.requestDraftInitialization === 'function'
        && typeof sessions.binding === 'function') {
        try {
          const binding = sessions.binding(currentId)
          if (binding) {
            const result = conversation.input.requestDraftInitialization(binding, {
              prompt,
              whenDraftExists: 'replace',
            })
            if (result !== 'blocked') {
              try {
                if (layout && typeof layout.selectPanel === 'function') layout.selectPanel(null)
              } catch {
                // stay on current panel
              }
              try {
                if (nav && typeof nav.openSession === 'function') nav.openSession(currentId)
              } catch {
                // draft already written
              }
              return 'current'
            }
          }
        } catch {
          // fall through to new session
        }
      }

      try {
        if (nav && typeof nav.startSession === 'function') {
          nav.startSession(undefined, { prompt, whenDraftExists: 'replace' })
          return 'new'
        }
        throw new Error('当前客户端不支持直接新建会话，提示词已复制到剪贴板')
      } catch (err) {
        try {
          if (navigator.clipboard) navigator.clipboard.writeText(prompt)
        } catch {
          // ignore
        }
        throw err
      }
    }

    function StartResearch({ ctx }) {
      const [symbol, setSymbol] = useState('')
      const [name, setName] = useState('')
      const [error, setError] = useState('')

      function open() {
        const sym = symbol.trim().toUpperCase()
        const who = sym ? sym + (name.trim() ? '（' + name.trim() + '）' : '') : '一只股票'
        const prompt = sym
          ? '调研 ' + who + '。先 stock_os init（若尚无档案），再 stock_next 看下一步；先 stock_filings prepare 凑齐近五年年报 TXT，再从 TXT 写入 stock_data 并用 check 确认，再用 stock_notes / stock_charts，最后按 research 手册写 stock_os verdict。底稿或数据不齐就不要写结论。'
          : '我想开始调研一只股票：先问我代码、公司名、账户资金规模和关注点，然后 stock_status / stock_next，从 stock_filings prepare 收集近五年年报底稿开始。'
        setError('')
        try {
          const nav = workspaceNav(ctx)
          if (nav && typeof nav.startSession === 'function') {
            nav.startSession(undefined, { prompt, whenDraftExists: 'replace' })
            return
          }
          throw new Error('当前客户端不支持直接新建会话，提示词已复制到剪贴板')
        } catch (err) {
          setError(err.message || String(err))
          try {
            if (navigator.clipboard) navigator.clipboard.writeText(prompt)
          } catch {
            // ignore
          }
        }
      }

      return h('div', { style: { display: 'grid', gap: 8 } }, [
        h('input', {
          key: 'symbol',
          style: css.input,
          placeholder: '代码，如 600519.SH / AAPL.US（留空则先问）',
          value: symbol,
          onChange: (e) => setSymbol(e.target.value),
        }),
        h('input', {
          key: 'name',
          style: css.input,
          placeholder: '公司名（可选）',
          value: name,
          onChange: (e) => setName(e.target.value),
        }),
        h('div', { key: 'hint', style: css.muted },
          '会在新对话里附上调研提示词；档案由 agent 在调研阶段用 stock_os init 创建。'),
        error ? h('div', { key: 'err', style: { ...css.muted, ...css.danger } }, error) : null,
        h('button', {
          key: 'go',
          type: 'button',
          style: css.btnPrimary,
          onClick: open,
        }, '在新对话里开始调研'),
      ])
    }

    function formatTtmWhen(iso) {
      if (!iso) return '—'
      const s = String(iso).replace('T', ' ')
      return s.length >= 19 ? s.slice(0, 19) : s.slice(0, 16)
    }

    function TtmReportPreview({ url, title, onClose }) {
      if (!url) return null
      return h('div', {
        style: {
          position: 'fixed',
          inset: 0,
          zIndex: 80,
          background: 'color-mix(in srgb, var(--dsw-alias-label-primary) 45%, transparent)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24,
        },
        onClick: (e) => { if (e.target === e.currentTarget) onClose() },
      }, [
        h('div', {
          key: 'panel',
          style: {
            width: 'min(1120px, 96vw)',
            height: '92vh',
            display: 'flex',
            flexDirection: 'column',
            background: 'var(--dsw-alias-bg-base)',
            border: '0.5px solid var(--dsw-alias-border-l1)',
            borderRadius: 12,
            overflow: 'hidden',
            boxShadow: '0 24px 60px rgba(0, 0, 0, 0.28)',
          },
        }, [
          h('div', {
            key: 'bar',
            style: {
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              padding: '10px 14px',
              borderBottom: '0.5px solid var(--dsw-alias-border-l1)',
            },
          }, [
            h('strong', { key: 't', style: { fontSize: 13 } }, title || 'TTM 估值报告'),
            h('div', { key: 'b', style: { display: 'flex', gap: 8 } }, [
              h('a', {
                key: 'open',
                href: url,
                target: '_blank',
                rel: 'noopener',
                style: { ...css.btn, textDecoration: 'none', display: 'inline-flex', alignItems: 'center' },
              }, '浏览器打开'),
              h('button', {
                key: 'x',
                type: 'button',
                style: css.btn,
                onClick: onClose,
              }, '关闭'),
            ]),
          ]),
          h('iframe', {
            key: 'f',
            src: url,
            title: title || 'TTM 估值报告',
            style: {
              flex: 1,
              width: '100%',
              border: 0,
              background: 'var(--dsw-alias-bg-base)',
            },
          }),
        ]),
      ])
    }

    function TtmValuation({ ctx }) {
      const [symbol, setSymbol] = useState('')
      const [years, setYears] = useState('8')
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const [result, setResult] = useState(null)
      const [history, setHistory] = useState([])
      const [historyBusy, setHistoryBusy] = useState(false)
      const [historyFilter, setHistoryFilter] = useState('')
      const [historyError, setHistoryError] = useState('')
      const [preview, setPreview] = useState(null)

      function parseYearsInput() {
        const raw = String(years || '').trim()
        if (!raw) return 8
        const n = Math.round(Number(raw))
        if (!Number.isFinite(n) || n < 1 || n > 10) {
          throw new Error('回溯年数请填 1–10 的整数（默认 8）')
        }
        return n
      }

      function ttmPrompt(sym, y) {
        return '对 ' + sym + ' 做 TTM 估值：直接调用 stock_ttm action=run symbol=' + sym
          + ' years=' + y
          + '，根据返回的 HTML 链接解读当前相对自身' + y + '年均值±1σ的位置，并对照低估/正常/高估对应股价。'
          + '不要走 stock_filings / stock_data / verdict 流程。'
      }

      const refreshHistory = useCallback(async (filterSym) => {
        setHistoryBusy(true)
        setHistoryError('')
        try {
          const q = new URLSearchParams({ limit: '80' })
          const sym = String(filterSym || '').trim().toUpperCase()
          if (sym) q.set('symbol', sym)
          const data = await api('/api/ttm/history?' + q.toString())
          setHistory(data.rows || [])
        } catch (err) {
          setHistoryError(err.message || String(err))
        } finally {
          setHistoryBusy(false)
        }
      }, [])

      useEffect(() => {
        refreshHistory('')
      }, [refreshHistory])

      function openChat() {
        const sym = symbol.trim().toUpperCase()
        if (!sym) {
          setError('请先填写股票代码')
          return
        }
        let y
        try {
          y = parseYearsInput()
        } catch (err) {
          setError(err.message || String(err))
          return
        }
        const prompt = ttmPrompt(sym, y)
        setError('')
        try {
          const nav = workspaceNav(ctx)
          if (nav && typeof nav.startSession === 'function') {
            nav.startSession(undefined, { prompt, whenDraftExists: 'replace' })
            return
          }
          throw new Error('当前客户端不支持直接新建会话，提示词已复制到剪贴板')
        } catch (err) {
          setError(err.message || String(err))
          try {
            if (navigator.clipboard) navigator.clipboard.writeText(prompt)
          } catch {
            // ignore
          }
        }
      }

      async function generateDirect() {
        const sym = symbol.trim().toUpperCase()
        if (!sym) {
          setError('请先填写股票代码')
          return
        }
        let y
        try {
          y = parseYearsInput()
        } catch (err) {
          setError(err.message || String(err))
          return
        }
        setBusy(true)
        setError('')
        setResult(null)
        try {
          const data = await api('/api/ttm', {
            method: 'POST',
            body: JSON.stringify({ symbol: sym, years: y, action: 'run' }),
          })
          setResult(data)
          await refreshHistory(historyFilter)
          if (data.url) {
            setPreview({
              url: data.latestUrl || data.url,
              title: 'TTM · ' + (data.name || data.symbol || sym),
            })
          }
        } catch (err) {
          setError(err.message || String(err))
        } finally {
          setBusy(false)
        }
      }

      function openReport(row) {
        if (!row || !row.url) return
        setPreview({
          url: row.url,
          title: 'TTM · ' + (row.name || row.symbol || row.file || '报告'),
        })
      }

      function reuseHistoryRow(row) {
        if (!row) return
        setSymbol(row.symbol || '')
        if (row.years != null || (row.stats && row.stats.years != null)) {
          setYears(String(row.years != null ? row.years : row.stats.years))
        }
        setError('')
      }

      async function deleteHistoryRow(row) {
        if (!row || !row.file) return
        if (!window.confirm('删除报告 ' + row.file + '？')) return
        try {
          await api('/api/ttm/history/delete', {
            method: 'POST',
            body: JSON.stringify({ file: row.file }),
          })
          if (preview && preview.url === row.url) setPreview(null)
          await refreshHistory(historyFilter)
        } catch (err) {
          setHistoryError(err.message || String(err))
        }
      }

      const stats = result && result.stats

      return h(Fragment, null, [
        h('div', { key: 'page', style: { maxWidth: 720, display: 'grid', gap: 12 } }, [
          h('div', { key: 'intro', style: css.card }, [
            h('div', { key: 't', style: { fontSize: 14, fontWeight: 650, marginBottom: 6 } }, 'TTM 估值'),
            h('div', { key: 'd', style: { ...css.bodyText, color: 'var(--dsw-alias-label-secondary)' } },
              '独立模块：自动拉取 A/H/美周频 PE(TTM)，回溯年数可填 1–10（默认 8）。报告写在 reports/ 下（如 600519.SH-ttm.html）。点击下方卡片即可弹窗预览。'),
          ]),
          h('div', { key: 'form', style: { ...css.card, display: 'grid', gap: 8 } }, [
            h('input', {
              key: 'symbol',
              style: css.input,
              placeholder: '代码，如 600519.SH / 00700.HK / AAPL.US',
              value: symbol,
              onChange: (e) => setSymbol(e.target.value),
              onKeyDown: (e) => {
                if (e.key === 'Enter') openChat()
              },
            }),
            h('div', {
              key: 'yearsRow',
              style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
            }, [
              h('label', {
                key: 'yl',
                style: { ...css.muted, fontSize: 12, whiteSpace: 'nowrap' },
              }, '回溯年数'),
              h('input', {
                key: 'years',
                type: 'number',
                min: 1,
                max: 10,
                step: 1,
                style: { ...css.input, width: 88, flex: 'none' },
                value: years,
                onChange: (e) => setYears(e.target.value),
                onKeyDown: (e) => {
                  if (e.key === 'Enter') openChat()
                },
              }),
              h('span', { key: 'yr', style: css.muted }, '1–10 年，默认 8'),
            ]),
            h('div', { key: 'hint', style: css.muted },
              '「新对话」会附上 stock_ttm 提示词；「直接生成」跳过 Agent，面板内出图（便于自测）。'),
            error ? h('div', { key: 'err', style: { ...css.muted, ...css.danger } }, error) : null,
            h('div', { key: 'actions', style: { display: 'flex', flexWrap: 'wrap', gap: 8 } }, [
              h('button', {
                key: 'chat',
                type: 'button',
                style: css.btnPrimary,
                onClick: openChat,
              }, '在新对话里开始估值'),
              h('button', {
                key: 'direct',
                type: 'button',
                style: css.btn,
                disabled: busy,
                onClick: generateDirect,
              }, busy ? '生成中…' : '直接生成 HTML'),
            ]),
          ]),
          result ? h('div', { key: 'out', style: { ...css.card, display: 'grid', gap: 8 } }, [
            h('div', { key: 'msg', style: css.bodyText }, result.message || '已生成'),
            stats ? h('div', {
              key: 'stats',
              style: { ...css.muted, display: 'grid', gap: 4, fontSize: 12 },
            }, [
              h('div', { key: '0' },
                '回溯 ' + (stats.years != null ? stats.years : '—') + ' 年'),
              h('div', { key: '1' },
                '最新 PE ' + (stats.latest != null ? stats.latest : '—')
                + ' · μ ' + (stats.mean != null ? stats.mean : '—')
                + ' · σ ' + (stats.std != null ? stats.std : '—')),
              h('div', { key: '2' },
                '低估 ' + (stats.low != null ? stats.low : '—')
                + ' / 正常 ' + (stats.fair != null ? stats.fair : '—')
                + ' / 高估 ' + (stats.high != null ? stats.high : '—')),
              stats.fairPrice != null
                ? h('div', { key: '3' },
                  '对应股价 低估 ' + stats.lowPrice
                  + ' / 正常 ' + stats.fairPrice
                  + ' / 高估 ' + stats.highPrice
                  + (stats.priceUnit ? ' ' + stats.priceUnit : ''))
                : null,
            ]) : null,
          ]) : null,
          h('div', { key: 'hist', style: { ...css.card, display: 'grid', gap: 10 } }, [
            h('div', {
              key: 'ht',
              style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
            }, [
              h('div', { key: 'title', style: { fontSize: 14, fontWeight: 650 } },
                '报告卡片（reports/*-ttm.html）'),
              h('button', {
                key: 'refresh',
                type: 'button',
                style: css.btn,
                disabled: historyBusy,
                onClick: () => refreshHistory(historyFilter),
              }, historyBusy ? '刷新中…' : '刷新'),
            ]),
            h('div', {
              key: 'filter',
              style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' },
            }, [
              h('input', {
                key: 'hf',
                style: { ...css.input, flex: 1, minWidth: 160 },
                placeholder: '按代码筛选，如 600519.SH（空=全部）',
                value: historyFilter,
                onChange: (e) => setHistoryFilter(e.target.value),
                onKeyDown: (e) => {
                  if (e.key === 'Enter') refreshHistory(historyFilter)
                },
              }),
              h('button', {
                key: 'apply',
                type: 'button',
                style: css.btn,
                disabled: historyBusy,
                onClick: () => refreshHistory(historyFilter),
              }, '筛选'),
            ]),
            historyError
              ? h('div', { key: 'herr', style: { ...css.muted, ...css.danger } }, historyError)
              : null,
            history.length === 0
              ? h('div', { key: 'empty', style: css.muted },
                historyBusy ? '扫描 reports…' : 'reports 下还没有 *-ttm.html / *.ttm.html。生成一次后会出现卡片。')
              : h('div', {
                key: 'grid',
                style: {
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))',
                  gap: 10,
                },
              }, history.map((row) => {
                const s = row.stats || {}
                const y = row.years != null ? row.years : s.years
                return h('div', {
                  key: row.file || row.id,
                  role: 'button',
                  tabIndex: 0,
                  onClick: () => openReport(row),
                  onKeyDown: (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      openReport(row)
                    }
                  },
                  style: {
                    ...css.card,
                    margin: 0,
                    padding: '12px 12px 10px',
                    cursor: 'pointer',
                    display: 'grid',
                    gap: 6,
                    transition: 'border-color 120ms ease, background 120ms ease',
                  },
                }, [
                  h('div', {
                    key: 'top',
                    style: { display: 'flex', justifyContent: 'space-between', gap: 6, alignItems: 'flex-start' },
                  }, [
                    h('div', { key: 'who', style: { fontSize: 13, fontWeight: 650, lineHeight: 1.35 } },
                      row.symbol || '—'),
                    h('div', { key: 'when', style: { ...css.muted, fontSize: 11, whiteSpace: 'nowrap' } },
                      formatTtmWhen(row.generatedAt).slice(0, 16)),
                  ]),
                  h('div', { key: 'name', style: { ...css.muted, fontSize: 12 } },
                    row.name || row.file || 'TTM 报告'),
                  h('div', { key: 'meta', style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)' } },
                    (y != null ? y + '年' : '—')
                    + (s.latest != null ? ' · PE ' + s.latest : '')
                    + (s.fairPrice != null ? ' · ≈' + s.fairPrice + (s.priceUnit || '') : '')),
                  h('div', {
                    key: 'acts',
                    style: { display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 2 },
                    onClick: (e) => e.stopPropagation(),
                  }, [
                    h('button', {
                      key: 'reuse',
                      type: 'button',
                      style: { ...css.btnGhost, fontSize: 12, padding: '4px 8px' },
                      onClick: () => reuseHistoryRow(row),
                    }, '填入'),
                    h('button', {
                      key: 'del',
                      type: 'button',
                      style: { ...css.btnGhost, fontSize: 12, padding: '4px 8px' },
                      onClick: () => deleteHistoryRow(row),
                    }, '删除'),
                  ]),
                ])
              })),
          ]),
        ]),
        preview
          ? h(TtmReportPreview, {
            key: 'preview',
            url: preview.url,
            title: preview.title,
            onClose: () => setPreview(null),
          })
          : null,
      ])
    }

    function insiderTone(action) {
      if (action === 'buy' || action === 'buyback_cancel') return 'good'
      if (action === 'sell') return 'bad'
      if (action === 'buyback_incentive' || action === 'buyback_plan') return 'warn'
      return 'neutral'
    }

    function formatShares(n) {
      if (n == null || !Number.isFinite(Number(n))) return '—'
      const v = Number(n)
      if (Math.abs(v) >= 10000) return (v / 10000).toFixed(v >= 100000 ? 1 : 2) + ' 万股'
      return String(Math.round(v)) + ' 股'
    }

    function insiderMarkColor(kind) {
      if (kind === 'buy') return 'var(--dsw-alias-state-success-primary)'
      if (kind === 'sell') return 'var(--dsw-alias-state-error-primary)'
      if (kind === 'buyback') return 'var(--dsw-alias-brand-primary)'
      return 'var(--dsw-alias-label-secondary)'
    }

    function chartFrame(children, label) {
      return h('svg', {
        viewBox: '0 0 640 210',
        width: '100%',
        role: 'img',
        'aria-label': label,
        style: { display: 'block', marginTop: 4 },
      }, children)
    }

    function InsiderPriceChart({ study }) {
      const prices = study.prices || []
      if (prices.length < 2) return h('div', { style: css.muted }, '日线不足，画不出股价对照。')
      const left = 42
      const right = 628
      const top = 16
      const bottom = 178
      const closes = prices.map((p) => p[1])
      const min = Math.min.apply(null, closes)
      const max = Math.max.apply(null, closes)
      const span = max - min || 1
      const xOf = (i) => left + (i / (prices.length - 1)) * (right - left)
      const yOf = (v) => bottom - ((v - min) / span) * (bottom - top)
      const indexByDate = {}
      prices.forEach((p, i) => { indexByDate[p[0]] = i })
      const d = prices.map((p, i) => (i ? 'L' : 'M') + xOf(i).toFixed(1) + ' ' + yOf(p[1]).toFixed(1)).join(' ')
      const marks = (study.markers || []).map((m, i) => {
        const idx = indexByDate[m.date]
        if (idx == null) return null
        return h('circle', {
          key: i,
          cx: xOf(idx),
          cy: yOf(m.close),
          r: 3.2,
          fill: insiderMarkColor(m.kind),
          opacity: 0.9,
        }, h('title', null, (m.eventDate || m.date) + ' ' + (m.label || '') + ' · ' + (m.actor || '')))
      })
      return chartFrame([
        h('text', { key: 'hi', x: 4, y: 14, fontSize: 10, fill: 'var(--dsw-alias-label-secondary)' }, max.toFixed(1)),
        h('text', { key: 'lo', x: 4, y: 178, fontSize: 10, fill: 'var(--dsw-alias-label-secondary)' }, min.toFixed(1)),
        h('path', { key: 'line', d, fill: 'none', stroke: 'var(--dsw-alias-label-primary)', strokeWidth: 1.4 }),
        ...marks,
        h('text', { key: 'd0', x: left, y: 200, fontSize: 10, fill: 'var(--dsw-alias-label-secondary)' }, prices[0][0]),
        h('text', { key: 'd1', x: right, y: 200, fontSize: 10, textAnchor: 'end', fill: 'var(--dsw-alias-label-secondary)' }, prices[prices.length - 1][0]),
      ], '股价与企业行为')
    }

    function InsiderScatterChart({ study }) {
      const points = study.points || []
      if (!points.length) return h('div', { style: css.muted }, '可用于对照的行为不足，画不出随后收益。')
      const left = 42
      const right = 628
      const top = 16
      const bottom = 178
      const xs = points.map((p) => p.score)
      const ys = points.map((p) => p.fwd20)
      const minX = Math.min.apply(null, xs.concat([-1]))
      const maxX = Math.max.apply(null, xs.concat([1]))
      const minY = Math.min.apply(null, ys.concat([0]))
      const maxY = Math.max.apply(null, ys.concat([0]))
      const spanX = maxX - minX || 1
      const spanY = maxY - minY || 1
      const xOf = (v) => left + ((v - minX) / spanX) * (right - left)
      const yOf = (v) => bottom - ((v - minY) / spanY) * (bottom - top)
      const fit = study.fit
      return chartFrame([
        h('line', { key: 'z', x1: left, x2: right, y1: yOf(0), y2: yOf(0), stroke: 'var(--dsw-alias-border-l2)', strokeWidth: 1 }),
        fit ? h('line', {
          key: 'fit',
          x1: xOf(minX),
          y1: yOf((fit.intercept + fit.slope * minX) * 100),
          x2: xOf(maxX),
          y2: yOf((fit.intercept + fit.slope * maxX) * 100),
          stroke: 'var(--dsw-alias-label-primary)',
          strokeWidth: 1.2,
        }) : null,
        ...points.map((p, i) => h('circle', {
          key: i,
          cx: xOf(p.score),
          cy: yOf(p.fwd20),
          r: 3.4,
          fill: insiderMarkColor(p.kind),
          opacity: 0.88,
        }, h('title', null, p.date + ' ' + (p.label || '') + ' · ' + (p.actor || '') + ' · 随后 ' + p.fwd20 + '%'))),
        h('text', { key: 'y', x: 4, y: 14, fontSize: 10, fill: 'var(--dsw-alias-label-secondary)' }, maxY.toFixed(0) + '%'),
        h('text', { key: 'x0', x: left, y: 200, fontSize: 10, fill: 'var(--dsw-alias-label-secondary)' }, '减持'),
        h('text', { key: 'x1', x: right, y: 200, fontSize: 10, textAnchor: 'end', fill: 'var(--dsw-alias-label-secondary)' }, '增持 / 回购'),
      ], '行为方向与随后 20 日超额收益')
    }

    function InsiderMonthChart({ study }) {
      const months = study.months || []
      if (!months.length) return h('div', { style: css.muted }, '还没有可对照的月份。')
      const left = 42
      const right = 628
      const top = 16
      const bottom = 178
      const scores = months.map((m) => m.score)
      const nexts = months.map((m) => m.next).filter((v) => v != null)
      const maxAbsS = Math.max.apply(null, scores.map((v) => Math.abs(v)).concat([1]))
      const maxAbsN = Math.max.apply(null, nexts.map((v) => Math.abs(v)).concat([1]))
      const slot = (right - left) / months.length
      const mid = (top + bottom) / 2
      const yScore = (v) => mid - (v / maxAbsS) * ((bottom - top) / 2 - 4)
      const yNext = (v) => mid - (v / maxAbsN) * ((bottom - top) / 2 - 4)
      const line = months.map((m, i) => {
        if (m.next == null) return null
        return (i && months[i - 1] && months[i - 1].next != null ? 'L' : 'M')
          + (left + slot * i + slot / 2).toFixed(1) + ' ' + yNext(m.next).toFixed(1)
      }).filter(Boolean).join(' ')
      return chartFrame([
        h('line', { key: 'z', x1: left, x2: right, y1: mid, y2: mid, stroke: 'var(--dsw-alias-border-l2)', strokeWidth: 1 }),
        ...months.map((m, i) => {
          const y = yScore(m.score)
          const hgt = Math.max(1, Math.abs(mid - y))
          return h('rect', {
            key: 'b' + i,
            x: left + slot * i + slot * 0.18,
            y: Math.min(mid, y),
            width: Math.max(2, slot * 0.64),
            height: hgt,
            fill: 'var(--dsw-alias-brand-primary)',
            opacity: 0.45,
          }, h('title', null, m.month + ' 净分数 ' + m.score + (m.next == null ? '' : ' · 次月超额 ' + m.next + '%')))
        }),
        line ? h('path', { key: 'n', d: line, fill: 'none', stroke: 'var(--dsw-alias-state-warn-primary)', strokeWidth: 1.5 }) : null,
        h('text', { key: 'd0', x: left, y: 200, fontSize: 10, fill: 'var(--dsw-alias-label-secondary)' }, months[0].month),
        h('text', { key: 'd1', x: right, y: 200, fontSize: 10, textAnchor: 'end', fill: 'var(--dsw-alias-label-secondary)' }, months[months.length - 1].month),
      ], '月度净行为与次月超额收益')
    }

    function fmtR(v) {
      return v == null || !Number.isFinite(Number(v)) ? '—' : Number(v).toFixed(3)
    }

    function InsiderPanel({ symbol, holding }) {
      const [snap, setSnap] = useState(null)
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const [openAll, setOpenAll] = useState(false)
      const [eventsOpen, setEventsOpen] = useState(false)
      const [study, setStudy] = useState(null)
      const [studyError, setStudyError] = useState('')
      const [studyBusy, setStudyBusy] = useState(false)

      const loadStudy = useCallback(async () => {
        if (!symbol) return
        setStudyBusy(true)
        setStudyError('')
        try {
          const data = await api('/api/insiders/study?symbol=' + encodeURIComponent(symbol))
          setStudy(data)
        } catch (err) {
          setStudy(null)
          setStudyError(err.message || String(err))
        } finally {
          setStudyBusy(false)
        }
      }, [symbol])

      const load = useCallback(async () => {
        if (!symbol) return
        setError('')
        try {
          const data = await api('/api/insiders?symbol=' + encodeURIComponent(symbol))
          setSnap(data)
          if (data && data.found && (data.events || []).length) loadStudy()
          else setStudy(null)
        } catch (err) {
          setError(err.message || String(err))
          setSnap(null)
          setStudy(null)
        }
      }, [symbol, loadStudy])

      useEffect(() => {
        setSnap(null)
        setStudy(null)
        setStudyError('')
        setOpenAll(false)
        setEventsOpen(false)
        setBusy(false)
        load()
      }, [load])

      async function refresh() {
        setBusy(true)
        setError('')
        try {
          const fresh = await api('/api/insiders/refresh', {
            method: 'POST',
            body: JSON.stringify({ symbol, force: false }),
          })
          setSnap(fresh)
          setEventsOpen(false)
          if (fresh && (fresh.events || []).length) await loadStudy()
          else setStudy(null)
        } catch (err) {
          setError(err.message || String(err))
        } finally {
          setBusy(false)
        }
      }

      const summary = snap && snap.summary
      const events = (snap && snap.events) || []
      const shown = openAll ? events.slice(0, 40) : events.slice(0, 8)

      return h(Section, {
        title: '内部人行为',
        right: h('div', { style: { display: 'flex', gap: 6, alignItems: 'center' } }, [
          holding ? h('span', { key: 'h', style: css.chip('warn') }, '持有期核对') : null,
          h('button', {
            key: 'r',
            type: 'button',
            style: css.btn,
            disabled: busy,
            onClick: refresh,
          }, busy ? '拉取中…' : '刷新'),
        ]),
      }, [
        h('div', { key: 'hint', style: { ...css.muted, marginBottom: 8 } },
          '董事会、高管与大股东的增减持，以及回购是注销还是用于激励。打开档案只显示已有记录，需要时点刷新。记录供对照结论和宪法，不作为买卖指令。'),
        error ? h('div', { key: 'err', style: { ...css.danger, fontSize: 12, marginBottom: 8 } }, error) : null,
        summary && snap && snap.found
          ? h('div', { key: 'sum', style: { marginBottom: 8 } }, [
            h('div', { key: 'head', style: { fontSize: 13, lineHeight: 1.5 } }, summary.headline || ''),
            h('div', {
              key: 'chips',
              style: { display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 },
            }, [
              h('span', { key: 'b', style: css.chip('good') }, '增持 ' + (summary.buys || 0)),
              h('span', { key: 's', style: css.chip(summary.sells ? 'bad' : 'neutral') }, '减持 ' + (summary.sells || 0)),
              h('span', { key: 'c', style: css.chip(summary.buybackCancel ? 'good' : 'neutral') }, '回购注销 ' + (summary.buybackCancel || 0)),
              h('span', { key: 'i', style: css.chip(summary.buybackIncentive ? 'warn' : 'neutral') }, '回购激励 ' + (summary.buybackIncentive || 0)),
            ]),
            (summary.flags || []).length
              ? h('ul', {
                key: 'flags',
                style: { margin: '8px 0 0', paddingLeft: 18, fontSize: 12, lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)' },
              }, summary.flags.map((f, i) => h('li', { key: i }, f)))
              : null,
          ])
          : h('div', { key: 'loading', style: css.muted }, busy ? '正在拉取内部人行为…' : (snap ? '尚未拉取。点右上角刷新后显示记录。' : '正在读取已有记录…')),
        studyBusy
          ? h('div', { key: 'studying', style: { ...css.muted, marginTop: 8 } }, '正在对照股价…')
          : null,
        studyError
          ? h('div', { key: 'study-err', style: { ...css.danger, fontSize: 12, marginTop: 8 } }, '股价对照未完成：' + studyError)
          : null,
        study && study.found
          ? h('div', { key: 'study', style: { marginTop: 10 } }, [
            h('div', { key: 'conclusion', style: { fontSize: 13, lineHeight: 1.55 } }, study.conclusion || ''),
            h('div', {
              key: 'rs',
              style: { display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 },
            }, [
              h('span', { key: 'n', style: css.chip('neutral') }, '对照 ' + (study.n20 || 0) + ' 笔'),
              h('span', { key: 'r20', style: css.chip('neutral') }, '随后 20 日 r ' + fmtR(study.r20)),
              h('span', { key: 'r2', style: css.chip('neutral') }, 'R² ' + (study.r2 == null ? '—' : (study.r2 * 100).toFixed(1) + '%')),
              h('span', { key: 'lv', style: css.chip(study.r20 != null && Math.abs(study.r20) < 0.2 ? 'warn' : 'neutral') }, '相关程度 ' + (study.level || '—')),
              h('span', { key: 'r60', style: css.chip('neutral') }, '随后 60 日 r ' + fmtR(study.r60)),
              h('span', { key: 'rm', style: css.chip('neutral') }, '次月 r ' + fmtR(study.rMonthNext)),
              h('span', { key: 'hit', style: css.chip('neutral') }, '同向 ' + (study.hitRate == null ? '—' : (study.hitRate * 100).toFixed(1) + '%')),
            ]),
            h('div', { key: 'c1t', style: { ...css.muted, marginTop: 10 } }, '股价与企业行为。绿点为增持，红点为减持，蓝点为回购，灰点为未计入相关计算的激励或送转。'),
            h(InsiderPriceChart, { key: 'c1', study }),
            h('div', { key: 'c2t', style: { ...css.muted, marginTop: 8 } }, (study.benchmark === '个股自身涨跌' ? '行为方向与随后 20 日涨跌。' : '行为方向与随后 20 日超额收益' + (study.benchmark ? '，基准为' + study.benchmark : '') + '。') + '斜线是直线拟合。'),
            h(InsiderScatterChart, { key: 'c2', study }),
            h('div', { key: 'c3t', style: { ...css.muted, marginTop: 8 } }, study.benchmark === '个股自身涨跌' ? '柱是当月净行为分数，折线是次月涨跌。' : '柱是当月净行为分数，折线是次月超额收益。'),
            h(InsiderMonthChart, { key: 'c3', study }),
          ])
          : (study && study.message
            ? h('div', { key: 'study-empty', style: { ...css.muted, marginTop: 8 } }, study.message)
            : null),
        events.length
          ? h('button', {
            key: 'events-toggle',
            type: 'button',
            style: { ...css.btn, marginTop: 10 },
            onClick: () => setEventsOpen(!eventsOpen),
          }, eventsOpen ? '收起行为记录' : '展开行为记录（' + events.length + '）')
          : (snap && snap.found && !busy
            ? h('div', { key: 'empty', style: { ...css.muted, marginTop: 8 } }, '近五年没有披露的增减持或回购记录。')
            : null),
        eventsOpen && shown.length
          ? h('div', { key: 'list', style: { display: 'grid', gap: 6, marginTop: 8 } }, shown.map((e) => h('div', {
            key: e.id,
            style: {
              display: 'grid',
              gridTemplateColumns: '78px minmax(0, 1fr) auto',
              gap: 8,
              alignItems: 'start',
              padding: '6px 0',
              borderTop: '0.5px solid var(--dsw-alias-border-l1)',
              fontSize: 12,
            },
          }, [
            h('div', { key: 'd', style: css.muted }, e.date || '—'),
            h('div', { key: 'm' }, [
              h('div', { key: 'a', style: { fontWeight: 600 } }, (e.actor || '—') + (e.role ? ' · ' + e.role : '')),
              h('div', { key: 'n', style: { ...css.muted, marginTop: 2 } },
                [formatShares(e.shares), e.price != null ? Number(e.price).toFixed(2) : null, e.note].filter(Boolean).join(' · ')),
            ]),
            h('span', { key: 't', style: css.chip(insiderTone(e.action)) }, e.actionLabel || e.action),
          ])))
          : null,
        eventsOpen && events.length > 8
          ? h('button', {
            key: 'more',
            type: 'button',
            style: { ...css.btnGhost, marginTop: 6, color: 'var(--dsw-alias-brand-primary)' },
            onClick: () => setOpenAll(!openAll),
          }, openAll ? '收起其余记录' : '查看更多（' + events.length + '）')
          : null,
        snap && snap.fetchedAt
          ? h('div', { key: 'at', style: { ...css.muted, marginTop: 6 } }, '更新于 ' + String(snap.fetchedAt).slice(0, 19).replace('T', ' '))
          : null,
        snap && snap.sourceErrors && snap.sourceErrors.length
          ? h('div', { key: 'se', style: { ...css.muted, marginTop: 4 } }, '部分来源未取到：' + snap.sourceErrors.slice(0, 2).join('；'))
          : null,
      ])
    }

    function DetailPanel({ symbol, onContinue, onOpenPlaybook, onOpenPrompts }) {
      const [data, setData] = useState(null)
      const [guidance, setGuidance] = useState(null)
      const [error, setError] = useState('')
      const [price, setPrice] = useState('')
      const [guards, setGuards] = useState(null)
      const [busy, setBusy] = useState(false)
      const [report, setReport] = useState(null)
      const [reportErr, setReportErr] = useState('')
      const [preview, setPreview] = useState('')
      const [copied, setCopied] = useState(false)
      const [rulesOpen, setRulesOpen] = useState(false)
      const holdingStage = data && data.dossier
        && (data.dossier.stage === 'hold' || data.dossier.stage === 'open')

      const load = useCallback(async () => {
        if (!symbol) return
        setError('')
        setGuards(null)
        setReport(null)
        try {
          const [dossier, next] = await Promise.all([
            api('/api/dossier?symbol=' + encodeURIComponent(symbol)),
            api('/api/next?symbol=' + encodeURIComponent(symbol)).catch(() => null),
          ])
          setData(dossier)
          setGuidance(next || (dossier.guidance
            ? { ...dossier, next: dossier.guidance.next, readiness: dossier.guidance.readiness, blockers: dossier.guidance.blockers, chatPrompt: dossier.guidance.next && dossier.guidance.next.chatPrompt }
            : null))
        } catch (err) {
          setError(err.message || String(err))
          setData(null)
          setGuidance(null)
        }
      }, [symbol])

      useEffect(() => { load() }, [load])

      async function runGuards() {
        setBusy(true)
        try {
          const q = new URLSearchParams({ symbol })
          if (price !== '') q.set('price', price)
          setGuards(await api('/api/guards?' + q.toString()))
          if (price !== '') {
            const next = await api('/api/next?symbol=' + encodeURIComponent(symbol)
              + '&price=' + encodeURIComponent(price)).catch(() => null)
            if (next) setGuidance(next)
          }
        } catch (err) {
          setGuards({ ok: false, violations: [err.message || String(err)] })
        } finally {
          setBusy(false)
        }
      }

      async function runReport() {
        setBusy(true)
        setReportErr('')
        try {
          const result = await api('/api/report', {
            method: 'POST',
            body: JSON.stringify({ symbol }),
          })
          setReport(result)
          if (result.url) setPreview(result.url)
        } catch (err) {
          setReportErr(err.message || String(err))
        } finally {
          setBusy(false)
        }
      }

      function chatPromptText() {
        const n = guidance && guidance.next
        if (n && n.chatPrompt) return n.chatPrompt
        const d = (data && data.dossier) || {}
        return '打开 ' + symbol + (d.name ? '（' + d.name + '）' : '')
          + '：先 stock_next，再按返回的手册与建议调用推进。'
      }

      function copyPrompt() {
        try {
          if (navigator.clipboard) {
            navigator.clipboard.writeText(chatPromptText())
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          }
        } catch {
          // ignore
        }
      }

      function jumpReady(key) {
        const map = {
          filings: 'research',
          dataset: 'research',
          verdict: 'research',
          constitution: 'plan',
          drawdownPlan: 'plan',
          review: 'review',
        }
        if (onOpenPlaybook) onOpenPlaybook(map[key] || 'conductor')
      }

      if (!symbol) {
        return h('div', { style: css.empty }, [
          h('div', { key: 't', style: { fontWeight: 600, marginBottom: 6, color: 'var(--dsw-alias-label-primary)' } },
            '选择一只股票'),
          h('div', { key: 'd' }, '从左侧点开档案，或开始调研。面板只看状态；买卖与改规则仍在对话里完成。'),
        ])
      }
      if (error) return h('div', { style: { ...css.card, ...css.danger } }, error)
      if (!data) return h('div', { style: { ...css.card, ...css.muted } }, '加载中…')

      const d = data.dossier || {}
      const c = data.constitution
      const v = data.verdict
      const plans = data.plans
      const next = (guidance && guidance.next) || (data.guidance && data.guidance.next) || null
      const readiness = (guidance && guidance.readiness)
        || (data.guidance && data.guidance.readiness)
        || null
      const blockers = (guidance && guidance.blockers)
        || (data.guidance && data.guidance.blockers)
        || []

      const guardsBlock = h(Section, {
        key: 'guards',
        title: '风控检查',
        right: holdingStage
          ? h('span', { style: css.chip('warn') }, '持有期优先')
          : null,
      }, [
        h('div', {
          key: 'form',
          style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 },
        }, [
          h('input', {
            key: 'price',
            style: { ...css.input, maxWidth: 160 },
            type: 'number',
            step: 'any',
            placeholder: '现价（可选）',
            value: price,
            onChange: (e) => setPrice(e.target.value),
          }),
          h('button', {
            key: 'run',
            type: 'button',
            style: css.btn,
            disabled: busy,
            onClick: runGuards,
          }, busy ? '检查中…' : '跑规则'),
        ]),
        guards
          ? ((guards.violations || []).length
            ? h('ul', {
              key: 'v',
              style: { margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.55, ...css.warn },
            }, guards.violations.map((x, i) => h('li', { key: i }, x)))
            : h('div', { key: 'ok', style: { fontSize: 13, ...css.success } }, '规则检查通过'))
          : h('div', { key: 'hint', style: css.muted }, '动作前先让规则说话。'),
      ])

      return h(Fragment, null, [
        h('div', { key: 'hero', style: css.hero }, [
          h('div', {
            key: 'head',
            style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 },
          }, [
            h('div', { key: 'left' }, [
              h('div', { key: 'title', style: { fontSize: 16, fontWeight: 650 } },
                (d.symbol || symbol) + (d.name ? ' · ' + d.name : '')),
              h('div', {
                key: 'meta',
                style: { display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 },
              }, [
                h('span', { key: 'st', style: css.chip('neutral') },
                  STAGE_LABEL[d.stage] || d.stage),
                h('span', { key: 'v', style: css.chip(verdictTone(d.verdict)) },
                  '结论 ' + (d.verdict || '未出')),
                h('span', { key: 'pos', style: css.chip(d.qty > 0 ? 'good' : 'neutral') },
                  d.qty > 0 ? ('持仓 ' + d.qty + ' @ ' + d.avgCost) : '空仓'),
                d.reviewDueAt
                  ? h('span', { key: 'due', style: css.chip('warn') },
                    '复盘 ' + String(d.reviewDueAt).slice(0, 10))
                  : null,
              ]),
            ]),
            h('div', { key: 'acts', style: { display: 'flex', flexWrap: 'wrap', gap: 6, justifyContent: 'flex-end' } }, [
              h('button', {
                key: 'report',
                type: 'button',
                style: css.btn,
                disabled: busy,
                onClick: runReport,
              }, busy ? '生成中…' : '结论报告'),
              h('button', {
                key: 'copy',
                type: 'button',
                style: css.btn,
                onClick: copyPrompt,
              }, copied ? '已复制' : '复制提示词'),
              h('button', {
                key: 'continue',
                type: 'button',
                style: css.btnPrimary,
                title: d.sessionId
                  ? '跳到写下这份档案的会话'
                  : '新开对话并附上下一步提示词',
                onClick: () => onContinue && onContinue(d, chatPromptText()),
              }, '按此继续对话'),
            ]),
          ]),
          h(StagePipeline, { key: 'pipe', stage: d.stage }),
          next
            ? h('div', {
              key: 'next',
              style: {
                marginTop: 14,
                paddingTop: 12,
                borderTop: '0.5px solid var(--dsw-alias-border-l1)',
              },
            }, [
              h('div', { key: 'eyebrow', style: { ...css.muted, marginBottom: 4 } },
                '下一步' + (next.playbook ? ' · 手册 ' + (PLAYBOOK_LABEL[next.playbook] || next.playbook) : '')),
              h('div', { key: 'nt', style: { fontSize: 15, fontWeight: 650, marginBottom: 4 } }, next.title),
              h('div', { key: 'why', style: css.bodyText }, next.why || ''),
              blockers.length
                ? h('ul', {
                  key: 'blk',
                  style: { margin: '8px 0 0', paddingLeft: 18, fontSize: 12, lineHeight: 1.5, ...css.warn },
                }, blockers.map((b, i) => h('li', { key: i }, b.message || b)))
                : null,
            ])
            : null,
          reportErr ? h('div', { key: 'rerr', style: { ...css.danger, marginTop: 8, fontSize: 12 } }, reportErr) : null,
          report && report.url
            ? h('div', { key: 'rlink', style: { marginTop: 8, fontSize: 12 } }, [
              h('a', {
                href: report.url,
                target: '_blank',
                rel: 'noopener',
                style: { color: 'var(--dsw-alias-brand-primary)' },
              }, '打开结论报告'),
              h('span', { style: { ...css.muted, marginLeft: 8 } },
                '结论 ' + (report.status || '—') + ' · 异常 ' + (report.failed == null ? '—' : report.failed) + ' 项'),
            ])
            : null,
        ]),

        readiness
          ? h('div', { key: 'ready', style: { ...css.card, marginBottom: 14 } }, [
            h('div', { key: 'h', style: { fontSize: 13, fontWeight: 600, marginBottom: 4 } }, '就绪度'),
            h('div', { key: 'hint', style: { ...css.muted, marginBottom: 4 } },
              '点缺失项可跳到对应手册'),
            h(ReadinessRow, { key: 'row', readiness, onJump: jumpReady }),
          ])
          : null,

        holdingStage ? guardsBlock : null,

        h(InsiderPanel, { key: 'insiders-' + symbol, symbol, holding: Boolean(holdingStage) }),

        h(Section, { key: 'verdict', title: '买前结论' },
          v
            ? h('div', { style: css.bodyText }, [
              h('div', { key: 's', style: { marginBottom: 6 } }, [
                h('span', { style: css.chip(verdictTone(v.status)) }, v.status),
                v.sourcedAt ? h('span', { style: { ...css.muted, marginLeft: 8 } }, '数据截止 ' + v.sourcedAt) : null,
              ]),
              h('div', { key: 'sum' }, v.summary || '（无摘要）'),
              (v.hardStops || []).length
                ? h('div', { key: 'hs', style: { marginTop: 8, ...css.danger } },
                  '硬排除：' + v.hardStops.join('；'))
                : null,
              (v.anomalies || []).length
                ? h('div', { key: 'an', style: { marginTop: 6, ...css.muted } },
                  '异常跟踪：' + v.anomalies.join('；'))
                : null,
            ])
            : h('div', { style: css.muted }, '尚未写入结论。点上方「按此继续对话」从调研开始。'),
        ),

        h(Section, {
          key: 'constitution',
          title: '策略宪法',
          right: c
            ? h('button', {
              type: 'button',
              style: css.btnGhost,
              onClick: () => setRulesOpen(!rulesOpen),
            }, rulesOpen ? '收起规则' : '展开规则')
            : null,
        },
          c
            ? h('div', null, [
              h('div', {
                key: 'nums',
                style: {
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(88px, 1fr))',
                  gap: 0,
                  borderTop: '0.5px solid var(--dsw-alias-border-l1)',
                  borderLeft: '0.5px solid var(--dsw-alias-border-l1)',
                  fontSize: 12,
                },
              }, [
                ['仓位上限', c.maxPositionPct + '%'],
                ['分批', c.tranches],
                ['首笔', c.firstTranchePct + '%'],
                ['止损', c.stopLossPct + '%'],
                ['最大回撤', c.maxDrawdownPct + '%'],
                ['止盈', c.takeProfitPct + '%'],
                ['复盘', c.reviewCadenceDays + ' 天'],
              ].map(([k, val]) => h('div', {
                key: k,
                style: {
                  padding: '10px 10px',
                  borderRight: '0.5px solid var(--dsw-alias-border-l1)',
                  borderBottom: '0.5px solid var(--dsw-alias-border-l1)',
                },
              }, [
                h('div', { key: 'k', style: css.muted }, k),
                h('div', { key: 'v', style: { marginTop: 2, fontWeight: 650, fontSize: 13 } }, String(val)),
              ]))),
              rulesOpen
                ? h('div', { key: 'rules', style: { marginTop: 10, ...css.muted, lineHeight: 1.55 } }, [
                  h('div', { key: 'add' }, '加仓：' + (c.addRules || '—')),
                  h('div', { key: 'reduce', style: { marginTop: 4 } }, '减仓：' + (c.reduceRules || '—')),
                  h('div', { key: 'exit', style: { marginTop: 4 } },
                    '退出：' + ((c.exitSignals || []).join('；') || '—')),
                  h('div', { key: 'inv', style: { marginTop: 4 } },
                    '失效：' + ((c.invalidations || []).join('；') || '—')),
                ])
                : null,
              plans && plans.drawdownPlan
                ? h('div', {
                  key: 'dd',
                  style: { marginTop: 10, fontSize: 13, lineHeight: 1.55 },
                }, [
                  h('div', { key: 'l', style: { ...css.muted, marginBottom: 4 } }, '回撤预案'),
                  h('div', { key: 't' }, plans.drawdownPlan),
                ])
                : h('div', { key: 'nodd', style: { ...css.muted, marginTop: 8 } }, '尚未写回撤预案。'),
            ])
            : h('div', { style: css.muted }, '尚未立宪法。没有宪法，交易会被拒绝。'),
        ),

        !holdingStage ? guardsBlock : null,

        onOpenPrompts
          ? h('div', {
            key: 'more',
            style: { ...css.muted, marginTop: 4, marginBottom: 8 },
          }, [
            '需要话术模板？',
            h('button', {
              type: 'button',
              style: { ...css.btnGhost, color: 'var(--dsw-alias-brand-primary)' },
              onClick: onOpenPrompts,
            }, '打开提示词'),
          ])
          : null,

        preview ? h('div', {
          key: 'preview',
          style: {
            position: 'fixed',
            inset: 0,
            zIndex: 80,
            background: 'color-mix(in srgb, var(--dsw-alias-label-primary) 45%, transparent)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
          },
          onClick: (e) => { if (e.target === e.currentTarget) setPreview('') },
        }, [
          h('div', {
            key: 'panel',
            style: {
              width: 'min(1120px, 96vw)',
              height: '92vh',
              display: 'flex',
              flexDirection: 'column',
              background: 'var(--dsw-alias-bg-base)',
              border: '0.5px solid var(--dsw-alias-border-l1)',
              borderRadius: 12,
              overflow: 'hidden',
              boxShadow: '0 24px 60px rgba(0, 0, 0, 0.28)',
            },
          }, [
            h('div', {
              key: 'bar',
              style: {
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '10px 14px',
                borderBottom: '0.5px solid var(--dsw-alias-border-l1)',
              },
            }, [
              h('strong', { key: 't', style: { fontSize: 13 } }, '结论报告 · ' + symbol),
              h('div', { key: 'b', style: { display: 'flex', gap: 8 } }, [
                h('a', {
                  key: 'open',
                  href: preview,
                  target: '_blank',
                  rel: 'noopener',
                  style: { ...css.btn, textDecoration: 'none', display: 'inline-flex', alignItems: 'center' },
                }, '新标签打开'),
                h('button', {
                  key: 'x',
                  type: 'button',
                  style: css.btn,
                  onClick: () => setPreview(''),
                }, '关闭'),
              ]),
            ]),
            h('iframe', {
              key: 'f',
              src: preview,
              title: '结论报告',
              style: {
                flex: 1,
                width: '100%',
                border: 0,
                background: 'var(--dsw-alias-bg-base)',
              },
            }),
          ]),
        ]) : null,
      ])
    }

    function PlaybooksView({ initialStage }) {
      const [stages, setStages] = useState([])
      const [active, setActive] = useState(initialStage || 'conductor')
      const [text, setText] = useState('')
      const [mode, setMode] = useState('preview') // preview | source
      const [error, setError] = useState('')

      useEffect(() => {
        if (initialStage) setActive(initialStage)
      }, [initialStage])

      useEffect(() => {
        api('/api/playbooks')
          .then((d) => {
            setStages(d.stages || [])
          })
          .catch((err) => setError(err.message || String(err)))
      }, [])

      useEffect(() => {
        if (!active) return
        setText('')
        api('/api/playbook?stage=' + encodeURIComponent(active))
          .then((d) => setText(d.text || ''))
          .catch((err) => setError(err.message || String(err)))
      }, [active])

      const ordered = PLAYBOOK_ORDER
        .map((s) => (stages.find((x) => x.stage === s) || { stage: s, title: s }))

      const modeBtn = (id, label) => h('button', {
        key: id,
        type: 'button',
        style: {
          ...css.btn,
          ...(mode === id
            ? { borderColor: 'var(--dsw-alias-border-l2)', fontWeight: 600 }
            : null),
        },
        onClick: () => setMode(id),
      }, label)

      return h('div', { style: css.grid }, [
        h('style', { key: 'md-css' }, MD_CSS),
        h('div', { key: 'nav' }, ordered.map((s) => h('button', {
          key: s.stage,
          type: 'button',
          onClick: () => setActive(s.stage),
          style: {
            ...css.card,
            ...(active === s.stage ? css.cardActive : null),
            width: '100%',
            textAlign: 'left',
            cursor: 'pointer',
            marginBottom: 8,
            color: 'inherit',
            padding: '10px 12px',
          },
        }, [
          h('div', { key: 'id', style: { fontSize: 13, fontWeight: 650 } },
            PLAYBOOK_LABEL[s.stage] || s.stage),
          h('div', { key: 't', style: { ...css.muted, marginTop: 4 } }, s.title),
        ]))),
        h('div', { key: 'body', style: css.card }, [
          h('div', {
            key: 'toolbar',
            style: {
              display: 'flex',
              justifyContent: 'flex-end',
              gap: 6,
              marginBottom: 10,
            },
          }, [modeBtn('preview', '预览'), modeBtn('source', '源码')]),
          error ? h('div', { key: 'e', style: css.danger }, error) : null,
          !text
            ? h('div', { key: 'loading', style: css.muted }, '加载中…')
            : mode === 'source'
              ? h('pre', { key: 'src', style: { ...css.mono, margin: 0 } }, text)
              : h('div', {
                key: 'md',
                className: 'stock-os-md',
                style: css.mdWrap,
                dangerouslySetInnerHTML: { __html: renderMarkdown(text) },
              }),
        ]),
      ])
    }

    const JOURNAL_ACTION_LABEL = {
      note: '备注',
      review: '复盘',
      notice: '事件跟踪',
      trade: '交易',
      init: '建档',
      verdict: '买前结论',
      'verdict-na': '结论不足',
      'verdict-without-data': '无数据结论',
      constitution: '策略宪法',
      plan: '回撤预案',
      stage: '阶段变更',
      delete: '删除档案',
      dataset: '数据写入',
      report: '报告',
      'filings-ready': '年报就绪',
      emit: '生成笔记',
      error: '错误',
    }
    const JOURNAL_UNBOUND_KEY = '__unbound__'

    function formatJournalTs(ts) {
      return ts ? String(ts).replace('T', ' ').slice(0, 19) : ''
    }

    function journalEntryTitle(row) {
      const action = JOURNAL_ACTION_LABEL[row.action] || row.action || '备注'
      const bits = [action]
      if (row.trade) bits.push(String(row.trade))
      if (row.from && row.to) bits.push(String(row.from) + ' → ' + String(row.to))
      if (row.status) bits.push(String(row.status))
      return bits.join(' · ')
    }

    function journalEntryBody(row) {
      if (row.reason) return String(row.reason)
      if (row.text) return String(row.text)
      try {
        return JSON.stringify(row)
      } catch {
        return ''
      }
    }

    /** Flat journal.jsonl rows → tree groups by symbol (newest entry first). */
    function buildJournalTree(rows, nameBySymbol) {
      const groups = new Map()
      for (const row of rows || []) {
        const raw = row && row.symbol != null ? String(row.symbol).trim() : ''
        const symbol = raw ? raw.toUpperCase() : ''
        const key = symbol || JOURNAL_UNBOUND_KEY
        let group = groups.get(key)
        if (!group) {
          const name = symbol && nameBySymbol ? nameBySymbol[symbol] : ''
          group = {
            key,
            symbol: symbol || null,
            name: name || '',
            label: symbol
              ? (name ? name + ' / ' + symbol : symbol)
              : '未绑定标的',
            entries: [],
            latestTs: '',
          }
          groups.set(key, group)
        }
        group.entries.push(row)
        const ts = row && row.ts ? String(row.ts) : ''
        if (ts && (!group.latestTs || ts > group.latestTs)) group.latestTs = ts
      }
      for (const group of groups.values()) {
        group.entries.sort((a, b) => String(b.ts || '').localeCompare(String(a.ts || '')))
        group.count = group.entries.length
      }
      return Array.from(groups.values()).sort((a, b) => {
        if (a.key === JOURNAL_UNBOUND_KEY) return 1
        if (b.key === JOURNAL_UNBOUND_KEY) return -1
        return String(b.latestTs || '').localeCompare(String(a.latestTs || ''))
      })
    }

    // Match header: chevron 14 + gap 10 → title text starts here; timeline rail aligns to it.
    const JOURNAL_TITLE_INDENT = 24
    const JOURNAL_DOT = 'var(--dsw-alias-state-success-primary)'
    const JOURNAL_RAIL = 'color-mix(in srgb, var(--dsw-alias-state-success-primary) 38%, transparent)'

    function JournalTimeline({ entries, onDelete, deletingId }) {
      if (!entries || !entries.length) {
        return h('div', {
          style: {
            ...css.muted,
            padding: '4px 0 2px',
            marginLeft: JOURNAL_TITLE_INDENT,
          },
        }, '暂无流水。')
      }
      return h('div', {
        style: {
          position: 'relative',
          marginTop: 10,
          marginLeft: JOURNAL_TITLE_INDENT,
        },
      }, [
        h('div', {
          key: 'rail',
          style: {
            position: 'absolute',
            left: 3,
            top: 8,
            bottom: 8,
            width: 2,
            borderRadius: 1,
            background: JOURNAL_RAIL,
            pointerEvents: 'none',
          },
        }),
        ...entries.map((r, i) => h('div', {
          key: String(r.id != null ? r.id : r.ts || '') + '-' + i,
          style: {
            display: 'flex',
            alignItems: 'flex-start',
            gap: 10,
            paddingBottom: i === entries.length - 1 ? 0 : 14,
          },
        }, [
          h('span', {
            key: 'dot',
            style: {
              flex: '0 0 8px',
              width: 8,
              height: 8,
              marginTop: 5,
              borderRadius: 999,
              background: JOURNAL_DOT,
              boxSizing: 'border-box',
              border: '2px solid var(--dsw-alias-bg-layer-1)',
              position: 'relative',
              zIndex: 1,
            },
          }),
          h('div', {
            key: 'content',
            style: { flex: 1, minWidth: 0 },
          }, [
            h('div', {
              key: 'head',
              style: {
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'baseline',
                gap: 8,
                marginBottom: 3,
              },
            }, [
              h('span', {
                key: 'a',
                style: { fontSize: 13, fontWeight: 650 },
              }, journalEntryTitle(r)),
              h('div', {
                key: 'right',
                style: {
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  flexShrink: 0,
                },
              }, [
                h('span', {
                  key: 't',
                  style: css.muted,
                }, formatJournalTs(r.ts)),
                onDelete && r.id != null
                  ? h('button', {
                    key: 'del',
                    type: 'button',
                    style: {
                      ...css.btnGhost,
                      ...css.danger,
                      fontSize: 11,
                      padding: '1px 6px',
                    },
                    disabled: deletingId === String(r.id),
                    onClick: (e) => {
                      e.stopPropagation()
                      onDelete(r)
                    },
                  }, deletingId === String(r.id) ? '删除中…' : '删除')
                  : null,
              ]),
            ]),
            h('div', {
              key: 'body',
              style: { ...css.bodyText, color: 'var(--dsw-alias-label-secondary)' },
            }, journalEntryBody(r)),
          ]),
        ])),
      ])
    }

    function JournalView({ focusSymbol }) {
      const [rows, setRows] = useState([])
      const [dossiers, setDossiers] = useState([])
      const [nameBySymbol, setNameBySymbol] = useState({})
      const [expanded, setExpanded] = useState({})
      const [error, setError] = useState('')
      const [pickSymbol, setPickSymbol] = useState('')
      const [text, setText] = useState('')
      const [busy, setBusy] = useState(false)
      const [deletingId, setDeletingId] = useState('')

      const load = useCallback(async () => {
        try {
          const [data, list] = await Promise.all([
            api('/api/journal?' + new URLSearchParams({ limit: '500' }).toString()),
            api('/api/list').catch(() => null),
          ])
          const names = {}
          const opts = []
          for (const r of (list && list.rows) || []) {
            if (!r || !r.symbol) continue
            const sym = String(r.symbol).toUpperCase()
            names[sym] = r.name || ''
            opts.push({
              symbol: sym,
              name: r.name || '',
              label: r.name ? r.name + ' / ' + sym : sym,
            })
          }
          opts.sort((a, b) => a.label.localeCompare(b.label, 'zh'))
          setNameBySymbol(names)
          setDossiers(opts)
          setRows(data.rows || [])
          setError('')
        } catch (err) {
          setError(err.message || String(err))
        }
      }, [])

      useEffect(() => { load() }, [load])

      useEffect(() => {
        const focus = focusSymbol ? String(focusSymbol).toUpperCase() : ''
        if (focus) {
          setExpanded((prev) => ({ ...prev, [focus]: true }))
          setPickSymbol((prev) => prev || focus)
        }
      }, [focusSymbol])

      const tree = buildJournalTree(rows, nameBySymbol)

      function toggleGroup(key) {
        setExpanded((prev) => ({ ...prev, [key]: !prev[key] }))
      }

      async function deleteEntry(row) {
        if (!row || row.id == null) return
        const title = journalEntryTitle(row)
        const when = formatJournalTs(row.ts)
        if (!window.confirm('删除这条流水？\n' + title + (when ? ' · ' + when : '') + '\n（不会删除档案）')) {
          return
        }
        setDeletingId(String(row.id))
        try {
          await api('/api/journal/delete', {
            method: 'POST',
            body: JSON.stringify({ id: row.id }),
          })
          setError('')
          await load()
        } catch (err) {
          setError(err.message || String(err))
        } finally {
          setDeletingId('')
        }
      }

      async function appendNote(e) {
        e.preventDefault()
        const symbol = String(pickSymbol || '').trim().toUpperCase()
        if (!symbol) {
          setError('请先选择要记入的档案')
          return
        }
        if (!text.trim()) {
          setError('请填写流水内容')
          return
        }
        setBusy(true)
        try {
          await api('/api/journal', {
            method: 'POST',
            body: JSON.stringify({
              text: text.trim(),
              symbol,
              kind: 'note',
            }),
          })
          setText('')
          setExpanded((prev) => ({ ...prev, [symbol]: true }))
          setError('')
          await load()
        } catch (err) {
          setError(err.message || String(err))
        } finally {
          setBusy(false)
        }
      }

      const selectStyle = {
        ...css.input,
        width: 'auto',
        minWidth: 160,
        maxWidth: 240,
        flex: '0 1 240px',
      }

      return h('div', null, [
        h('form', {
          key: 'form',
          onSubmit: appendNote,
          style: {
            display: 'flex',
            flexWrap: 'wrap',
            gap: 8,
            marginBottom: 12,
            alignItems: 'center',
          },
        }, [
          h('select', {
            key: 'sym',
            style: selectStyle,
            value: pickSymbol,
            onChange: (e) => setPickSymbol(e.target.value),
          }, [
            h('option', { key: '_', value: '' }, '选择档案'),
            ...dossiers.map((d) => h('option', {
              key: d.symbol,
              value: d.symbol,
            }, d.label)),
          ]),
          h('input', {
            key: 'text',
            style: { ...css.input, flex: '1 1 200px', minWidth: 160 },
            placeholder: pickSymbol
              ? ('给 ' + pickSymbol + ' 记一条流水')
              : '先选择档案，再输入流水内容',
            value: text,
            onChange: (e) => setText(e.target.value),
          }),
          h('button', {
            key: 'go',
            type: 'submit',
            style: css.btnPrimary,
            disabled: busy || !pickSymbol || !text.trim(),
          }, '记入'),
        ]),
        error ? h('div', { key: 'e', style: { ...css.danger, marginBottom: 8 } }, error) : null,
        tree.length === 0
          ? h('div', { key: 'empty', style: css.empty }, '还没有流水。')
          : h('div', { key: 'tree', style: { display: 'grid', gap: 8 } },
            tree.map((group) => {
              const open = !!expanded[group.key]
              return h('div', {
                key: group.key,
                style: css.card,
              }, [
                h('button', {
                  key: 'head',
                  type: 'button',
                  onClick: () => toggleGroup(group.key),
                  style: {
                    appearance: 'none',
                    border: 'none',
                    background: 'transparent',
                    color: 'inherit',
                    width: '100%',
                    padding: 0,
                    margin: 0,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    textAlign: 'left',
                  },
                }, [
                  h('span', {
                    key: 'chev',
                    style: {
                      ...css.muted,
                      width: 14,
                      flexShrink: 0,
                      fontSize: 12,
                    },
                  }, open ? '▾' : '▸'),
                  h('div', {
                    key: 'meta',
                    style: { flex: 1, minWidth: 0 },
                  }, [
                    h('div', {
                      key: 'title',
                      style: {
                        fontSize: 14,
                        fontWeight: 650,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      },
                    }, group.label),
                    h('div', {
                      key: 'sub',
                      style: { ...css.muted, marginTop: 2 },
                    }, [
                      group.count + ' 条',
                      group.latestTs
                        ? ' · 最近 ' + formatJournalTs(group.latestTs)
                        : '',
                    ].join('')),
                  ]),
                ]),
                open
                  ? h(JournalTimeline, {
                    key: 'tl',
                    entries: group.entries,
                    onDelete: deleteEntry,
                    deletingId,
                  })
                  : null,
              ])
            })),
      ])
    }

    function fillPromptTemplate(text, { symbol, name, price, avgCost, qty, years }) {
      const namePart = name ? '（' + name + '）' : ''
      return String(text || '')
        .replace(/\{\{symbol\}\}/g, symbol || '代码')
        .replace(/\{\{namePart\}\}/g, namePart)
        .replace(/\{\{name\}\}/g, name || '')
        .replace(/\{\{price\}\}/g, price != null && price !== '' ? String(price) : '现价')
        .replace(/\{\{avgCost\}\}/g, avgCost != null ? String(avgCost) : '成本')
        .replace(/\{\{qty\}\}/g, qty != null ? String(qty) : '股数')
        .replace(/\{\{years\}\}/g, years != null && years !== '' ? String(years) : '8')
    }

    const PIE_COLORS = [
      '#3B82F6', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6',
      '#06B6D4', '#F97316', '#84CC16', '#EC4899', '#64748B',
    ]

    function newPortfolioItemId() {
      return 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
    }

    function localDateKey(date = new Date()) {
      const d = date instanceof Date ? date : new Date(date)
      if (Number.isNaN(d.getTime())) return ''
      const y = d.getFullYear()
      const m = String(d.getMonth() + 1).padStart(2, '0')
      const day = String(d.getDate()).padStart(2, '0')
      return y + '-' + m + '-' + day
    }

    function shiftMonth(year, month, delta) {
      const d = new Date(year, month - 1 + delta, 1)
      return { year: d.getFullYear(), month: d.getMonth() + 1 }
    }

    function blankPortfolioItem(taxonomy) {
      const major = (taxonomy && taxonomy[0]) || { id: 'other', children: [{ id: 'other.misc' }] }
      const child = (major.children && major.children[0]) || { id: major.id }
      return {
        id: newPortfolioItemId(),
        category: child.id,
        name: '',
        symbol: '',
        amount: '',
        note: '',
      }
    }

    function rowsFromPortfolio(portfolio, taxonomy) {
      const rows = ((portfolio && portfolio.items) || []).map((it) => ({
        id: it.id || newPortfolioItemId(),
        category: it.category || 'other.misc',
        name: it.name || '',
        symbol: it.symbol || '',
        amount: it.amount == null || it.amount === '' ? '' : String(it.amount),
        note: it.note || '',
      }))
      return rows.length ? rows : [blankPortfolioItem(taxonomy || [])]
    }

    function PortfolioCalendar({
      year, month, savedSet, selected, rangeStart, rangeEnd,
      mode = 'single', hint, onSelect, onMonthChange,
    }) {
      const today = localDateKey()
      const first = new Date(year, month - 1, 1)
      const startPad = (first.getDay() + 6) % 7 // Monday-first
      const daysInMonth = new Date(year, month, 0).getDate()
      const cells = []
      for (let i = 0; i < startPad; i++) cells.push(null)
      for (let d = 1; d <= daysInMonth; d++) cells.push(d)
      while (cells.length % 7 !== 0) cells.push(null)

      const lo = rangeStart && rangeEnd
        ? (rangeStart <= rangeEnd ? rangeStart : rangeEnd)
        : (rangeStart || '')
      const hi = rangeStart && rangeEnd
        ? (rangeStart <= rangeEnd ? rangeEnd : rangeStart)
        : (rangeStart || '')

      const cellStyle = (day) => {
        if (!day) return { height: 30 }
        const key = year + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0')
        const saved = savedSet.has(key)
        const isEndpoint = mode === 'range'
          ? (key === rangeStart || key === rangeEnd)
          : selected === key
        const inRange = mode === 'range' && lo && hi && key >= lo && key <= hi
        const isToday = today === key
        return {
          height: 30,
          borderRadius: 6,
          border: isEndpoint
            ? '1px solid var(--dsw-alias-brand-primary)'
            : isToday
              ? '0.5px solid var(--dsw-alias-border-l2)'
              : '0.5px solid transparent',
          background: isEndpoint
            ? 'var(--dsw-alias-interactive-bg-active)'
            : inRange && saved
              ? 'color-mix(in srgb, var(--dsw-alias-brand-primary) 14%, transparent)'
              : saved
                ? 'var(--dsw-alias-bg-layer-2)'
                : 'transparent',
          color: saved
            ? 'var(--dsw-alias-label-primary)'
            : 'var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))',
          opacity: saved ? 1 : 0.38,
          fontSize: 12,
          fontWeight: isEndpoint || isToday ? 650 : 500,
          cursor: saved ? 'pointer' : 'not-allowed',
        }
      }

      return h('div', { style: { display: 'grid', gap: 8 } }, [
        h('div', {
          key: 'nav',
          style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
        }, [
          h('button', {
            key: 'prev',
            type: 'button',
            style: css.btnGhost,
            onClick: () => onMonthChange(shiftMonth(year, month, -1)),
          }, '‹'),
          h('div', { key: 'label', style: { fontSize: 13, fontWeight: 650 } },
            year + '年' + month + '月'),
          h('button', {
            key: 'next',
            type: 'button',
            style: css.btnGhost,
            onClick: () => onMonthChange(shiftMonth(year, month, 1)),
          }, '›'),
        ]),
        h('div', {
          key: 'dow',
          style: { display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2, textAlign: 'center' },
        }, ['一', '二', '三', '四', '五', '六', '日'].map((d) => h('div', {
          key: d,
          style: { ...css.muted, fontSize: 11, padding: '2px 0' },
        }, d))),
        h('div', {
          key: 'grid',
          style: { display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2 },
        }, cells.map((day, i) => {
          if (!day) return h('div', { key: 'e' + i, style: { height: 30 } })
          const key = year + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0')
          const saved = savedSet.has(key)
          return h('button', {
            key,
            type: 'button',
            disabled: !saved,
            style: cellStyle(day),
            title: saved
              ? (mode === 'range' ? ('选择 ' + key) : ('查看 ' + key))
              : (key + ' 无记录'),
            onClick: () => { if (saved) onSelect(key) },
          }, day)
        })),
        hint
          ? h('div', { key: 'hint', style: { ...css.muted, fontSize: 11, lineHeight: 1.45 } }, hint)
          : null,
      ])
    }

    function ExportRangePopover({
      open, anchorRef, savedSet, historyCount, from, to, busy, error, onClose, onChange, onConfirm,
    }) {
      const popRef = useRef(null)
      const now = new Date()
      const [year, setYear] = useState(now.getFullYear())
      const [month, setMonth] = useState(now.getMonth() + 1)

      useEffect(() => {
        if (!open) return undefined
        const seed = from || to || localDateKey()
        const parts = String(seed).split('-').map(Number)
        if (parts[0] && parts[1]) {
          setYear(parts[0])
          setMonth(parts[1])
        }
        const onDoc = (e) => {
          const pop = popRef.current
          const anchor = anchorRef && anchorRef.current
          if (pop && pop.contains(e.target)) return
          if (anchor && anchor.contains(e.target)) return
          onClose && onClose()
        }
        const onKey = (e) => { if (e.key === 'Escape') onClose && onClose() }
        document.addEventListener('mousedown', onDoc)
        document.addEventListener('keydown', onKey)
        return () => {
          document.removeEventListener('mousedown', onDoc)
          document.removeEventListener('keydown', onKey)
        }
      }, [open, from, to, anchorRef, onClose])

      if (!open) return null

      const ready = Boolean(from && to)
      const label = ready
        ? (from === to ? from : (from + ' ~ ' + to))
        : (from ? (from + ' ~ …') : '先点有数据的日期')

      function pickDay(key) {
        if (!savedSet.has(key)) return
        if (!from || (from && to)) {
          onChange(key, key)
          return
        }
        if (key < from) onChange(key, from)
        else onChange(from, key)
      }

      return h('div', {
        ref: popRef,
        style: {
          position: 'absolute',
          top: 'calc(100% + 8px)',
          right: 0,
          zIndex: 40,
          width: 300,
          ...css.card,
          boxShadow: '0 10px 28px color-mix(in srgb, #000 18%, transparent)',
          padding: 12,
        },
      }, [
        h('div', {
          key: 'head',
          style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
        }, [
          h('div', { key: 't', style: { fontSize: 13, fontWeight: 650 } }, '选择导出时间范围'),
          h('button', {
            key: 'x',
            type: 'button',
            style: css.btnGhost,
            onClick: onClose,
          }, '关闭'),
        ]),
        h(PortfolioCalendar, {
          key: 'cal',
          year,
          month,
          savedSet,
          mode: 'range',
          rangeStart: from,
          rangeEnd: to,
          onSelect: pickDay,
          onMonthChange: ({ year: y, month: m }) => {
            setYear(y)
            setMonth(m)
          },
          hint: '有记录可点；无保存已置灰。已记录 '
            + (historyCount != null ? historyCount : savedSet.size)
            + ' 天。起止可同一天，点两次不同日期形成区间。',
        }),
        h('div', {
          key: 'sel',
          style: { ...css.muted, marginTop: 4, fontSize: 12 },
        }, '已选：' + label),
        error ? h('div', {
          key: 'err',
          style: { ...css.danger, marginTop: 6, fontSize: 12 },
        }, error) : null,
        h('div', {
          key: 'actions',
          style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 },
        }, [
          h('button', {
            key: 'cancel',
            type: 'button',
            style: css.btn,
            onClick: onClose,
          }, '取消'),
          h('button', {
            key: 'ok',
            type: 'button',
            style: css.btnPrimary,
            disabled: busy || !ready || savedSet.size === 0,
            onClick: onConfirm,
          }, busy ? '导出中…' : '确定导出'),
        ]),
      ])
    }

    function formatMoney(n) {
      const num = Number(n)
      if (!Number.isFinite(num)) return '—'
      return num.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
    }

    function portfolioMajorOf(taxonomy, categoryId) {
      const id = String(categoryId || '')
      const majorId = id.includes('.') ? id.split('.')[0] : id
      return (taxonomy || []).find((m) => m.id === majorId) || (taxonomy && taxonomy[0]) || null
    }

    function summarizeLocalPortfolio(items, currency, taxonomy) {
      const rows = (items || []).map((it) => ({
        ...it,
        amount: Number(it.amount) || 0,
      }))
      const total = rows.reduce((s, it) => s + it.amount, 0)
      const byMajor = new Map()
      for (const it of rows) {
        if (it.amount <= 0) continue
        const major = portfolioMajorOf(taxonomy, it.category)
        const majorId = (major && major.id) || String(it.category || 'other').split('.')[0]
        const label = (major && major.label) || majorId
        const prev = byMajor.get(majorId) || { id: majorId, label, amount: 0 }
        prev.amount += it.amount
        byMajor.set(majorId, prev)
      }
      const slices = [...byMajor.values()]
        .filter((r) => r.amount > 0)
        .sort((a, b) => b.amount - a.amount)
        .map((r) => ({
          ...r,
          share: total > 0 ? r.amount / total : 0,
        }))
      return { currency: currency || 'CNY', total, slices, itemCount: rows.filter((r) => r.name || r.symbol || r.amount > 0).length }
    }

    function buildLocalChatPrompt(items, currency, taxonomy) {
      const summary = (() => {
        const rows = (items || []).map((it) => {
          const major = portfolioMajorOf(taxonomy, it.category)
          const child = major && (major.children || []).find((c) => c.id === it.category)
          return {
            ...it,
            amount: Number(it.amount) || 0,
            majorLabel: (major && major.label) || '其他',
            categoryLabel: (child && child.label) || it.category || '未分类',
            bucket: (major && major.bucket) || '其他',
          }
        }).filter((it) => it.name || it.symbol || it.amount > 0)
        const total = rows.reduce((s, it) => s + it.amount, 0)
        const byMajor = new Map()
        const byBucket = new Map()
        for (const it of rows) {
          const add = (map, key, label) => {
            const prev = map.get(key) || { label, amount: 0, count: 0 }
            prev.amount += it.amount
            prev.count += 1
            map.set(key, prev)
          }
          add(byMajor, it.majorLabel, it.majorLabel)
          add(byBucket, it.bucket, it.bucket)
        }
        return { rows, total, byMajor: [...byMajor.values()], byBucket: [...byBucket.values()] }
      })()
      const fmt = formatMoney
      const pct = (amount) => summary.total > 0 ? ((amount / summary.total) * 100).toFixed(1) + '%' : '0%'
      const lines = [
        '请分析我的投资组合配置（用户手工维护的资产配置页，与档案工作台/持仓档案无关，请勿调用 stock_os 去改档案）：',
        '',
        '币种：' + (currency || 'CNY'),
        '总市值/金额：' + fmt(summary.total),
        '明细条数：' + summary.rows.length,
        '',
        '按大类：',
      ]
      if (!summary.byMajor.length) lines.push('- （暂无条目）')
      else {
        for (const row of summary.byMajor.sort((a, b) => b.amount - a.amount)) {
          lines.push('- ' + row.label + '：' + fmt(row.amount) + '（' + pct(row.amount) + '，' + row.count + ' 条）')
        }
      }
      lines.push('', '按风险桶：')
      if (!summary.byBucket.length) lines.push('- （暂无条目）')
      else {
        for (const row of summary.byBucket.sort((a, b) => b.amount - a.amount)) {
          lines.push('- ' + row.label + '：' + fmt(row.amount) + '（' + pct(row.amount) + '）')
        }
      }
      lines.push('', '明细：')
      if (!summary.rows.length) lines.push('（空）')
      else {
        summary.rows.forEach((it, i) => {
          const who = [it.name, it.symbol].filter(Boolean).join(' ')
          const note = it.note ? ' · 备注：' + it.note : ''
          lines.push(
            (i + 1) + '. [' + it.majorLabel + '/' + it.categoryLabel + '] '
            + (who || '未命名') + ' · ' + fmt(it.amount) + '（' + pct(it.amount) + '）' + note,
          )
        })
      }
      lines.push(
        '',
        '请从以下方面点评，并给出可执行的调整建议（不要假设我有未列出的仓位）：',
        '1) 大类集中度与风险桶结构是否合理',
        '2) 单一品种/单一品类是否过重',
        '3) 流动性、久期与保本资产是否够用',
        '4) 抗通胀/避险敞口是否缺失或过量',
        '5) 按我的现状给一版更均衡的目标比例区间（说明假设）',
      )
      return lines.join('\n')
    }

    function portfolioToCsvLocal(items, currency, taxonomy) {
      const rows = (items || []).map((it) => {
        const major = portfolioMajorOf(taxonomy, it.category)
        const child = major && (major.children || []).find((c) => c.id === it.category)
        return {
          majorLabel: (major && major.label) || '',
          categoryLabel: (child && child.label) || it.category || '',
          bucket: (major && major.bucket) || '',
          name: it.name || '',
          symbol: it.symbol || '',
          amount: Number(it.amount) || 0,
          note: it.note || '',
        }
      })
      const total = rows.reduce((s, r) => s + r.amount, 0)
      const esc = (v) => {
        const s = String(v == null ? '' : v)
        return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
      }
      const lines = [['大类', '细分品类', '风险桶', '名称', '代码', '金额', '占比%', '币种', '备注'].join(',')]
      for (const r of rows) {
        lines.push([
          r.majorLabel, r.categoryLabel, r.bucket, r.name, r.symbol, r.amount,
          total > 0 ? ((r.amount / total) * 100).toFixed(2) : '0.00',
          currency || 'CNY', r.note,
        ].map(esc).join(','))
      }
      lines.push(['合计', '', '', '', '', total, total > 0 ? '100.00' : '0.00', currency || 'CNY', ''].map(esc).join(','))
      return '\uFEFF' + lines.join('\r\n')
    }

    function PieChart({ slices, size = 220 }) {
      const data = (slices || []).filter((s) => s.amount > 0)
      const total = data.reduce((s, x) => s + x.amount, 0)
      if (!data.length || total <= 0) {
        return h('div', {
          style: {
            ...css.empty,
            width: size,
            height: size,
            boxSizing: 'border-box',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto',
          },
        }, '填写金额后显示占比饼图')
      }
      const r = size / 2
      const inner = r * 0.58
      let angle = -Math.PI / 2
      const paths = data.length === 1
        ? [h('circle', {
          key: data[0].id || 'only',
          cx: r,
          cy: r,
          r,
          fill: PIE_COLORS[0],
        })]
        : data.map((slice, i) => {
          const sweep = (slice.amount / total) * Math.PI * 2
          const start = angle
          const end = angle + sweep
          angle = end
          const x1 = r + r * Math.cos(start)
          const y1 = r + r * Math.sin(start)
          const x2 = r + r * Math.cos(end)
          const y2 = r + r * Math.sin(end)
          const large = sweep > Math.PI ? 1 : 0
          const d = [
            'M', r, r,
            'L', x1, y1,
            'A', r, r, 0, large, 1, x2, y2,
            'Z',
          ].join(' ')
          return h('path', {
            key: slice.id || i,
            d,
            fill: PIE_COLORS[i % PIE_COLORS.length],
            stroke: 'var(--dsw-alias-bg-layer-1)',
            strokeWidth: 1.5,
          })
        })
      return h('div', { style: { position: 'relative', width: size, height: size, margin: '0 auto' } }, [
        h('svg', {
          key: 'svg',
          width: size,
          height: size,
          viewBox: '0 0 ' + size + ' ' + size,
          role: 'img',
          'aria-label': '投资组合占比',
        }, paths),
        h('div', {
          key: 'hole',
          style: {
            position: 'absolute',
            left: (size - inner * 2) / 2,
            top: (size - inner * 2) / 2,
            width: inner * 2,
            height: inner * 2,
            borderRadius: '50%',
            background: 'var(--dsw-alias-bg-layer-1)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            pointerEvents: 'none',
          },
        }, [
          h('div', { key: 'l', style: { ...css.muted, fontSize: 11 } }, '合计'),
          h('div', {
            key: 'v',
            style: { fontSize: 13, fontWeight: 650, textAlign: 'center', padding: '0 8px', wordBreak: 'break-all' },
          }, formatMoney(total)),
        ]),
      ])
    }

    function PortfolioView({ ctx }) {
      const todayKey = localDateKey()
      const [taxonomy, setTaxonomy] = useState([])
      const [items, setItems] = useState([])
      const [currency, setCurrency] = useState('CNY')
      const [error, setError] = useState('')
      const [status, setStatus] = useState('')
      const [busy, setBusy] = useState(false)
      const [dirty, setDirty] = useState(false)
      const [loaded, setLoaded] = useState(false)
      const [pieMode, setPieMode] = useState('major')
      const [historyDates, setHistoryDates] = useState([])
      const [exportFrom, setExportFrom] = useState('')
      const [exportTo, setExportTo] = useState('')
      const [exportOpen, setExportOpen] = useState(false)
      const [exportError, setExportError] = useState('')
      const exportBtnRef = useRef(null)

      function applyLoaded(data) {
        if (data.taxonomy) setTaxonomy(data.taxonomy)
        setHistoryDates(data.historyDates || [])
        setCurrency((data.portfolio && data.portfolio.currency) || 'CNY')
        setItems(rowsFromPortfolio(data.portfolio, data.taxonomy))
        setDirty(false)
        setError('')
        setStatus(data.portfolio && data.portfolio.updatedAt
          ? '当前组合 · 上次保存 ' + String(data.portfolio.updatedAt).replace('T', ' ').slice(0, 19)
          : '空白组合，自行填写后保存')
        setLoaded(true)
      }

      const load = useCallback(async () => {
        try {
          const data = await api('/api/portfolio')
          applyLoaded(data)
        } catch (err) {
          setError(err.message || String(err))
        }
      }, [])

      useEffect(() => { load() }, [load])

      function patchItem(id, patch) {
        setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)))
        setDirty(true)
        setStatus('有未保存更改')
      }

      function changeMajor(id, majorId) {
        const major = (taxonomy || []).find((m) => m.id === majorId)
        const first = major && major.children && major.children[0]
        patchItem(id, { category: (first && first.id) || majorId })
      }

      function addItem() {
        setItems((prev) => prev.concat([blankPortfolioItem(taxonomy)]))
        setDirty(true)
        setStatus('有未保存更改')
      }

      function removeItem(id) {
        setItems((prev) => {
          const next = prev.filter((it) => it.id !== id)
          return next.length ? next : [blankPortfolioItem(taxonomy)]
        })
        setDirty(true)
        setStatus('有未保存更改')
      }

      async function save() {
        setBusy(true)
        setError('')
        try {
          const payload = {
            currency: currency.trim().toUpperCase() || 'CNY',
            items: items.map((it) => ({
              id: it.id,
              category: it.category,
              name: it.name,
              symbol: it.symbol,
              amount: Number(it.amount) || 0,
              note: it.note,
            })),
          }
          const data = await api('/api/portfolio', {
            method: 'POST',
            body: JSON.stringify(payload),
          })
          setHistoryDates(data.historyDates || [])
          setItems(rowsFromPortfolio(data.portfolio, taxonomy))
          setCurrency((data.portfolio && data.portfolio.currency) || payload.currency)
          setDirty(false)
          setStatus('已保存到今天 ' + todayKey + ' · '
            + String((data.portfolio && data.portfolio.updatedAt) || '').replace('T', ' ').slice(0, 19))
        } catch (err) {
          setError(err.message || String(err))
        } finally {
          setBusy(false)
        }
      }

      function analyzeInChat() {
        const prompt = buildLocalChatPrompt(items, currency, taxonomy)
        setError('')
        try {
          const mode = sendPromptToChat(ctx, prompt, { forceNew: false })
          setStatus(mode === 'current'
            ? '已写入当前对话草稿，可直接发送'
            : '已开新对话并填入组合分析提示词')
        } catch (err) {
          setError(err.message || String(err))
        }
      }

      function openExportPopover() {
        const dates = new Set(historyDates || [])
        setExportError('')
        if (!exportFrom && !exportTo) {
          const seed = dates.has(todayKey)
            ? todayKey
            : (historyDates[historyDates.length - 1] || '')
          if (seed) {
            setExportFrom(seed)
            setExportTo(seed)
          }
        }
        setExportOpen((v) => !v)
      }

      async function exportExcelRange() {
        const dates = new Set(historyDates || [])
        const from = (exportFrom || '').trim()
        const to = (exportTo || '').trim()
        if (!from || !to) {
          setExportError('请选择有数据的起止日期')
          return
        }
        if (!dates.has(from) || !dates.has(to)) {
          setExportError('起止日期都必须是有历史数据的日期')
          return
        }
        setBusy(true)
        setExportError('')
        setError('')
        try {
          const qs = new URLSearchParams()
          qs.set('from', from)
          qs.set('to', to)
          const res = await fetch(API + '/api/portfolio/export?' + qs.toString(), {
            credentials: 'same-origin',
          })
          if (!res.ok) {
            const data = await res.json().catch(() => ({}))
            throw new Error(data.error || ('HTTP ' + res.status))
          }
          const blob = await res.blob()
          const url = URL.createObjectURL(blob)
          const a = document.createElement('a')
          a.href = url
          a.download = '投资组合-' + from + '_' + to + '.csv'
          document.body.appendChild(a)
          a.click()
          a.remove()
          URL.revokeObjectURL(url)
          setStatus('已导出 ' + (from === to ? from : (from + ' ~ ' + to)))
          setExportOpen(false)
        } catch (err) {
          setExportError(err.message || String(err))
        } finally {
          setBusy(false)
        }
      }

      async function importFromFile(file) {
        if (!file) return
        setError('')
        setBusy(true)
        try {
          const text = await file.text()
          const data = await api('/api/portfolio/import', {
            method: 'POST',
            body: JSON.stringify({ text }),
          })
          setItems(rowsFromPortfolio(data.portfolio, taxonomy))
          setCurrency((data.portfolio && data.portfolio.currency) || currency || 'CNY')
          setDirty(true)
          setStatus('已导入 ' + ((data.portfolio && data.portfolio.items) || []).length
            + ' 条（尚未保存，确认后点保存写入今天）')
        } catch (err) {
          setError(err.message || String(err))
        } finally {
          setBusy(false)
        }
      }

      function pickImportFile() {
        const input = document.createElement('input')
        input.type = 'file'
        input.accept = '.csv,.json,text/csv,application/json'
        input.onchange = () => {
          const file = input.files && input.files[0]
          if (file) importFromFile(file)
        }
        input.click()
      }

      const savedSet = new Set(historyDates || [])
      const localSummary = summarizeLocalPortfolio(items, currency, taxonomy)
      const pieSlices = (() => {
        if (pieMode === 'item') {
          return items
            .map((it) => ({
              id: it.id,
              label: it.name || it.symbol || '未命名',
              amount: Number(it.amount) || 0,
            }))
            .filter((s) => s.amount > 0)
            .sort((a, b) => b.amount - a.amount)
        }
        return localSummary.slices.map((s) => ({
          id: s.id,
          label: s.label,
          amount: s.amount,
          share: s.share,
        }))
      })()

      const selectStyle = {
        ...css.input,
        padding: '6px 8px',
        fontSize: 12,
      }

      return h('div', { style: { display: 'grid', gap: 14 } }, [
        h('div', {
          key: 'intro',
          style: { ...css.card, display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' },
        }, [
          h('div', { key: 'txt', style: { minWidth: 220, flex: '1 1 280px' } }, [
            h('div', { key: 't', style: { fontSize: 14, fontWeight: 650 } }, '手工资产配置'),
            h('div', { key: 's', style: { ...css.muted, marginTop: 4, lineHeight: 1.5 } },
              '每天保存只留一条历史（当天最后一次）。导出 Excel 可在悬浮日历里选时间范围。「发送到对话分析」有当前对话则接着发，否则开新对话。'),
            status ? h('div', { key: 'st', style: { ...css.muted, marginTop: 6 } }, status) : null,
          ]),
          h('div', { key: 'actions', style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } }, [
            h('label', { key: 'cur', style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 } }, [
              h('span', { key: 'l', style: css.muted }, '币种'),
              h('input', {
                key: 'i',
                style: { ...css.input, width: 72, padding: '6px 8px' },
                value: currency,
                onChange: (e) => {
                  setCurrency(e.target.value)
                  setDirty(true)
                  setStatus('有未保存更改')
                },
              }),
            ]),
            h('button', {
              key: 'save',
              type: 'button',
              style: css.btnPrimary,
              disabled: busy || !loaded,
              onClick: save,
            }, busy ? '保存中…' : (dirty ? '保存' : '已保存')),
            h('button', {
              key: 'chat',
              type: 'button',
              style: css.btn,
              title: '有当前对话则写入该对话草稿；否则自动开新对话',
              onClick: analyzeInChat,
            }, '发送到对话分析'),
            h('div', {
              key: 'exportWrap',
              ref: exportBtnRef,
              style: { position: 'relative', display: 'inline-flex' },
            }, [
              h('button', {
                key: 'export',
                type: 'button',
                style: css.btn,
                disabled: busy || savedSet.size === 0,
                title: savedSet.size === 0 ? '暂无历史数据可导出' : '选择时间范围后导出',
                onClick: openExportPopover,
              }, '导出 Excel'),
              h(ExportRangePopover, {
                key: 'pop',
                open: exportOpen,
                anchorRef: exportBtnRef,
                savedSet,
                historyCount: historyDates.length || 0,
                from: exportFrom,
                to: exportTo,
                busy,
                error: exportError,
                onClose: () => setExportOpen(false),
                onChange: (from, to) => {
                  setExportFrom(from)
                  setExportTo(to)
                  setExportError('')
                },
                onConfirm: exportExcelRange,
              }),
            ]),
            h('button', {
              key: 'import',
              type: 'button',
              style: css.btn,
              disabled: busy,
              onClick: pickImportFile,
            }, '导入'),
            h('button', {
              key: 'reload',
              type: 'button',
              style: css.btnGhost,
              disabled: busy,
              onClick: load,
            }, '重新加载'),
          ]),
        ]),
        error ? h('div', {
          key: 'err',
          style: { ...css.card, ...css.danger },
        }, error) : null,
        h('div', {
          key: 'main',
          style: {
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)',
            gap: 14,
            alignItems: 'stretch',
            minHeight: 460,
          },
        }, [
          h('div', {
            key: 'chart',
            style: {
              ...css.card,
              display: 'flex',
              flexDirection: 'column',
              minHeight: 460,
              height: '100%',
            },
          }, [
            h('div', {
              key: 'head',
              style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10 },
            }, [
              h('div', { key: 't', style: { fontSize: 13, fontWeight: 650 } }, '占比饼图'),
              h('div', { key: 'mode', style: { display: 'flex', gap: 4 } }, [
                ['major', '按大类'],
                ['item', '按明细'],
              ].map(([id, label]) => h('button', {
                key: id,
                type: 'button',
                style: {
                  ...css.btnGhost,
                  fontWeight: pieMode === id ? 650 : 500,
                  color: pieMode === id
                    ? 'var(--dsw-alias-label-primary)'
                    : 'var(--dsw-alias-label-secondary)',
                  borderBottom: pieMode === id
                    ? '2px solid var(--dsw-alias-brand-primary)'
                    : '2px solid transparent',
                  borderRadius: 0,
                },
                onClick: () => setPieMode(id),
              }, label))),
            ]),
            h('div', {
              key: 'pieWrap',
              style: {
                flex: 1,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                minHeight: 320,
                padding: '8px 0',
              },
            }, h(PieChart, { key: 'pie', slices: pieSlices, size: 320 })),
            h('div', { key: 'legend', style: { marginTop: 4, display: 'grid', gap: 6 } },
              pieSlices.length
                ? pieSlices.map((s, i) => h('div', {
                  key: s.id || i,
                  style: {
                    display: 'grid',
                    gridTemplateColumns: '10px 1fr auto',
                    gap: 8,
                    alignItems: 'center',
                    fontSize: 12,
                  },
                }, [
                  h('span', {
                    key: 'c',
                    style: {
                      width: 10,
                      height: 10,
                      borderRadius: 2,
                      background: PIE_COLORS[i % PIE_COLORS.length],
                    },
                  }),
                  h('span', { key: 'n', style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
                    s.label),
                  h('span', { key: 'p', style: css.muted },
                    formatMoney(s.amount)
                    + ' · '
                    + (localSummary.total > 0 ? ((s.amount / localSummary.total) * 100).toFixed(1) : '0.0')
                    + '%'),
                ]))
                : h('div', { key: 'empty', style: css.muted }, '还没有有效金额')),
            h('div', {
              key: 'sum',
              style: { ...css.muted, marginTop: 12, borderTop: '0.5px solid var(--dsw-alias-border-l1)', paddingTop: 10 },
            },
            '合计 ' + formatMoney(localSummary.total)
              + ' ' + (currency || 'CNY')
              + ' · ' + localSummary.itemCount + ' 条'),
          ]),
          h('div', { key: 'table', style: { ...css.card, minHeight: 460, height: '100%' } }, [
            h('div', {
              key: 'th',
              style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
            }, [
              h('div', { key: 't', style: { fontSize: 13, fontWeight: 650 } }, '持仓明细'),
              h('button', {
                key: 'add',
                type: 'button',
                style: css.btn,
                onClick: addItem,
              }, '添加一行'),
            ]),
            h('div', { key: 'rows', style: { display: 'grid', gap: 10 } },
              items.map((it) => {
                const major = portfolioMajorOf(taxonomy, it.category)
                const children = (major && major.children) || []
                return h('div', {
                  key: it.id,
                  style: {
                    border: '0.5px solid var(--dsw-alias-border-l1)',
                    borderRadius: 10,
                    padding: 10,
                    display: 'grid',
                    gap: 8,
                    background: 'var(--dsw-alias-bg-base)',
                  },
                }, [
                  h('div', {
                    key: 'r1',
                    style: {
                      display: 'grid',
                      gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.2fr) auto',
                      gap: 8,
                    },
                  }, [
                    h('select', {
                      key: 'major',
                      style: selectStyle,
                      value: (major && major.id) || '',
                      onChange: (e) => changeMajor(it.id, e.target.value),
                    }, (taxonomy || []).map((m) => h('option', { key: m.id, value: m.id }, m.label))),
                    h('select', {
                      key: 'cat',
                      style: selectStyle,
                      value: it.category,
                      onChange: (e) => patchItem(it.id, { category: e.target.value }),
                    }, children.map((c) => h('option', { key: c.id, value: c.id }, c.label))),
                    h('button', {
                      key: 'del',
                      type: 'button',
                      style: { ...css.btnGhost, ...css.danger, padding: '6px 8px' },
                      onClick: () => removeItem(it.id),
                      title: '删除此行',
                    }, '删除'),
                  ]),
                  h('div', {
                    key: 'r2',
                    style: {
                      display: 'grid',
                      gridTemplateColumns: 'minmax(0, 1.4fr) minmax(0, 1fr) minmax(0, 0.9fr)',
                      gap: 8,
                    },
                  }, [
                    h('input', {
                      key: 'name',
                      style: css.input,
                      placeholder: '名称，如 上证指数 / 余额宝',
                      value: it.name,
                      onChange: (e) => patchItem(it.id, { name: e.target.value }),
                    }),
                    h('input', {
                      key: 'symbol',
                      style: css.input,
                      placeholder: '代码（可选）',
                      value: it.symbol,
                      onChange: (e) => patchItem(it.id, { symbol: e.target.value }),
                    }),
                    h('input', {
                      key: 'amount',
                      style: css.input,
                      type: 'number',
                      min: '0',
                      step: 'any',
                      placeholder: '金额',
                      value: it.amount,
                      onChange: (e) => patchItem(it.id, { amount: e.target.value }),
                    }),
                  ]),
                  h('input', {
                    key: 'note',
                    style: css.input,
                    placeholder: '备注（可选）',
                    value: it.note,
                    onChange: (e) => patchItem(it.id, { note: e.target.value }),
                  }),
                ])
              })),
          ]),
        ]),
      ])
    }

    const MEETINGS_ANNUAL = [
      {
        when: '1月',
        name: '中央纪委全会',
        cycle: '每年',
        focus: '反腐与作风建设年度部署',
        watch: '权力运行与地方执行力的约束信号',
        hot: false,
      },
      {
        when: '3月',
        name: '全国两会（人大 + 政协）',
        cycle: '每年',
        focus: '政府工作报告、预算与计划；把党的主张转化为国家意志',
        watch: 'GDP 目标、赤字率、专项债、重点任务；换届年看人事与机构改革',
        hot: true,
      },
      {
        when: '4 / 7 / 10 / 12月',
        name: '中央政治局会议（经济议题）',
        cycle: '季度常见',
        focus: '研判季度经济形势，部署下一阶段政策',
        watch: '7月常定调下半年；12月常为中央经济工作会议预热',
        hot: false,
      },
      {
        when: '秋冬（多在10–11月）',
        name: '中央全会',
        cycle: '每年至少1次',
        focus: '落实党代会决策；一次一题（改革、规划、法治、党建等）',
        watch: '公报与决定/建议全文；是否出现跨年度改革或规划文件',
        hot: true,
      },
      {
        when: '12月',
        name: '中央经济工作会议',
        cycle: '每年',
        focus: '全年总结 + 来年总基调、宏观政策与重点任务',
        watch: '总基调表述、财政/货币政策措辞、重点任务清单',
        hot: true,
      },
      {
        when: '中央经济工作会议后',
        name: '中央农村工作会议等专题会',
        cycle: '每年常见',
        focus: '把年度经济部署落到三农、金融系统等专项领域',
        watch: '粮食安全、乡村振兴、地方融资与风险处置等落地细节',
        hot: false,
      },
    ]

    const MEETINGS_CYCLE = [
      {
        when: '党代会年·秋',
        name: '中国共产党全国代表大会（XX大）',
        cycle: '每5年',
        focus: '中长期方向、人事换届；经济板块给出五年甚至更长目标',
        watch: '大会报告中的阶段目标、新表述、重点产业与安全发展叙事',
        hot: true,
      },
      {
        when: '党代会闭幕后即开',
        name: '一中全会',
        cycle: '每届第1次',
        focus: '选举中央领导机构',
        watch: '政治局、常委会、总书记等人选',
        hot: false,
      },
      {
        when: '党代会次年·春',
        name: '二中全会 → 换届两会',
        cycle: '每届换届',
        focus: '国家机关人事建议；国家主席、总理等换届；机构改革方案',
        watch: '国务院组成人员、部委调整、机构改革落地节奏',
        hot: true,
      },
      {
        when: '任期内（常为第2–3年）',
        name: '三中全会（经济/改革主题时）',
        cycle: '约每5–10年重磅',
        focus: '经济体制改革总纲领，影响跨多个五年规划',
        watch: '决定全文：市场与政府关系、要素改革、开放与安全并重条款',
        hot: true,
      },
      {
        when: '规划衔接年·秋',
        name: '审议五年规划建议的中央全会',
        cycle: '约每5年',
        focus: '通过《五年规划建议》（近年可在四中或五中，视日程调整）',
        watch: '增长、科技、民生、安全等指标方向',
        hot: true,
      },
      {
        when: '规划建议次年·3月',
        name: '全国人大审议批准五年规划纲要',
        cycle: '约每5年',
        focus: '把建议细化为可执行的国家规划纲要与重大工程清单',
        watch: '量化目标、重大项目、「两重」「两新」等落地载体',
        hot: true,
      },
      {
        when: '约每5年',
        name: '中央/全国金融工作会议',
        cycle: '约每5年',
        focus: '金融系统中长期改革、监管架构与风险处置总部署',
        watch: '监管格局、资本市场定位、地方债与中小金融机构改革',
        hot: false,
      },
    ]

    const MEETINGS_MONTH_RAIL = [
      { m: '1月', label: '纪委全会', hot: false },
      { m: '2月', label: '二中（换届年）', hot: false },
      { m: '3月', label: '全国两会', hot: true },
      { m: '4月', label: '政治局（季）', hot: false },
      { m: '7月', label: '政治局定调下半年', hot: true },
      { m: '10–11月', label: '中央全会', hot: true },
      { m: '12月', label: '中央经济工作会议', hot: true },
    ]

    const MEETINGS_PIPELINE = [
      ['党代会报告', '定方向与阶段目标（5年+）'],
      ['改革主题中央全会', '定体制机制总方案（跨周期）'],
      ['规划建议（中央全会）', '定未来5年发展蓝图'],
      ['五年规划纲要（两会）', '定指标、工程与部门分工'],
      ['中央经济工作会议', '定下一年度总基调与任务'],
      ['政府工作报告（两会）', '定当年增长目标与预算安排'],
      ['政治局 / 国务院常务会议', '做季度与高频政策微调'],
    ]

    const MEETINGS_EXAMPLE = [
      { year: '2022秋', event: '二十大 + 一中全会', note: '开启本届中央委员会周期；给出中长期目标框架' },
      { year: '2023春', event: '二中全会 + 换届两会', note: '国家机构换届；国务院机构改革' },
      { year: '2024夏', event: '二十届三中全会', note: '进一步全面深化改革决定' },
      { year: '2025秋', event: '二十届四中全会', note: '审议「十五五」规划建议（2026–2030）' },
      { year: '2026春', event: '全国人大审议「十五五」纲要', note: '规划从党的建议转为国家意志与执行文本' },
      { year: '2026秋', event: '二十届五中全会', note: '主题侧重全面从严治党（本届规划已前移至四中）' },
      { year: '每年12月 / 3月', event: '中央经济工作会议 → 次年两会', note: '把跨年度战略拆成年内目标、预算与政策工具箱' },
    ]

    function MeetingsTable({ rows }) {
      return h('div', {
        style: {
          border: '0.5px solid var(--dsw-alias-border-l1)',
          borderRadius: 10,
          overflow: 'hidden',
          background: 'var(--dsw-alias-bg-layer-1)',
        },
      }, [
        h('div', {
          key: 'head',
          style: {
            display: 'grid',
            gridTemplateColumns: '110px minmax(160px, 1.2fr) 88px minmax(0, 1.4fr) minmax(0, 1.5fr)',
            gap: 10,
            padding: '10px 12px',
            borderBottom: '0.5px solid var(--dsw-alias-border-l1)',
            background: 'var(--dsw-alias-bg-layer-2)',
            fontSize: 11,
            color: 'var(--dsw-alias-label-secondary)',
            fontWeight: 600,
          },
        }, ['时间', '会议', '周期', '讨论什么', '怎么看'].map((label) =>
          h('div', { key: label }, label))),
        ...rows.map((row, idx) => h('div', {
          key: row.name,
          style: {
            display: 'grid',
            gridTemplateColumns: '110px minmax(160px, 1.2fr) 88px minmax(0, 1.4fr) minmax(0, 1.5fr)',
            gap: 10,
            padding: '12px',
            borderTop: idx ? '0.5px solid var(--dsw-alias-border-l1)' : 'none',
            alignItems: 'start',
            fontSize: 12,
            lineHeight: 1.5,
          },
        }, [
          h('div', { key: 'when', style: { color: 'var(--dsw-alias-label-secondary)' } }, row.when),
          h('div', { key: 'name', style: { fontWeight: 600 } }, [
            row.name,
            row.hot
              ? h('span', {
                key: 'hot',
                style: { ...css.chip('warn'), marginLeft: 6, verticalAlign: 'middle' },
              }, '高关注')
              : null,
          ]),
          h('div', { key: 'cycle' },
            h('span', { style: css.chip(row.hot ? 'warn' : 'neutral') }, row.cycle)),
          h('div', { key: 'focus' }, row.focus),
          h('div', { key: 'watch', style: { color: 'var(--dsw-alias-label-secondary)' } }, row.watch),
        ])),
      ])
    }

    function MeetingsCalendarView() {
      return h('div', {
        style: { maxWidth: 980, display: 'grid', gap: 16 },
      }, [
        h('div', { key: 'intro', style: css.hero }, [
          h('div', {
            key: 't',
            style: { fontSize: 15, fontWeight: 650, marginBottom: 6 },
          }, '中国全国性会议时间线'),
          h('div', { key: 's', style: css.bodyText },
            '一年有哪些固定档，五年周期如何接力：看规划、经济走势与政策公布，通常盯这套节奏。'),
          h('div', {
            key: 'note',
            style: { ...css.muted, marginTop: 8 },
          }, '综合公开报道与常见制度安排；具体会期、议程以官方公告为准。'),
        ]),

        h('div', {
          key: 'stats',
          style: {
            display: 'grid',
            gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
            gap: 10,
          },
        }, [
          ['每年3月', '全国两会：年度目标与预算'],
          ['每年12月', '中央经济工作会议：来年定调'],
          ['每5年', '党代会 + 五年规划接力'],
        ].map(([value, label]) => h('div', {
          key: value,
          style: css.card,
        }, [
          h('div', {
            key: 'v',
            style: { fontSize: 16, fontWeight: 650, marginBottom: 4 },
          }, value),
          h('div', { key: 'l', style: css.muted }, label),
        ]))),

        h('div', {
          key: 'line',
          style: {
            ...css.card,
            borderColor: 'var(--dsw-alias-border-l2)',
            background: 'color-mix(in srgb, var(--dsw-alias-brand-primary) 8%, var(--dsw-alias-bg-layer-1))',
          },
        }, [
          h('div', { key: 't', style: { fontWeight: 650, marginBottom: 6 } }, '一句话主线'),
          h('div', { key: 'b', style: css.bodyText },
            '党代会与中央全会定中长期方向 → 五年规划建议/纲要落成国家蓝图 → 中央经济工作会议拆成年内政策 → 两会把目标与预算变成公开可执行文本。'),
        ]),

        h('div', { key: 'rail-wrap', style: { display: 'grid', gap: 8 } }, [
          h('div', {
            key: 'h',
            style: { fontSize: 14, fontWeight: 650 },
          }, '一年内：高关注月份'),
          h('div', { key: 'rail', style: css.card },
            MEETINGS_MONTH_RAIL.map((item, idx) => h('div', {
              key: item.m,
              style: {
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                padding: '8px 0',
                borderBottom: idx < MEETINGS_MONTH_RAIL.length - 1
                  ? '0.5px solid var(--dsw-alias-border-l1)'
                  : 'none',
              },
            }, [
              h('div', {
                key: 'm',
                style: {
                  width: 72,
                  color: 'var(--dsw-alias-label-secondary)',
                  fontSize: 12,
                  fontWeight: 600,
                },
              }, item.m),
              h('div', {
                key: 'dot',
                style: {
                  width: 8,
                  height: 8,
                  borderRadius: 99,
                  flexShrink: 0,
                  background: item.hot
                    ? 'var(--dsw-alias-brand-primary)'
                    : 'var(--dsw-alias-border-l2)',
                },
              }),
              h('div', {
                key: 'line',
                style: {
                  flex: 1,
                  height: 1,
                  background: 'var(--dsw-alias-border-l1)',
                },
              }),
              h('div', {
                key: 'label',
                style: {
                  fontSize: 13,
                  fontWeight: item.hot ? 600 : 500,
                },
              }, item.label),
              item.hot
                ? h('span', { key: 'hot', style: css.chip('warn') }, '高关注')
                : null,
            ])),
          ),
        ]),

        h('div', { key: 'annual', style: { display: 'grid', gap: 8 } }, [
          h('div', { key: 'h', style: { fontSize: 14, fontWeight: 650 } }, '每年开什么'),
          h(MeetingsTable, { key: 't', rows: MEETINGS_ANNUAL }),
        ]),

        h('div', { key: 'cycle', style: { display: 'grid', gap: 8 } }, [
          h('div', { key: 'h', style: { fontSize: 14, fontWeight: 650 } }, '每隔几年开什么'),
          h('div', { key: 's', style: css.muted },
            '一个完整党政换届与规划周期通常以党的全国代表大会为起点，约5年；重大经济体制改革决定往往具有更长跨度。'),
          h(MeetingsTable, { key: 't', rows: MEETINGS_CYCLE }),
        ]),

        h('div', {
          key: 'relay',
          style: {
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 1.1fr) minmax(0, 1.4fr)',
            gap: 12,
            alignItems: 'start',
          },
        }, [
          h('div', { key: 'pipe', style: css.card }, [
            h('div', {
              key: 'h',
              style: { fontWeight: 650, marginBottom: 10 },
            }, '政策如何接力落地'),
            ...MEETINGS_PIPELINE.map(([title, desc], idx) => h('div', {
              key: title,
              style: {
                display: 'flex',
                gap: 10,
                padding: '8px 0',
                borderTop: idx ? '0.5px solid var(--dsw-alias-border-l1)' : 'none',
              },
            }, [
              h('div', {
                key: 'n',
                style: {
                  width: 18,
                  color: 'var(--dsw-alias-brand-primary)',
                  fontWeight: 650,
                  fontSize: 12,
                },
              }, String(idx + 1)),
              h('div', { key: 'c' }, [
                h('div', { key: 't', style: { fontSize: 13, fontWeight: 600 } }, title),
                h('div', { key: 'd', style: css.muted }, desc),
              ]),
            ])),
          ]),
          h('div', { key: 'ex', style: css.card }, [
            h('div', {
              key: 'h',
              style: { fontWeight: 650, marginBottom: 10 },
            }, '本届示例：二十大周期（2022–2027）'),
            ...MEETINGS_EXAMPLE.map((item, idx) => h('div', {
              key: item.year + item.event,
              style: {
                padding: '8px 0',
                borderTop: idx ? '0.5px solid var(--dsw-alias-border-l1)' : 'none',
              },
            }, [
              h('div', {
                key: 'top',
                style: {
                  display: 'flex',
                  gap: 8,
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  marginBottom: 4,
                },
              }, [
                h('span', { key: 'y', style: css.chip('neutral') }, item.year),
                h('span', { key: 'e', style: { fontSize: 13, fontWeight: 600 } }, item.event),
              ]),
              h('div', { key: 'n', style: css.muted }, item.note),
            ])),
          ]),
        ]),

        h('div', {
          key: 'plenums',
          style: {
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: 12,
          },
        }, [
          h('div', { key: 'a', style: css.card }, [
            h('div', { key: 'h', style: { fontWeight: 650, marginBottom: 8 } }, '全会：人事与换届'),
            h('div', { key: 'b', style: css.bodyText },
              '一中：选举中央领导机构。二中：为国家机构换届提出人事建议。七中：筹备下一次党代会。'),
          ]),
          h('div', { key: 'b', style: css.card }, [
            h('div', { key: 'h', style: { fontWeight: 650, marginBottom: 8 } }, '全会：规划、改革与治理'),
            h('div', { key: 'c', style: css.bodyText },
              '三中常与重大改革相关。四中/五中常见承载五年规划建议、法治、治理或党建；「十五五」建议在二十届四中审议。'),
          ]),
        ]),

        h('div', {
          key: 'tip',
          style: { ...css.card, ...css.muted },
        }, '阅读提示：规格和内容共同决定信息含量。12月中央经济工作会议与3月政府工作报告，通常是观察短期宏观政策最直接的窗口。'),
      ])
    }

    function LedgerPage({ ctx }) {
      const [tab, setTab] = useState('dossiers')
      const [rows, setRows] = useState([])
      const [stats, setStats] = useState({ holding: 0, byStage: {} })
      const [dir, setDir] = useState('')
      const [selected, setSelected] = useState('')
      const [filter, setFilter] = useState('')
      const [error, setError] = useState('')
      const [playbookStage, setPlaybookStage] = useState('conductor')
      const [researchOpen, setResearchOpen] = useState(false)
      const [backupBusy, setBackupBusy] = useState('')
      const [backupNote, setBackupNote] = useState('')
      const t = ctx.locale.bind(NS)
      const selectedRow = rows.find((r) => r.symbol === selected) || null

      const refresh = useCallback(async () => {
        try {
          const data = await api('/api/list')
          setRows(data.rows || [])
          setStats(data.stats || { holding: 0, byStage: {} })
          setDir(data.dir || '')
          setError('')
          if (!selected && data.rows && data.rows[0]) setSelected(data.rows[0].symbol)
        } catch (err) {
          setError(err.message || String(err))
        }
      }, [selected])

      useEffect(() => { refresh() }, [])

      function continueInChat(dossier, promptOverride) {
        const symbol = dossier && dossier.symbol
        if (!symbol) return
        const prompt = promptOverride || (
          '打开 ' + symbol + (dossier.name ? '（' + dossier.name + '）' : '')
          + '：先 stock_next，再按返回的手册与建议调用推进。'
        )
        const nav = workspaceNav(ctx)
        if (dossier.sessionId && nav && typeof nav.openSession === 'function') {
          try {
            nav.openSession(dossier.sessionId)
            return
          } catch {
            // 会话可能已被删除，退回新开一个
          }
        }
        try {
          if (nav && typeof nav.startSession === 'function') {
            nav.startSession(undefined, { prompt, whenDraftExists: 'replace' })
            return
          }
        } catch {
          // fall through
        }
        try {
          if (navigator.clipboard) navigator.clipboard.writeText(prompt)
        } catch {
          // ignore
        }
      }

      async function removeDossier(symbol) {
        try {
          await api('/api/delete', {
            method: 'POST',
            body: JSON.stringify({ symbol }),
          })
          if (selected === symbol) setSelected('')
          await refresh()
        } catch (err) {
          setError(err.message || String(err))
        }
      }

      function openPlaybook(stage) {
        setPlaybookStage(stage || 'conductor')
        setTab('playbooks')
      }

      async function exportBackup() {
        setBackupBusy('export')
        setBackupNote('')
        setError('')
        try {
          const res = await fetch(API + '/api/backup/export', { credentials: 'same-origin' })
          if (!res.ok) {
            const data = await res.json().catch(() => ({}))
            throw new Error(data.error || ('HTTP ' + res.status))
          }
          const blob = await res.blob()
          const dispo = res.headers.get('content-disposition') || ''
          const named = /filename="([^"]+)"/.exec(dispo)
          const url = URL.createObjectURL(blob)
          const a = document.createElement('a')
          a.href = url
          a.download = named ? named[1] : 'stock-os-backup.zip'
          document.body.appendChild(a)
          a.click()
          a.remove()
          URL.revokeObjectURL(url)
          setBackupNote('已导出本地数据压缩包。解压后把里面的文件放进另一台电脑的数据目录，插件就能读取。')
        } catch (err) {
          setError(err.message || String(err))
        } finally {
          setBackupBusy('')
        }
      }

      function pickBackupImport() {
        const input = document.createElement('input')
        input.type = 'file'
        input.accept = '.zip,application/zip'
        input.onchange = async () => {
          const file = input.files && input.files[0]
          if (!file) return
          const ok = window.confirm('导入会追加本机还没有的数据。已有档案会保留本机内容，流水、内部人记录和投资组合只合并尚未出现的条目。继续导入？')
          if (!ok) return
          setBackupBusy('import')
          setBackupNote('')
          setError('')
          try {
            const buf = await file.arrayBuffer()
            const res = await fetch(API + '/api/backup/import', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'content-type': 'application/zip' },
              body: buf,
            })
            const data = await res.json().catch(() => ({}))
            if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status))
            setBackupNote(data.message || '导入完成')
            await refresh()
          } catch (err) {
            setError(err.message || String(err))
          } finally {
            setBackupBusy('')
          }
        }
        input.click()
      }

      return h('div', { style: css.page }, [
        h('header', { key: 'header', style: css.header }, [
          h('div', { key: 'left' }, [
            h('h1', { key: 't', style: css.title }, t('title')),
            h('p', { key: 's', style: css.sub },
              t('subtitle') + (dir ? ' · ' + dir : '')),
          ]),
          h('div', { key: 'right', style: { display: 'flex', gap: 8, alignItems: 'center' } }, [
            selected
              ? h('span', { key: 'cur', style: css.chip('neutral') }, '当前 ' + selected)
              : null,
            h('span', { key: 'stat', style: css.chip('neutral') },
              (rows.length || 0) + ' 档案 · ' + (stats.holding || 0) + ' 持仓'),
            h('button', {
              key: 'export',
              type: 'button',
              style: css.btn,
              disabled: Boolean(backupBusy),
              onClick: exportBackup,
              title: '把本机全部账本数据导出为 zip',
            }, backupBusy === 'export' ? '导出中…' : '导出数据'),
            h('button', {
              key: 'import',
              type: 'button',
              style: css.btn,
              disabled: Boolean(backupBusy),
              onClick: pickBackupImport,
              title: '导入 zip，并追加到本机数据目录',
            }, backupBusy === 'import' ? '导入中…' : '导入数据'),
            h('button', {
              key: 'refresh',
              type: 'button',
              style: css.btn,
              onClick: refresh,
            }, t('refresh')),
          ]),
        ]),
        backupNote ? h('div', { key: 'backup', style: { ...css.muted, margin: '0 0 8px' } }, backupNote) : null,
        h('div', { key: 'tabs', style: css.tabs }, [
          ['dossiers', t('tabDossiers')],
          ['portfolio', t('tabPortfolio')],
          ['ttm', t('tabTtm')],
          ['meetings', t('tabMeetings')],
          ['macro', t('tabMacro')],
          ['playbooks', t('tabPlaybooks')],
          ['prompts', t('tabPrompts')],
          ['journal', t('tabJournal')],
          ['notes', t('tabNotes')],
          ['lifetime', t('tabLifetime')],
        ].map(([id, label]) => h('button', {
          key: id,
          type: 'button',
          style: css.tab(tab === id),
          onClick: () => setTab(id),
        }, label))),
        h('div', {
          key: 'body',
          style: (tab === 'notes' || tab === 'macro' || tab === 'lifetime')
            ? { ...css.body, padding: '0 0 0', overflow: 'hidden', display: 'flex', flexDirection: 'column' }
            : css.body,
        }, [
          error ? h('div', {
            key: 'err',
            style: { ...css.card, ...css.danger, marginBottom: 12 },
          }, error) : null,
          tab === 'dossiers' ? h('div', { key: 'd', style: css.grid }, [
            h('div', { key: 'left' }, [
              h(DossierList, {
                key: 'list',
                rows,
                selected,
                onSelect: setSelected,
                onDelete: removeDossier,
                filter,
                onFilter: setFilter,
              }),
              h('div', { key: 'init', style: { ...css.card, marginTop: 8 } }, [
                h('button', {
                  key: 'toggle',
                  type: 'button',
                  style: {
                    ...css.btnGhost,
                    width: '100%',
                    textAlign: 'left',
                    padding: '4px 0',
                    fontSize: 13,
                    fontWeight: 600,
                    color: 'var(--dsw-alias-label-primary)',
                  },
                  onClick: () => setResearchOpen(!researchOpen),
                }, (researchOpen ? '▾ ' : '▸ ') + t('newDossier')),
                researchOpen
                  ? h(StartResearch, { key: 'form', ctx })
                  : h('div', { key: 'hint', style: { ...css.muted, marginTop: 4 } },
                    '填代码后开新对话，从年报底稿准备开始。'),
              ]),
            ]),
            h('div', { key: 'right' }, h(DetailPanel, {
              symbol: selected,
              onContinue: continueInChat,
              onOpenPlaybook: openPlaybook,
              onOpenPrompts: () => setTab('prompts'),
            })),
          ]) : null,
          tab === 'portfolio' ? h(PortfolioView, { key: 'pf', ctx }) : null,
          tab === 'ttm' ? h(TtmValuation, { key: 'ttm', ctx }) : null,
          tab === 'meetings' ? h(MeetingsCalendarView, { key: 'meetings' }) : null,
          tab === 'macro' ? h(MacroView, { key: 'macro' }) : null,
          tab === 'playbooks' ? h(PlaybooksView, {
            key: 'pb-' + playbookStage,
            initialStage: playbookStage,
          }) : null,
          tab === 'prompts' ? h(PromptsView, {
            key: 'pr',
            symbol: selected,
            name: selectedRow && selectedRow.name,
            qty: selectedRow && selectedRow.qty,
            avgCost: selectedRow && selectedRow.avgCost,
            onGoWorkspace: () => setTab('dossiers'),
          }) : null,
          tab === 'journal' ? h(JournalView, {
            key: 'j',
            focusSymbol: selected || '',
          }) : null,
          tab === 'notes' ? h(NotesView, { key: 'notes' }) : null,
          tab === 'lifetime' ? h(LifeTimeView, { key: 'lifetime' }) : null,
        ]),
      ])
    }

    function PromptsView({ symbol, name, qty, avgCost, onGoWorkspace }) {
      const [stages, setStages] = useState([])
      const [hint, setHint] = useState('')
      const [error, setError] = useState('')
      const [copied, setCopied] = useState('')

      useEffect(() => {
        api('/api/prompts')
          .then((d) => {
            setStages(d.stages || [])
            setHint(d.hint || '')
          })
          .catch((err) => setError(err.message || String(err)))
      }, [])

      function filled(text) {
        return fillPromptTemplate(text, { symbol, name, qty, avgCost })
      }

      function copy(id, text) {
        try {
          if (navigator.clipboard) {
            navigator.clipboard.writeText(filled(text))
            setCopied(id)
            setTimeout(() => setCopied(''), 1500)
          }
        } catch {
          // ignore
        }
      }

      if (error) return h('div', { style: { ...css.card, ...css.danger } }, error)

      return h('div', null, [
        h('div', { key: 'intro', style: { ...css.card, marginBottom: 12 } }, [
          h('div', {
            key: 'top',
            style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6 },
          }, [
            h('div', { key: 't', style: { fontSize: 14, fontWeight: 650 } }, '每个阶段怎么往下走'),
            symbol
              ? h('span', { key: 'sym', style: css.chip('good') }, '已填入 ' + symbol)
              : h('button', {
                key: 'pick',
                type: 'button',
                style: css.btn,
                onClick: () => onGoWorkspace && onGoWorkspace(),
              }, '去工作台选档案'),
          ]),
          h('div', { key: 'd', style: { ...css.muted, lineHeight: 1.6 } },
            symbol
              ? ('复制时会自动把 {{symbol}} 换成 ' + symbol + '。')
              : ('尚未选中档案，复制仍带占位符。' + (hint ? ' ' + hint : ''))),
          h('div', { key: 'n', style: { ...css.muted, marginTop: 6 } },
            '规则：年报底稿（stock_filings）与 stock_data check 通过前不写 verdict；没有宪法不建仓；先 stock_next 再动手。'),
        ]),
        stages.map((s) => h('section', { key: s.stage, style: { ...css.card, marginBottom: 10 } }, [
          h('div', {
            key: 'h',
            style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, marginBottom: 4 },
          }, [
            h('div', { key: 'l', style: { fontSize: 13, fontWeight: 600 } }, s.label),
            h('div', { key: 'w', style: css.muted }, s.when),
          ]),
          ...(s.prompts || []).map((p, i) => h('div', {
            key: 'p' + i,
            style: { borderTop: '0.5px solid var(--dsw-alias-border-l1)', padding: '10px 0' },
          }, [
            h('div', {
              key: 'pt',
              style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 4 },
            }, [
              h('span', { key: 'x', style: { fontSize: 13, fontWeight: 600 } }, p.title),
              h('button', {
                key: 'c',
                type: 'button',
                style: { ...css.btn, padding: '2px 9px', fontSize: 11 },
                onClick: () => copy(s.stage + i, p.text),
              }, copied === s.stage + i ? '已复制' : '复制'),
            ]),
            h('div', {
              key: 'tx',
              style: { fontSize: 13, lineHeight: 1.65, whiteSpace: 'pre-wrap' },
            }, filled(p.text)),
          ])),
        ])),
      ])
    }

    function NotesView() {
      return h('div', {
        style: {
          flex: 1,
          minHeight: 0,
          height: '100%',
          overflow: 'hidden',
          background: 'var(--dsw-alias-bg-base)',
        },
      }, h('iframe', {
        title: '财报分析笔记',
        src: NOTES_URL,
        style: {
          width: '100%',
          height: '100%',
          border: 0,
          display: 'block',
          background: 'transparent',
        },
      }))
    }

    function MacroView() {
      return h('div', {
        style: {
          flex: 1,
          minHeight: 0,
          height: '100%',
          overflow: 'hidden',
          background: 'var(--dsw-alias-bg-base)',
        },
      }, h('iframe', {
        title: '宏观预测与美联储利率',
        src: MACRO_URL,
        style: {
          width: '100%',
          height: '100%',
          border: 0,
          display: 'block',
          background: 'transparent',
        },
      }))
    }

    function LifeTimeView() {
      return h('div', {
        style: {
          flex: 1,
          minHeight: 0,
          height: '100%',
          overflow: 'hidden',
          background: 'var(--dsw-alias-bg-base)',
        },
      }, h('iframe', {
        title: '可支配时间',
        src: LIFE_TIME_URL,
        style: {
          width: '100%',
          height: '100%',
          border: 0,
          display: 'block',
          background: 'transparent',
        },
      }))
    }

    if (typeof window !== 'undefined' && typeof window.__STOCK_OS_TEST__ === 'function') {
      window.__STOCK_OS_TEST__({ LedgerPage, DetailPanel, DossierList, StartResearch, TtmValuation, PromptsView, PortfolioView })
    }

    return {
      inject: ['slots', 'locale'],

      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, {
          zh: {
            panel: '投资账本',
            title: '投资决策账本',
            subtitle: '先看状态，再动手；规则写在交易之前',
            refresh: '刷新',
            tabDossiers: '工作台',
            tabPortfolio: '投资组合',
            tabTtm: 'TTM估值',
            tabMeetings: '政策日历',
            tabMacro: '美元潮汐',
            tabPlaybooks: '手册',
            tabPrompts: '提示词',
            tabJournal: '流水',
            tabNotes: '财报笔记',
            tabLifetime: '可支配时间',
            newDossier: '开始调研',
          },
          en: {
            panel: 'Ledger',
            title: 'Investment decision ledger',
            subtitle: 'Status first; rules before trades',
            refresh: 'Refresh',
            tabDossiers: 'Workspace',
            tabPortfolio: 'Portfolio',
            tabTtm: 'TTM valuation',
            tabMeetings: 'Policy calendar',
            tabMacro: 'Dollar tide',
            tabPlaybooks: 'Playbooks',
            tabPrompts: 'Prompts',
            tabJournal: 'Journal',
            tabNotes: 'Fin. notes',
            tabLifetime: 'Disposable time',
            newDossier: 'Start research',
          },
        }), 'stock-os: dictionaries')

        const t = ctx.locale.bind(NS)

        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register({
            name: 'sidebar.panellist',
            id: PANEL_ID,
            order: 24,
            locale: NS,
            label: () => t('panel'),
          }, LedgerIcon),
        )

        ctx.slots.inject('main', () =>
          ctx.slots.register(
            { name: 'main', key: PANEL_ID, locale: NS },
            () => h(LedgerPage, { ctx }),
          ),
        )
      },
    }
  },
})
