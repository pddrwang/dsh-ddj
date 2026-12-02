/* 由 build.mjs 生成，请编辑 src/ 下的源码 */
window.__ModuleLoader__.load({
  id: '@local/dsh-ddj-workbench',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React
    const MODULES = []

    /**
     * 叮咚鸡研究工作台 —— 共享运行时（源码片段，由 build.mjs 拼进 client.js）。
     * 依赖 factory 作用域里的 React / h / hooks，不要在此文件里 import。
     */

    const BACKEND_HEALTH_EVENT = 'ddj:backend-health'
    const backendHealth = { ok: true, at: 0, error: null }

    function noteBackendHealth(ok, error) {
      backendHealth.ok = !!ok
      backendHealth.at = Date.now()
      backendHealth.error = ok ? null : String((error && (error.message || error)) || 'network error')
      try {
        window.dispatchEvent(new CustomEvent(BACKEND_HEALTH_EVENT, { detail: Object.assign({}, backendHealth) }))
      } catch {
        /* ignore */
      }
    }

    function isRetryableApiError(error) {
      const status = error && error.status
      if (!status) return true
      return status >= 500
    }

    async function ddjApi(path, init) {
      const base = Object.assign({ headers: {} }, init || {})
      base.headers = Object.assign({ accept: 'application/json', 'x-ddj-workbench': '1' }, base.headers)
      const method = String(base.method || 'GET').toUpperCase()
      const hasBody = base.body !== undefined && base.body !== null
      if (hasBody && typeof base.body !== 'string') {
        base.headers['content-type'] = 'application/json'
        base.body = JSON.stringify(base.body)
      }
      const retryable = method === 'GET' || method === 'HEAD'
      const retryLimit = typeof base.retry === 'number' ? base.retry : (retryable ? 3 : 1)
      const attempts = retryable ? Math.max(1, retryLimit) : 1
      delete base.retry
      let lastError = null
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        const options = Object.assign({}, base, { headers: Object.assign({}, base.headers) })
        if (!options.signal && typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
          options.signal = AbortSignal.timeout(typeof base.timeoutMs === 'number' ? base.timeoutMs : 12000)
        }
        try {
          const response = await fetch('/ddj-api' + path, options)
          let data = null
          const text = await response.text()
          try {
            data = text ? JSON.parse(text) : null
          } catch {
            data = { raw: text }
          }
          if (!response.ok) {
            const message = (data && (data.error || data.message || data.detail)) || `HTTP ${response.status}`
            const error = new Error(message)
            error.status = response.status
            error.data = data
            throw error
          }
          noteBackendHealth(true, null)
          return data
        } catch (error) {
          lastError = error
          if (!retryable || !isRetryableApiError(error) || attempt === attempts - 1) break
          await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)))
        }
      }
      noteBackendHealth(false, lastError)
      throw lastError
    }

    function useApi(path, deps) {
      const [state, setState] = useState({ loading: true, data: null, error: null })
      const [tick, setTick] = useState(0)
      useEffect(() => {
        let alive = true
        setState((prev) => ({ loading: true, data: prev.data, error: null }))
        ddjApi(path)
          .then((data) => alive && setState({ loading: false, data, error: null }))
          .catch((error) => alive && setState({ loading: false, data: null, error }))
        return () => {
          alive = false
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [path, tick].concat(deps || []))
      return Object.assign({}, state, { reload: () => setTick((value) => value + 1) })
    }

    function useAction() {
      const [state, setState] = useState({ busy: false, error: null, note: null })
      async function run(operation, successNote) {
        setState({ busy: true, error: null, note: null })
        try {
          const result = await operation()
          setState({ busy: false, error: null, note: successNote || null })
          return result
        } catch (error) {
          setState({ busy: false, error, note: null })
          return undefined
        }
      }
      return Object.assign({}, state, { run, clear: () => setState({ busy: false, error: null, note: null }) })
    }

    function fmtTime(value) {
      if (!value) return ''
      try {
        return new Date(value).toLocaleString('zh-CN', { hour12: false })
      } catch {
        return String(value)
      }
    }

    /**
     * 把 ddjApi 抛出的错误转成给人看的一句话。
     * 后端约定：`message` 是给人看的说明，`error` 是机器码 —— 优先显示 message，
     * 有 message 时把 code 放在括号里备查；两者都没有才退回 Error.message。
     */
    function apiFailureText(error) {
      const data = (error && error.data) || null
      const message = data && typeof data.message === 'string' ? data.message.trim() : ''
      const code = data && typeof data.error === 'string' ? data.error.trim() : ''
      if (message && code) return message + '（' + code + '）'
      if (message) return message
      if (code) return code
      const fallback = String((error && (error.message || error)) || '').trim()
      return fallback || '请求失败'
    }

    /**
     * 规范化的 POST：不抛异常，返回 { ok, data }。
     * 后端有两种失败姿势（HTTP 4xx/5xx，或 200 + {ok:false}），UI 都要能把 `message` 显示出来。
     */
    async function ddjPost(path, body) {
      try {
        const data = await ddjApi(path, { method: 'POST', body: body || {} })
        if (data && data.ok === false) return { ok: false, data: data, error: null }
        return { ok: true, data: data, error: null }
      } catch (error) {
        const data = (error && error.data) || null
        return { ok: false, data: data || { error: '', message: apiFailureText(error) }, error: error || null }
      }
    }

    /** 统一取失败文案：data 里已有 message 时优先用它，否则退回 error。 */
    function failureTextFrom(result) {
      if (!result) return '请求失败'
      return apiFailureText({ data: result.data || {}, message: (result.error && result.error.message) || '' })
    }

    function short(text, length) {
      const value = String(text === undefined || text === null ? '' : text)
      const limit = length || 120
      return value.length > limit ? value.slice(0, limit) + '…' : value
    }

    const CARD_ICON_RULES = [
      ['偏好设置', '⚙️'], ['设置', '⚙️'],
      ['绑定工作区', '🗂️'], ['工作区', '🗂️'],
      ['后端', '🩺'], ['健康', '💚'], ['自检', '🧪'], ['备份', '💾'],
      ['API', '🔑'], ['凭据', '🔑'], ['密钥', '🔑'],
      ['知识库', '🌐'], ['文献', '🔎'], ['摘要', '📌'],
      ['技能', '🧩'], ['扩展工具', '🧩'], ['工具', '🧩'], ['连接器', '🔌'],
      ['审计', '🛡️'], ['手稿', '📝'], ['作者', '👥'],
      ['结论', '🎯'], ['问题', '💡'], ['管线', '🛤️'], ['计划', '🗓️'],
      ['图', '🎨'], ['移动', '📱'], ['项目', '📁'], ['运行', '▶️'],
    ]

    function cardIcon(title) {
      const text = String(title || '')
      const hit = CARD_ICON_RULES.find(([keyword]) => text.includes(keyword))
      return hit ? hit[1] : '▸'
    }

    function Card({ title, subtitle, actions, children, wide, tone, defaultCollapsed }) {
      const style = wide ? { gridColumn: '1 / -1' } : undefined
      const [collapsed, setCollapsed] = useState(defaultCollapsed === true)
      const collapsible = !!title
      return h(
        'section',
        {
          className: 'ddj-card' + (tone ? ' ddj-card-' + tone : ''),
          style,
          'data-collapsed': String(collapsible && collapsed),
        },
        title || actions
          ? h(
              'header',
              { className: 'ddj-card-head' },
              h(
                'div',
                { className: 'ddj-card-title' },
                title ? h('span', { className: 'ddj-card-hicon', 'aria-hidden': 'true' }, cardIcon(title)) : null,
                h(
                  'div',
                  { className: 'ddj-card-title-copy' },
                  title ? h('h3', null, title) : null,
                  subtitle ? h('p', { className: 'ddj-muted' }, subtitle) : null,
                ),
              ),
              h(
                'div',
                { className: 'ddj-card-actions' },
                actions || null,
                collapsible
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'ddj-card-toggle',
                        'aria-expanded': String(!collapsed),
                        title: collapsed ? '展开' : '收起',
                        onClick: () => setCollapsed((value) => !value),
                      },
                      collapsed ? '展开 ▾' : '收起 ▴',
                    )
                  : null,
              ),
            )
          : null,
        collapsible && collapsed ? null : h('div', { className: 'ddj-card-body' }, children),
      )
    }

    function Btn({ children, onClick, disabled, variant, title, type }) {
      return h(
        'button',
        {
          type: type || 'button',
          className: 'ddj-btn' + (variant ? ' ddj-btn-' + variant : ''),
          onClick,
          disabled,
          title,
        },
        children,
      )
    }

    function Chip({ children, tone }) {
      return h('span', { className: 'ddj-chip' + (tone ? ' ddj-chip-' + tone : '') }, children)
    }

    function Field({ label, hint, children }) {
      return h('label', { className: 'ddj-field' }, h('span', null, label), children, hint ? h('small', { className: 'ddj-muted' }, hint) : null)
    }

    function Input(props) {
      return h('input', Object.assign({ className: 'ddj-input' }, props))
    }

    function Textarea(props) {
      return h('textarea', Object.assign({ className: 'ddj-input ddj-textarea' }, props))
    }

    function Select({ options, ...props }) {
      return h(
        'select',
        Object.assign({ className: 'ddj-input' }, props),
        (options || []).map((option) =>
          typeof option === 'string'
            ? h('option', { key: option, value: option }, option)
            : h('option', { key: option.value, value: option.value }, option.label),
        ),
      )
    }

    function Note({ children, tone }) {
      return h('p', { className: 'ddj-note' + (tone ? ' ddj-note-' + tone : '') }, children)
    }

    function Empty({ children }) {
      return h('div', { className: 'ddj-empty' }, children || '暂无数据')
    }

    function Spinner() {
      return h('div', { className: 'ddj-loading' }, '加载中…')
    }

    function ErrorBox({ error, onRetry }) {
      if (!error) return null
      return h(
        'div',
        { className: 'ddj-error' },
        h('strong', null, '请求失败'),
        h('pre', null, String(error.message || error)),
        onRetry ? h(Btn, { onClick: onRetry, variant: 'ghost' }, '重试') : null,
      )
    }

    function Table({ columns, rows, empty }) {
      if (!rows || !rows.length) return h(Empty, null, empty)
      return h(
        'div',
        { className: 'ddj-table-wrap' },
        h(
          'table',
          { className: 'ddj-table' },
          h('thead', null, h('tr', null, columns.map((column) => h('th', { key: column.key }, column.title)))),
          h(
            'tbody',
            null,
            rows.map((row, index) =>
              h('tr', { key: row.id || index }, columns.map((column) => h('td', { key: column.key }, column.render ? column.render(row) : row[column.key]))),
            ),
          ),
        ),
      )
    }

    function KV({ items }) {
      return h(
        'dl',
        { className: 'ddj-kv' },
        items.map((item) =>
          h(React.Fragment, { key: item.label }, h('dt', null, item.label), h('dd', null, item.value)),
        ),
      )
    }

    function Status({ tone, children }) {
      return h('span', { className: 'ddj-status ddj-status-' + (tone || 'idle') }, children)
    }

    const theStyles = `
      .ddj-root { height: 100%; overflow: auto; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-size: 13px; }
      .ddj-shell { max-width: 1120px; margin: 0 auto; padding: 26px 32px 56px; }
      .ddj-head { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; }
      .ddj-title { font-size: 22px; font-weight: 650; letter-spacing: .01em; }
      .ddj-sub { color: var(--dsw-alias-label-secondary); }
      .ddj-tabs { display: flex; gap: 4px; flex-wrap: wrap; margin: 16px 0 22px; padding-bottom: 10px; border-bottom: 1px solid var(--dsw-alias-border-l1); }
      .ddj-tab { padding: 6px 12px; border-radius: 8px; border: 1px solid transparent; background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer; font: inherit; }
      .ddj-tab[data-active="true"] { background: var(--dsw-alias-bg-layer-2); border-color: var(--dsw-alias-border-l1); color: var(--dsw-alias-label-primary); }
      .ddj-workbench { display: grid; grid-template-columns: 232px minmax(0, 1fr); min-height: 100%; background: var(--dsw-alias-bg-base); }
      .ddj-workbench[data-collapsed="true"] { grid-template-columns: 64px minmax(0, 1fr); }
      .ddj-rail { position: sticky; top: 0; z-index: 5; display: flex; height: 100vh; min-height: 520px; flex-direction: column; gap: 14px; overflow: hidden auto; padding: 14px 10px 12px; border-right: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); }
      .ddj-brand { display: flex; min-width: 0; align-items: center; gap: 10px; padding: 8px; border: 0; border-radius: 10px; background: transparent; color: var(--dsw-alias-label-primary); text-align: left; cursor: pointer; font: inherit; }
      .ddj-brand:hover { background: var(--dsw-alias-bg-layer-2); }
      .ddj-brand-mark { display: grid; width: 34px; height: 34px; flex: 0 0 34px; place-items: center; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-brand-primary); }
      .ddj-brand-copy { min-width: 0; }
      .ddj-brand-copy b { display: block; font-size: 14px; font-weight: 700; letter-spacing: .02em; }
      .ddj-brand-copy small { display: block; margin-top: 2px; overflow: hidden; color: var(--dsw-alias-label-secondary); font-size: 10px; white-space: nowrap; text-overflow: ellipsis; }
      .ddj-rail-rule { height: 1px; margin: 0 7px; background: var(--dsw-alias-border-l1); }
      .ddj-nav { display: flex; min-height: 0; flex: 1; flex-direction: column; gap: 15px; overflow: hidden auto; padding: 1px 0 8px; }
      .ddj-nav-group { display: flex; flex-direction: column; gap: 3px; }
      .ddj-nav-label { padding: 0 9px 4px; color: var(--dsw-alias-label-secondary); font-size: 9px; font-weight: 650; letter-spacing: .1em; text-transform: uppercase; }
      .ddj-nav-btn { position: relative; display: flex; min-height: 34px; align-items: center; gap: 9px; padding: 6px 9px; border: 1px solid transparent; border-radius: 8px; background: transparent; color: var(--dsw-alias-label-secondary); text-align: left; cursor: pointer; font: inherit; }
      .ddj-nav-btn:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
      .ddj-nav-btn[data-active="true"] { border-color: var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
      .ddj-nav-btn[data-active="true"]::before { position: absolute; top: 8px; bottom: 8px; left: -1px; width: 2px; border-radius: 2px; background: var(--dsw-alias-brand-primary); content: ''; }
      .ddj-nav-icon { display: grid; width: 19px; flex: 0 0 19px; place-items: center; font-size: 15px; }
      .ddj-nav-copy { min-width: 0; }
      .ddj-nav-copy b { display: block; font-size: 12px; font-weight: 550; }
      .ddj-nav-copy small { display: block; margin-top: 1px; overflow: hidden; color: var(--dsw-alias-label-secondary); font-size: 9px; white-space: nowrap; text-overflow: ellipsis; }
      .ddj-rail-footer { display: flex; flex-direction: column; gap: 4px; padding-top: 8px; border-top: 1px solid var(--dsw-alias-border-l1); }
      .ddj-workbench[data-collapsed="true"] .ddj-brand-copy,
      .ddj-workbench[data-collapsed="true"] .ddj-nav-label,
      .ddj-workbench[data-collapsed="true"] .ddj-nav-copy,
      .ddj-workbench[data-collapsed="true"] .ddj-rail-footer .ddj-nav-copy { display: none; }
      .ddj-workbench[data-collapsed="true"] .ddj-brand,
      .ddj-workbench[data-collapsed="true"] .ddj-nav-btn { justify-content: center; padding-inline: 6px; }
      .ddj-workbench[data-collapsed="true"] .ddj-nav { gap: 7px; }
      .ddj-workbench[data-collapsed="true"] .ddj-nav-group + .ddj-nav-group { padding-top: 7px; border-top: 1px solid var(--dsw-alias-border-l1); }
      .ddj-workspace { min-width: 0; }
      .ddj-workspace-bar { position: sticky; top: 0; z-index: 4; display: flex; min-height: 62px; align-items: center; justify-content: space-between; gap: 16px; padding: 10px 28px; border-bottom: 1px solid var(--dsw-alias-border-l1); background: color-mix(in srgb, var(--dsw-alias-bg-base) 94%, transparent); backdrop-filter: blur(12px); }
      .ddj-workspace-identity { display: flex; min-width: 0; align-items: center; gap: 10px; }
      .ddj-workspace-dot { width: 8px; height: 8px; flex: 0 0 8px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 50%; background: var(--dsw-alias-label-tertiary); }
      .ddj-workspace-dot[data-online="true"] { border-color: var(--dsw-alias-state-success-primary); background: var(--dsw-alias-state-success-primary); }
      .ddj-workspace-copy { min-width: 0; }
      .ddj-workspace-name { overflow: hidden; color: var(--dsw-alias-label-primary); font-size: 12px; font-weight: 650; white-space: nowrap; text-overflow: ellipsis; }
      .ddj-workspace-meta { margin-top: 2px; overflow: hidden; color: var(--dsw-alias-label-secondary); font-size: 10px; white-space: nowrap; text-overflow: ellipsis; }
      .ddj-workspace-actions { display: flex; flex: 0 0 auto; align-items: center; gap: 6px; }
      .ddj-workspace-time { color: var(--dsw-alias-label-secondary); font-size: 10px; white-space: nowrap; }
      .ddj-module-body { min-width: 0; padding: 22px 28px 48px; }
      .ddj-module-body > div { max-width: 1180px; margin: 0 auto; }
      @media (max-width: 820px) {
        .ddj-workbench { grid-template-columns: 64px minmax(0, 1fr); }
        .ddj-brand-copy, .ddj-nav-label, .ddj-nav-copy, .ddj-rail-footer .ddj-nav-copy { display: none; }
        .ddj-brand, .ddj-nav-btn { justify-content: center; padding-inline: 6px; }
        .ddj-workspace-bar { padding-inline: 16px; }
        .ddj-workspace-time { display: none; }
        .ddj-module-body { padding: 16px 16px 40px; }
      }
      .ddj-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 16px; }
      .ddj-card { box-sizing: border-box; display: flex; flex-direction: column; background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; padding: 16px 18px; transition: border-color .16s ease, box-shadow .16s ease, transform .16s ease; }
      .ddj-card:hover { border-color: var(--dsw-alias-border-l2); box-shadow: 0 8px 22px rgba(0, 0, 0, .12); transform: translateY(-1px); }
      .ddj-card[data-collapsed="true"] { padding-bottom: 14px; }
      .ddj-card-toggle { flex: none; padding: 1px 8px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l1); background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 10px; cursor: pointer; transition: border-color .15s ease, color .15s ease; }
      .ddj-card-toggle:hover { border-color: var(--dsw-alias-border-l2); color: var(--dsw-alias-label-primary); }
      .ddj-card-body { animation: ddj-fade-in .16s ease-out; }
      .ddj-card-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 10px; }
      .ddj-card-title { display: flex; align-items: center; gap: 7px; min-width: 0; }
      .ddj-card-title-copy { min-width: 0; }
      .ddj-card-hicon { display: grid; place-items: center; width: 22px; height: 22px; flex: none; border: 1px solid var(--dsw-alias-border-l1); border-radius: 7px; background: var(--dsw-alias-bg-layer-2); font-size: 12px; line-height: 1; }
      .ddj-card-head h3 { margin: 0; font-size: 14px; font-weight: 600; }
      .ddj-card-head p { margin: 4px 0 0; font-size: 12px; }
      .ddj-card-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
      .ddj-muted { color: var(--dsw-alias-label-secondary); }
      .ddj-big { font-size: 26px; font-weight: 650; }
      .ddj-btn { font: inherit; padding: 6px 12px; border-radius: 8px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); cursor: pointer; }
      .ddj-btn:hover:not(:disabled) { border-color: var(--dsw-alias-border-l2); }
      .ddj-btn:disabled { opacity: .5; cursor: not-allowed; }
      /* 注意：暗色主题下 brand-primary 是近白色（bluish-50），不能作为带白字的填充色。
         主按钮统一使用 label-primary 填充 + bg-base 文字，两种主题都保证对比度。 */
      .ddj-btn-primary { background: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-label-primary); color: var(--dsw-alias-bg-base); font-weight: 600; }
      .ddj-btn-primary:hover:not(:disabled) { filter: brightness(1.06); border-color: var(--dsw-alias-label-primary); }
      .ddj-btn-primary:active:not(:disabled) { filter: brightness(0.94); }
      .ddj-btn-primary:disabled { opacity: 0.45; }
      .ddj-btn-ghost { background: transparent; }
      .ddj-chip { font-size: 12px; padding: 3px 9px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l1); color: var(--dsw-alias-label-secondary); }
      .ddj-chip-warn { color: var(--dsw-alias-state-warn-primary); }
      .ddj-chip-ok { color: var(--dsw-alias-state-success-primary); }
      .ddj-field { display: flex; flex-direction: column; gap: 5px; margin: 8px 0; font-size: 12px; }
      .ddj-input { font: inherit; padding: 6px 9px; border-radius: 8px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); }
      .ddj-textarea { min-height: 84px; resize: vertical; }
      .ddj-note { margin: 10px 0 0; font-size: 12px; color: var(--dsw-alias-label-secondary); }
      .ddj-note-warn { color: var(--dsw-alias-state-warn-primary); }
      .ddj-note-error { color: var(--dsw-alias-state-error-primary); }
      .ddj-empty { padding: 26px 0; text-align: center; color: var(--dsw-alias-label-secondary); }
      .ddj-loading { padding: 30px 0; text-align: center; color: var(--dsw-alias-label-secondary); }
      .ddj-error { border: 1px solid var(--dsw-alias-state-error-primary); border-radius: 10px; padding: 12px 14px; margin: 10px 0; }
      .ddj-error pre { margin: 8px 0; white-space: pre-wrap; word-break: break-word; font-size: 12px; color: var(--dsw-alias-state-error-primary); }
      .ddj-table-wrap { overflow-x: auto; }
      .ddj-table { width: 100%; border-collapse: collapse; font-size: 12px; }
      .ddj-table th { text-align: left; font-weight: 600; color: var(--dsw-alias-label-secondary); padding: 8px 10px; border-bottom: 1px solid var(--dsw-alias-border-l1); }
      .ddj-table td { padding: 8px 10px; border-bottom: 1px solid var(--dsw-alias-border-l1); vertical-align: top; }
      .ddj-kv { display: grid; grid-template-columns: auto 1fr; gap: 6px 14px; margin: 0; font-size: 12px; }
      .ddj-kv dt { color: var(--dsw-alias-label-secondary); }
      .ddj-kv dd { margin: 0; }
      .ddj-status { font-size: 12px; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l1); }
      .ddj-status-ok { color: var(--dsw-alias-state-success-primary); }
      .ddj-status-warn { color: var(--dsw-alias-state-warn-primary); }
      .ddj-status-error { color: var(--dsw-alias-state-error-primary); }
      .ddj-status-idle { color: var(--dsw-alias-label-secondary); }
      .ddj-steps { display: flex; flex-direction: column; gap: 8px; }
      .ddj-step { display: flex; gap: 10px; align-items: flex-start; padding: 8px 10px; border-radius: 9px; border: 1px solid transparent; }
      .ddj-step[data-status="current"] { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-bg-layer-2); }
      .ddj-step-mark { width: 18px; text-align: center; color: var(--dsw-alias-label-secondary); }
      .ddj-step[data-status="done"] .ddj-step-mark { color: var(--dsw-alias-state-success-primary); }
      .ddj-step[data-status="current"] .ddj-step-mark { color: var(--dsw-alias-brand-primary); }
      .ddj-row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
      .ddj-list { display: flex; flex-direction: column; gap: 10px; }
      .ddj-item { padding: 10px 12px; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2); }
      .ddj-split { display: grid; grid-template-columns: minmax(0, 1fr) minmax(280px, 360px); gap: 16px; align-items: start; }
      @media (max-width: 900px) { .ddj-split { grid-template-columns: 1fr; } }
      @keyframes ddj-fade-in { from { opacity: 0; } to { opacity: 1; } }
      @keyframes ddj-rise { from { opacity: 0; transform: translateY(5px); } to { opacity: 1; transform: none; } }
      .ddj-grid > * { animation: ddj-rise .2s ease-out both; }
      .ddj-grid > *:nth-child(2) { animation-delay: .03s; }
      .ddj-grid > *:nth-child(3) { animation-delay: .06s; }
      .ddj-grid > *:nth-child(4) { animation-delay: .09s; }
      .ddj-grid > *:nth-child(5) { animation-delay: .12s; }
      .ddj-grid > *:nth-child(6) { animation-delay: .15s; }
      @media (prefers-reduced-motion: reduce) {
        .ddj-grid > *, .ddj-card-body { animation: none !important; }
        .ddj-card:hover { transform: none; }
      }
    `


    /**
     * 全局 · 技能与 MCP 管理（左侧栏全局控制）。
     * 技能：~/ddj/skills 目录（Host /ddj-host/global/skills 只读列表）。
     * MCP/扩展工具：/api/ext-tools（注册/移除）、/api/mcp/check（体检）。
     */
    function globalHostApi(path, init) {
      const options = Object.assign({ headers: { accept: 'application/json' } }, init || {})
      if (options.body && typeof options.body !== 'string') {
        options.headers['content-type'] = 'application/json'
        options.body = JSON.stringify(options.body)
      }
      options.headers = Object.assign({ 'x-ddj-workbench': '1' }, options.headers || {})
      return fetch('/ddj-host' + path, options).then(async (response) => {
        const text = await response.text()
        let data = null
        try {
          data = text ? JSON.parse(text) : null
        } catch {
          data = { raw: text }
        }
        if (!response.ok) {
          const error = new Error((data && (data.error || data.message)) || `HTTP ${response.status}`)
          error.status = response.status
          throw error
        }
        return data
      })
    }

    MODULES.push({
      id: 'skills',
      label: '技能 / MCP',
      order: 5,
      View: function SkillsView() {
        const [skills, setSkills] = useState({ loading: true, error: null, data: null })
        const extTools = useApi('/api/ext-tools')
        const action = useAction()
        const [check, setCheck] = useState(null)
        const [form, setForm] = useState({ name: '', kind: 'mcp', desc: '', url: '' })

        const loadSkills = () => {
          setSkills((prev) => Object.assign({}, prev, { loading: true, error: null }))
          globalHostApi('/global/skills')
            .then((data) => setSkills({ loading: false, error: null, data }))
            .catch((error) => setSkills({ loading: false, error, data: null }))
        }
        useEffect(() => {
          loadSkills()
        }, [])

        const runCheck = () =>
          void action.run(async () => {
            const result = await ddjApi('/api/mcp/check', { method: 'POST', body: { fast: true } })
            setCheck(result)
            return result
          }, 'MCP 体检完成')

        const addTool = () =>
          void action.run(async () => {
            if (!form.name.trim()) throw new Error('工具名称必填')
            const result = await ddjApi('/api/ext-tools/register', {
              method: 'POST',
              body: { name: form.name.trim(), kind: form.kind, desc: form.desc.trim(), url: form.url.trim() || undefined },
            })
            if (result && result.ok === false) throw new Error(result.message || result.error || '注册失败')
            setForm({ name: '', kind: 'mcp', desc: '', url: '' })
            extTools.reload()
            return result
          }, '扩展工具已注册')

        const removeTool = (name) => {
          if (!window.confirm(`移除扩展工具「${name}」？这只影响本机注册表，不会卸载外部程序。`)) return
          void action.run(async () => {
            const result = await ddjApi('/api/ext-tools/remove', { method: 'POST', body: { name } })
            if (result && result.ok === false) throw new Error(result.message || result.error || '移除失败')
            extTools.reload()
            return result
          }, '已移除')
        }

        // 后端形状固定：/api/ext-tools → { ok, tools[] }
        const tools = (extTools.data && extTools.data.tools) || []
        const skillList = (skills.data && skills.data.skills) || []
        const withSkill = skillList.filter((item) => item.hasSkillMd).length
        return h(
          'div',
          { className: 'ddj-grid' },
          h(
            Card,
            { title: '技能库', subtitle: `~/ddj/skills · ${skillList.length} 个条目（${withSkill} 个含 SKILL.md）`, wide: true, actions: h(Btn, { variant: 'ghost', onClick: loadSkills, disabled: skills.loading }, '重新扫描') },
            skills.loading ? h(Spinner) : skills.error ? h(Note, { tone: 'warn' }, '技能目录读取失败：' + String(skills.error.message || skills.error) + '（/ddj-host 需要 Host 插件已加载并重启过应用）') : skillList.length
              ? h(
                  'div',
                  { className: 'ddj-list' },
                  skillList.slice(0, 200).map((item) =>
                    h(
                      'div',
                      { key: item.name, className: 'ddj-item' },
                      h('div', { className: 'ddj-row', style: { justifyContent: 'space-between' } }, h('b', null, item.name), item.hasSkillMd ? h(Chip, { tone: 'ok' }, 'SKILL.md') : h(Chip, { tone: 'warn' }, '缺少 SKILL.md')),
                      item.description ? h('p', { className: 'ddj-muted', style: { margin: '4px 0 0' } }, item.description) : null,
                    ),
                  ),
                  skillList.length > 200 ? h('p', { className: 'ddj-muted' }, '仅展示前 200 项。') : null,
                )
              : h(Empty, null, '技能目录为空'),
            h(Note, null, '技能目录只读展示；增删技能请直接维护 ~/ddj/skills（宿主路由不提供写入）。'),
          ),
          h(
            Card,
            { title: 'MCP 与扩展工具', subtitle: '动态注册表与体检；外部连接器由本机自行维护', wide: true, actions: h(Btn, { variant: 'primary', onClick: runCheck, disabled: action.busy }, action.busy ? '体检中…' : 'MCP 体检') },
            extTools.loading ? h(Spinner) : extTools.error ? h(ErrorBox, { error: extTools.error, onRetry: extTools.reload }) : tools.length
              ? h(
                  'div',
                  { className: 'ddj-list' },
                  tools.map((tool) =>
                    h(
                      'div',
                      { key: tool.name, className: 'ddj-item' },
                      h('div', { className: 'ddj-row', style: { justifyContent: 'space-between' } }, h('b', null, tool.name), h(Chip, null, String(tool.kind || 'tool'))),
                      h('p', { className: 'ddj-muted', style: { margin: '4px 0' } }, String(tool.desc || tool.description || '') || '（无说明）'),
                      tool.url ? h('p', { className: 'ddj-muted', style: { margin: '0 0 6px', wordBreak: 'break-all' } }, tool.url) : null,
                      h(Btn, { variant: 'ghost', onClick: () => removeTool(tool.name) }, '移除'),
                    ),
                  ),
                )
              : h(Empty, null, '还没有动态注册的扩展工具。'),
            h(
              'div',
              { style: { marginTop: 12, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0 12px' } },
              h(Field, { label: '名称' }, h(Input, { value: form.name, placeholder: '例如 my-mcp', onChange: (event) => setForm({ ...form, name: event.target.value }) })),
              h(Field, { label: '类型' }, h(Select, { value: form.kind, options: ['mcp', 'skill', 'cli'].map((value) => ({ value, label: value })), onChange: (event) => setForm({ ...form, kind: event.target.value }) })),
              h(Field, { label: '说明' }, h(Input, { value: form.desc, onChange: (event) => setForm({ ...form, desc: event.target.value }) })),
              h(Field, { label: '地址（可选）' }, h(Input, { value: form.url, onChange: (event) => setForm({ ...form, url: event.target.value }) })),
            ),
            h('div', { className: 'ddj-row' }, h(Btn, { variant: 'primary', onClick: addTool, disabled: action.busy || !form.name.trim() }, '注册工具')),
            check ? h('pre', { style: { marginTop: 10, maxHeight: '40vh', overflow: 'auto', whiteSpace: 'pre-wrap', fontSize: 12, border: '1px solid var(--dsw-alias-border-l1)', borderRadius: 8, padding: 10 } }, String(check.text || check.code || JSON.stringify(check, null, 2))) : null,
            action.error ? h(ErrorBox, { error: action.error }) : null,
            action.note ? h(Note, { tone: 'ok' }, action.note) : null,
          ),
        )
      },
    })


    /**
     * 全局 · 运行环境（左侧栏）：控制面健康、凭据状态（脱敏）、能力清单、
     * 运行操作（备份 / 自检 / 审计链）、活动日志、打开项目文件夹。
     *
     * 2026-11-25 去冗余：原「后端管理」+ 原「API 库」（06-api.js 已删除）合并到本模块；
     * 设置里不再重复提供 备份/自检/API 状态/扩展工具，会话检查（语义已过期）彻底移除。
     *
     * 后端契约：
     *   GET  /api/status            -> 控制面快照
     *   GET  /api/pipeline/status   -> { ok, workspace, pipeline }
     *   GET  /api/state?slim=1      -> { chain: { chainOk, message, ... }, projectName, ... }（瘦身，~37KB）
     *   GET  /api/activity-log      -> { activities[] }
     *   GET  /api/inventory         -> { capabilities[], keys{keys_list,keys_loaded,db_pending}, apis{keys[],backend_ts,registration_guide}, mcp{} }
     *   GET  /ddj-host/health       -> Host 桥能力
     *   POST /api/rerun-check       -> 自检
     *   POST /api/backup/all        -> 备份（项目 + 知识库）
     *   POST /api/open-finder       -> 打开项目文件夹
     *   GET  /api/sponsor           -> { ok, enabled, title, note, links[{label,url}], qr[{label,file,url}] }
     *                                  （「支持叮咚鸡」打赏卡片：只在挂载时取一次，不参与任何轮询；失败静默）
     */
    MODULES.push({
      id: 'backend',
      label: '运行环境',
      order: 7,
      View: function RuntimeView() {
        const status = useApi('/api/status')
        const pipeline = useApi('/api/pipeline/status')
        const state = useApi('/api/state?slim=1')
        const inventory = useApi('/api/inventory')
        const activity = useApi('/api/activity-log?limit=30')
        const action = useAction()
        const [host, setHost] = useState({ loading: true, data: null, error: null })
        // 「支持叮咚鸡」：挂载时取一次（点「刷新」会重新取）；故意不放进任何 setInterval。
        const [sponsor, setSponsor] = useState(null)
        const [sponsorTick, setSponsorTick] = useState(0)
        const [selfCheck, setSelfCheck] = useState(null)
        const [backup, setBackup] = useState(null)

        const loadHost = () => {
          fetch('/ddj-host/health')
            .then((response) => response.json())
            .then((data) => setHost({ loading: false, data, error: null }))
            .catch((error) => setHost({ loading: false, data: null, error }))
        }
        useEffect(() => {
          loadHost()
        }, [])

        useEffect(() => {
          let alive = true
          // 打赏信息取不到不影响主界面：静默失败（不 console、不占位、不弹错）
          ddjApi('/api/sponsor', { timeoutMs: 8000, retry: 0 })
            .then((data) => {
              if (alive) setSponsor(data || null)
            })
            .catch(() => {})
          return () => {
            alive = false
          }
        }, [sponsorTick])

        const runSelfCheck = () =>
          void action.run(async () => {
            const result = await ddjApi('/api/rerun-check', { method: 'POST', body: {} })
            setSelfCheck(result)
            return result
          }, '自检完成')
        const runBackup = () =>
          void action.run(async () => {
            const result = await ddjApi('/api/backup/all', { method: 'POST', body: {} })
            setBackup(result)
            status.reload()
            return result
          }, '备份完成')
        const workspacePath = String((pipeline.data && pipeline.data.workspace) || '')
        const openFinder = () =>
          void action.run(async () => {
            if (!workspacePath) throw new Error('尚未绑定项目工作区，无法打开文件夹')
            return ddjApi('/api/open-finder', { method: 'POST', body: { path: workspacePath } })
          }, '已请求打开项目文件夹')

        const snapshot = status.data || {}
        const audit = state.data || {}
        const chain = audit.chain || {}
        const activities = (activity.data && activity.data.activities) || []
        const inv = inventory.data || {}
        const apisPart = inv.apis || {}
        const keysPart = inv.keys || {}
        const entries = apisPart.keys || []
        const keyNames = keysPart.keys_list || []
        const capabilities = inv.capabilities || []
        const configured = entries.filter((item) => item.set || item.configured)

        // 「支持叮咚鸡」卡片：enabled=false / ok=false / 链接与二维码都为空 → 整卡不渲染（不留占位）
        const sponsorData = sponsor && sponsor.ok !== false && sponsor.enabled !== false ? sponsor : null
        const sponsorLinks = sponsorData && Array.isArray(sponsorData.links)
          ? sponsorData.links.filter((item) => item && typeof item.url === 'string' && /^https?:\/\//i.test(item.url))
          : []
        const sponsorQr = sponsorData && Array.isArray(sponsorData.qr)
          ? sponsorData.qr.filter((item) => item && typeof item.url === 'string' && item.url)
          : []
        const sponsorCard = sponsorData && (sponsorLinks.length || sponsorQr.length)
          ? h(
              Card,
              { title: String(sponsorData.title || '支持叮咚鸡'), subtitle: '自愿打赏 · 不影响功能、优先级与技术支持' },
              sponsorData.note ? h('p', { className: 'ddj-muted', style: { margin: '0 0 8px' } }, String(sponsorData.note)) : null,
              sponsorLinks.length
                ? h(
                    'div',
                    { className: 'ddj-row', style: { flexWrap: 'wrap', gap: 6 } },
                    sponsorLinks.map((item, index) =>
                      h(
                        'a',
                        {
                          key: 'sponsor-link-' + index,
                          className: 'ddj-btn ddj-btn-ghost',
                          href: item.url,
                          target: '_blank',
                          rel: 'noreferrer noopener',
                          style: { textDecoration: 'none' },
                        },
                        String(item.label || item.url),
                      ),
                    ),
                  )
                : null,
              sponsorQr.length
                ? h(
                    'div',
                    { style: { display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: sponsorLinks.length ? 10 : 0 } },
                    sponsorQr.map((item, index) =>
                      h(
                        'figure',
                        { key: 'sponsor-qr-' + index, style: { margin: 0, textAlign: 'center' } },
                        h('img', {
                          src: item.url,
                          alt: String(item.label || '打赏二维码'),
                          width: 110,
                          height: 110,
                          loading: 'lazy',
                          style: { width: 110, height: 110, objectFit: 'contain', borderRadius: 8, background: 'var(--dsw-alias-bg-layer-2)' },
                        }),
                        h('figcaption', { className: 'ddj-muted', style: { marginTop: 4, fontSize: 10 } }, String(item.label || '')),
                      ),
                    ),
                  )
                : null,
            )
          : null

        return h(
          'div',
          { className: 'ddj-grid' },
          h(
            Card,
            {
              title: '控制面健康',
              subtitle: '本机控制面（回环）是项目数据的唯一入口；页面所有读写都经它',
              wide: true,
              actions: h(React.Fragment, null, h(Btn, { variant: 'ghost', onClick: () => { status.reload(); pipeline.reload(); state.reload(); inventory.reload(); activity.reload(); loadHost(); setSponsorTick((value) => value + 1) } }, '刷新'), h(Btn, { variant: 'primary', onClick: runSelfCheck, disabled: action.busy }, action.busy ? '执行中…' : '重新自检')),
            },
            status.loading ? h(Spinner) : status.error ? h(ErrorBox, { error: status.error, onRetry: status.reload }) : h(KV, {
              items: [
                { label: '项目工作区', value: workspacePath || '—' },
                { label: '项目', value: String((pipeline.data && pipeline.data.pipeline && pipeline.data.pipeline.project) || (state.data && state.data.projectName) || '—') },
                { label: '场景', value: String((pipeline.data && pipeline.data.pipeline && pipeline.data.pipeline.scenario) || '—') },
                { label: '当前步骤', value: String((pipeline.data && pipeline.data.pipeline && pipeline.data.pipeline.current_step) || '—') },
                { label: '审计链', value: chain.chainOk === undefined ? '—' : chain.chainOk ? '校验通过' : String(chain.message || '存在不一致') },
                { label: 'Host 桥', value: host.loading ? '检查中…' : host.data ? '已注册（' + (host.data.features || []).length + ' 项能力）' : '未就绪' },
              ],
            }),
            host.data ? h('p', { className: 'ddj-muted' }, 'Host 能力：' + (host.data.features || []).join('、')) : host.error ? h(Note, { tone: 'warn' }, '/ddj-host 未就绪；更新插件后需重启应用。') : null,
            selfCheck ? h('pre', { style: { marginTop: 10, maxHeight: '30vh', overflow: 'auto', whiteSpace: 'pre-wrap', fontSize: 12 } }, JSON.stringify(selfCheck, null, 2)) : null,
          ),
          h(
            Card,
            { title: '凭据状态（脱敏）', subtitle: '来自 /api/inventory；只显示是否已配置与掩码，不显示明文（凭据文件 ~/ddj/api_keys.json，权限应为 0600）', wide: true },
            inventory.loading ? h(Spinner) : inventory.error ? h(ErrorBox, { error: inventory.error, onRetry: inventory.reload }) : entries.length
              ? h(Table, {
                  columns: [
                    { key: 'name', title: '名称' },
                    { key: 'state', title: '状态', render: (row) => (row.set || row.configured ? h(Status, { tone: 'ok' }, '已配置') : h(Status, { tone: 'idle' }, '未配置')) },
                    { key: 'masked', title: '掩码', render: (row) => String(row.masked || row.mask || '—') },
                  ],
                  rows: entries,
                })
              : h(Empty, null, '后端未返回 API 清单'),
            h('p', { className: 'ddj-muted' }, `${configured.length} / ${entries.length} 已配置 · 密钥库已加载 ${keysPart.keys_loaded || 0} 个 · 待接入数据库 ${keysPart.db_pending || 0} 个。轮换密钥请在本机维护 api_keys.json。`),
            keyNames.length ? h('div', { className: 'ddj-row' }, keyNames.map((name) => h(Chip, { key: typeof name === 'string' ? name : JSON.stringify(name) }, typeof name === 'string' ? name : String(name.name || name.key || '')))) : null,
            apisPart.backend_ts ? h('p', { className: 'ddj-muted' }, '后端时间戳：' + String(apisPart.backend_ts)) : null,
          ),
          h(
            Card,
            { title: '能力清单', subtitle: '来自 /api/inventory.capabilities（宿主能力探测，只读）', wide: true },
            capabilities.length
              ? h('div', { className: 'ddj-row' }, capabilities.slice(0, 24).map((item) => h(Chip, { key: String(item.id || item.name) }, `${item.id || item.name}${item.level ? ' · ' + item.level : ''}`)))
              : h(Empty, null, '后端未返回能力清单'),
            h(Note, null, 'MCP 与扩展工具的增删在「技能 / MCP」页；这里只做只读展示。'),
          ),
          h(
            Card,
            { title: '运行操作', subtitle: '备份会写出项目与知识库快照；打开文件夹使用系统访达' },
            h('div', { className: 'ddj-row' }, h(Btn, { variant: 'primary', onClick: runBackup, disabled: action.busy }, '全部备份'), h(Btn, { variant: 'ghost', onClick: openFinder, disabled: action.busy }, '打开项目文件夹')),
            backup ? h(Note, { tone: 'ok' }, '备份结果：' + JSON.stringify(backup.results || backup).slice(0, 500)) : null,
            h(Note, null, '备份与自检只在「运行环境」保留一处；设置页不再重复。后端不可用时页面会显示连接错误，不要在本页重启服务进程。'),
          ),
          h(
            Card,
            { title: '最近活动', subtitle: '控制面活动日志（含本次页面读取记录）' },
            activity.loading ? h(Spinner) : activity.error ? h(Note, { tone: 'warn' }, '读取失败：' + apiFailureText(activity.error)) : activities.length
              ? h('div', { className: 'ddj-list' }, activities.slice(0, 20).map((item, index) => h('div', { key: index, className: 'ddj-item' }, h('div', { className: 'ddj-row', style: { justifyContent: 'space-between' } }, h('b', null, String(item.action || '')), h('span', { className: 'ddj-muted' }, String(item.time || ''))), h('p', { className: 'ddj-muted', style: { margin: '4px 0 0' } }, [item.module, item.detail].filter(Boolean).join(' · ')))))
              : h(Empty, null, '暂无活动记录'),
          ),
          action.error ? h(ErrorBox, { error: action.error }) : null,
          action.note ? h(Note, { tone: 'ok' }, action.note) : null,
          sponsorCard,
        )
      },
    })


    /**
     * 设置模块：只保留「偏好」与「工作区绑定」。
     *
     * 2026-11-25 去冗余：原模块把后端状态、审计链、API 配置、扩展工具、备份、自检、会话检查都塞在设置里，
     * 与「运行环境」（07-backend）大面积重复。现在：
     *   - 状态/健康/备份/自检/凭据/能力清单 → 运行环境
     *   - 扩展工具增删 → 技能 / MCP
     *   - 会话检查（旧 VSCode 令牌口径，恒 false）语义已过期，按钮彻底删除
     *
     * 后端契约：
     *   GET  /api/preferences   -> { ok, preferences: { theme, lang, ... } }
     *   POST /api/preferences   -> body { key, value }（一次一个键）
     *   POST /api/set-context   -> body { path } -> { status: 'ok', context_path, project }
     *   GET  /api/pipeline/status -> { ok, workspace, pipeline }（仅用于显示当前项目/步骤）
     */
    MODULES.push({
      id: 'settings',
      label: '设置',
      order: 110,
      View: function SettingsView() {
        const [tick, setTick] = useState(0)
        const [state, setState] = useState({ loading: true, data: null, error: null })
        const [form, setForm] = useState({ theme: 'auto', lang: 'zh', workspace: '' })
        const saveAction = useAction()
        const workspaceAction = useAction()

        useEffect(() => {
          let alive = true
          setState((prev) => ({ loading: true, data: prev.data, error: null }))
          Promise.all([ddjApi('/api/preferences'), ddjApi('/api/pipeline/status').catch(() => null)])
            .then(([prefs, pipeline]) => {
              if (!alive) return
              const preferences = (prefs && prefs.preferences) || {}
              setState({
                loading: false,
                error: null,
                data: {
                  preferences: preferences,
                  projectName: String((pipeline && pipeline.pipeline && pipeline.pipeline.project) || (pipeline && pipeline.workspace) || ''),
                  workspace: (pipeline && pipeline.workspace) || '',
                  pipeline: (pipeline && pipeline.pipeline) || null,
                },
              })
            })
            .catch((error) => {
              if (alive) setState({ loading: false, data: null, error })
            })
          return () => {
            alive = false
          }
        }, [tick])

        useEffect(() => {
          if (!state.data) return
          const preferences = state.data.preferences || {}
          setForm((prev) => ({
            theme: preferences.theme || prev.theme || 'auto',
            lang: preferences.lang || prev.lang || 'zh',
            workspace: prev.workspace || state.data.workspace || '',
          }))
        }, [state.data])

        if (state.loading && !state.data) return h(Spinner)
        if (state.error) return h(ErrorBox, { error: state.error, onRetry: () => setTick((value) => value + 1) })

        const data = state.data || {}
        const pipeline = data.pipeline || {}
        const steps = pipeline.steps || []
        const current = steps.find((step) => step.id === pipeline.current_step)
        const done = steps.filter((step) => step.status === 'done').length

        const setField = (key, value) => setForm((prev) => Object.assign({}, prev, { [key]: value }))
        const savePreferences = () =>
          void saveAction.run(async () => {
            await ddjApi('/api/preferences', { method: 'POST', body: { key: 'theme', value: form.theme } })
            await ddjApi('/api/preferences', { method: 'POST', body: { key: 'lang', value: form.lang } })
            setTick((value) => value + 1)
            return true
          }, '偏好已保存')

        const bindWorkspace = () =>
          void workspaceAction.run(async () => {
            const target = String(form.workspace || '').trim()
            if (!target) throw new Error('请填写工作区路径')
            const response = await ddjApi('/api/set-context', { method: 'POST', body: { path: target, source: 'settings-bind' } })
            setTick((value) => value + 1)
            return response
          }, '工作区已绑定')

        return h(
          'div',
          { className: 'ddj-grid' },
          h(
            Card,
            {
              title: '偏好设置',
              subtitle: '主题与语言；写入本地后端偏好文件，保存后立即重新读取',
              actions: h(Btn, { variant: 'primary', onClick: savePreferences, disabled: saveAction.busy }, saveAction.busy ? '保存中…' : '保存偏好'),
            },
            h(
              Field,
              { label: '主题', hint: '深色 / 浅色 / 自动（跟随系统）' },
              h(Select, {
                value: form.theme,
                onChange: (event) => setField('theme', event.target.value),
                options: [
                  { value: 'dark', label: '深色' },
                  { value: 'light', label: '浅色' },
                  { value: 'auto', label: '自动' },
                ],
              }),
            ),
            h(
              Field,
              { label: '语言', hint: '保存后供扩展与移动端读取；本 DSH 面板固定中文' },
              h(Select, {
                value: form.lang,
                onChange: (event) => setField('lang', event.target.value),
                options: [
                  { value: 'zh', label: '中文' },
                  { value: 'en', label: 'English' },
                ],
              }),
            ),
            saveAction.error ? h(ErrorBox, { error: saveAction.error }) : null,
            saveAction.note ? h(Note, null, saveAction.note) : null,
          ),
          h(
            Card,
            { title: '绑定工作区', subtitle: '后端以该目录为项目上下文（支持 ~ 开头路径）；状态与运维见「运行环境」' },
            h(
              'p',
              { className: 'ddj-muted', style: { margin: '0 0 4px' } },
              '当前项目：' + (data.projectName || '未绑定') + (current ? ' · 当前步骤：' + current.label + '（' + done + '/' + steps.length + '）' : ''),
            ),
            h(
              Field,
              { label: '工作区路径' },
              h(Input, {
                value: form.workspace,
                placeholder: '/path/to/project、C:\\path\\to\\project 或 ~/project',
                onChange: (event) => setField('workspace', event.target.value),
              }),
            ),
            h('div', { className: 'ddj-row' }, h(Btn, { variant: 'primary', onClick: bindWorkspace, disabled: workspaceAction.busy }, workspaceAction.busy ? '绑定中…' : '绑定工作区')),
            workspaceAction.error ? h(ErrorBox, { error: workspaceAction.error }) : null,
            workspaceAction.note ? h(Note, { tone: 'ok' }, workspaceAction.note) : null,
            h(Note, null, '默认智能体、后端健康、审计链、API 凭据、扩展工具、备份与自检都已移到「运行环境」或「技能 / MCP」。'),
          ),
        )
      },
    })


    /**
     * 结果模块（order 40）：结论与证据库、结论审计、受控运行队列、引用核验只读摘要。
     * 图片审计与统计报告只在「图表库」；引用核验的发起入口只在「文献库」。
     *
     * 数据契约（已用 curl 验证，字段以后端为准）：
     *   GET  /api/conclusions            -> { ok, version, conclusions:[ { id, statement, status,
     *                                        evidence:[{type,ref,note,verifiable,exists?,sha256?,run_found?}],
     *                                        created_at, updated_at, archive:{path,sha256} } ] }
     *                                        status 取值：candidate / supported / contested / superseded
     *   POST /api/conclusions/upsert     -> { ok, conclusion } | { ok:false, error, message? }
     *                                        body: { statement, evidence:[{type,ref,note}], id?, status }
     *                                        supported 要求所有证据可核验；不满足时后端 fail-closed。
     *   POST /api/conclusions/reconcile  -> { ok, count, repaired, index_path }
     *   GET  /api/conclusions/trace?id=  -> { ok, conclusion, trace:{ summary, steps[], status_note } }
     *   GET  /api/audit/conclusions      -> { ok, summary:{total,no_evidence,stale_evidence,
     *                                        supported_unsafe,by_status,updated}, details[] }
     *   GET  /api/runs                   -> { ok, runs:[ { run_id, task_type, input, status,
     *                                        created_at, started_at, finished_at, result, error? } ] }
     *   GET  /api/runs/events?limit=30   -> { ok, events:[ { at, event_hash, event_id, payload,
     *                                        previous_hash, type } ] }
     *   POST /api/runs/submit            -> { ok, run, existing? } | { ok:false, error }
     *                                        body: { task_type, input }；task_type 见 RESX_TASK_OPTIONS
     *   POST /api/runs/cancel            -> { ok, run } | { ok:false, error, status? }   body: { run_id }
     *   POST /api/runs/retry             -> { ok, run, retry_of } | { ok:false, error }  body: { run_id }
     *   GET  /api/audit/citations        -> { ok, passed, status, reference_count, coverage_issues,
     *                                        counts:{verified,conflict,not_found,needs_review,unavailable,pending},
     *                                        report_path, checked_at, stale, results[] }
     *   POST /api/audit/citations        -> 同上状态 + { queued?, existing? }  body: { force:true }
     *                                        summary:{total,visual_issues,data_issues,ai_issues,ai_checked} }
     */

    const RESX_STATUS_OPTIONS = [
      { value: 'candidate', label: '候选结论' },
      { value: 'supported', label: '已有支持' },
      { value: 'contested', label: '存在争议' },
      { value: 'superseded', label: '已被替代' }
    ]

    const RESX_STATUS_TEXT = {
      candidate: '候选',
      supported: '已支持',
      contested: '有争议',
      superseded: '已替代'
    }

    const RESX_STATUS_TONE = {
      candidate: 'idle',
      supported: 'ok',
      contested: 'warn',
      superseded: 'idle'
    }

    const RESX_EVIDENCE_TYPES = [
      { value: 'analysis', label: '分析产物' },
      { value: 'artifact', label: '项目产物' },
      { value: 'literature', label: '文献记录' },
      { value: 'run', label: '受控运行' }
    ]

    const RESX_EVIDENCE_HINT = {
      analysis: '工作区内相对路径，如 结果文件/tables/result.csv',
      artifact: '工作区内相对路径，如 结果文件/figures/figure1.png',
      literature: 'DOI 或文献条目引用（需另行按文献流程核验）',
      run: '已成功运行的 run_id'
    }

    const RESX_TASK_OPTIONS = [
      { value: 'stats_report', label: '统计报告（扫描 CSV 生成描述统计）' },
      { value: 'figure_audit', label: '图片审计（视觉启发式 + 数据源一致性）' },
      { value: 'citation_audit', label: '引用核验（PubMed × Crossref 双库）' },
      { value: 'conclusion_extract', label: '结论提取（智能体，需模型数据授权）' },
      { value: 'codex_agent', label: '受控智能体（需模型数据授权与输入契约）' }
    ]

    const RESX_RUN_STATUS_TEXT = {
      queued: '排队中',
      running: '执行中',
      cancel_requested: '取消请求中',
      cancelled: '已取消',
      succeeded: '已成功',
      failed: '失败',
      interrupted: '中断'
    }

    const RESX_RUN_STATUS_TONE = {
      queued: 'idle',
      running: 'warn',
      cancel_requested: 'warn',
      cancelled: 'idle',
      succeeded: 'ok',
      failed: 'error',
      interrupted: 'error'
    }

    const RESX_EVENT_TEXT = {
      'run.queued': '已入队',
      'run.started': '开始执行',
      'run.finished': '已结束',
      'run.cancel_requested': '取消请求',
      'conclusion.upserted': '结论已保存',
      'conclusion.library_reconciled': '结论库已同步',
      'handoff.written': '交接班已写入'
    }

    const RESX_CITATION_TEXT = {
      verified: '通过',
      conflict: '冲突',
      not_found: '未找到',
      needs_review: '待审',
      unavailable: '来源不可用',
      pending: '待完成'
    }

    const RESX_CITATION_TONE = {
      verified: 'ok',
      conflict: 'warn',
      not_found: 'warn',
      needs_review: 'warn',
      unavailable: 'warn',
      pending: 'idle'
    }

    const RESX_FIGURE_DATA_TEXT = {
      ok: '数据源一致',
      missing: '无审计记录',
      missing_src: '数据源缺失',
      mismatch: '数据源已修改',
      img_mismatch: '图片已被替换/修改'
    }

    const RESX_ERROR_TEXT = {
      statement_too_short: '结论文本至少 8 个字符',
      invalid_status: '结论状态无效',
      supported_evidence_not_verifiable: '标记为「已有支持」前，至少需要一项可核验且未失效的证据（文件需存在且非空；运行需已成功）',
      conclusion_not_found: '结论不存在（可能已被删除）',
      no_workspace: '未绑定工作区',
      unsupported_task_type: '不支持的运行类型',
      not_cancellable: '当前运行状态不可取消',
      not_retryable: '当前运行状态不可重试',
      no_run: '运行记录不存在',
      explicit_model_data_authorization_required: '该任务需要显式模型数据授权（勾选「模型数据授权」后再提交）',
      invalid_json: '请求体不是合法 JSON',
      request_too_large: '请求体过大'
    }

    function resxMapError(error) {
      if (!error) return null
      const raw = String(error.message || error)
      return { message: RESX_ERROR_TEXT[raw] || raw, status: error.status }
    }

    function resxEnsureOk(result, fallback) {
      if (!result || result.ok === false) {
        const key = result && (result.message || result.error)
        throw new Error(String(key || fallback || '操作失败'))
      }
      return result
    }

    function resxStatusChip(status) {
      return h(Chip, { tone: RESX_STATUS_TONE[status] || 'idle' }, RESX_STATUS_TEXT[status] || status || '未知')
    }

    function resxRunStatusChip(status) {
      return h(Status, { tone: RESX_RUN_STATUS_TONE[status] || 'idle' }, RESX_RUN_STATUS_TEXT[status] || status || '未知')
    }

    function resxCitationChip(status) {
      return h(Chip, { tone: RESX_CITATION_TONE[status] || 'warn' }, RESX_CITATION_TEXT[status] || status || '未知')
    }

    function resxCitationTime(value) {
      if (!value) return ''
      const numeric = typeof value === 'number' ? value : Number(value)
      if (Number.isFinite(numeric) && numeric > 1000000000 && numeric < 10000000000000) {
        return fmtTime(numeric < 100000000000 ? numeric * 1000 : numeric)
      }
      return fmtTime(value)
    }

    function resxRunOutcome(run) {
      if (!run) return ''
      if (run.error) return String(run.error)
      const result = run.result
      if (!result || typeof result !== 'object') return ''
      if (result.ok === false) return String(result.msg || result.error || '执行未成功')
      if (typeof result.passed === 'boolean') {
        const counts = result.counts || {}
        let total = 0
        Object.keys(counts).forEach((key) => {
          total += Number(counts[key]) || 0
        })
        return (result.passed ? '双库核验通过' : '核验未全部通过') + '（通过 ' + (Number(counts.verified) || 0) + '/' + total + '）'
      }
      if (result.path) return '产物：' + String(result.path)
      if (result.summary && typeof result.summary === 'object') {
        const summary = result.summary
        return '图片 ' + (summary.total || 0) + ' 张 · 视觉问题 ' + (summary.visual_issues || 0) + ' · 数据问题 ' + (summary.data_issues || 0)
      }
      if (result.files) return '完成：' + result.files.join('、')
      return '完成'
    }

    function resxPreviewBlock(preview, onClose) {
      if (!preview || !preview.data) return null
      return h(
        'div',
        { className: 'ddj-item', style: { marginTop: 12 } },
        h(
          'div',
          { className: 'ddj-row', style: { justifyContent: 'space-between' } },
          h('strong', null, preview.title || '输出内容'),
          h(Btn, { variant: 'ghost', onClick: onClose }, '关闭')
        ),
        preview.path ? h('div', { className: 'ddj-muted' }, '输出：' + preview.path) : null,
        h(
          'pre',
          {
            style: {
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              margin: '8px 0 0',
              fontFamily: 'inherit',
              fontSize: 12,
              maxHeight: 320,
              overflow: 'auto'
            }
          },
          preview.data || ''
        )
      )
    }

    function ResultsView() {
      const conclusions = useApi('/api/conclusions')
      const conclusionAudit = useApi('/api/audit/conclusions')
      const runs = useApi('/api/runs')
      const runEvents = useApi('/api/runs/events?limit=30')
      const citations = useApi('/api/audit/citations')

      const saveAction = useAction()
      const reconcileAction = useAction()
      const submitAction = useAction()
      const cancelAction = useAction()
      const retryAction = useAction()

      const [form, setForm] = useState({ id: '', statement: '', status: 'candidate', evidence: [] })
      const [formNotice, setFormNotice] = useState('')
      const [trace, setTrace] = useState({ id: '', loading: false, data: null, error: null })
      const [runType, setRunType] = useState('stats_report')
      const [forceCitation, setForceCitation] = useState(false)
      const [cloudAuthorized, setCloudAuthorized] = useState(false)
      const [runNotice, setRunNotice] = useState('')
      const [citationNotice, setCitationNotice] = useState('')

      function reloadConclusions() {
        conclusions.reload()
        conclusionAudit.reload()
      }

      function reloadRuns() {
        runs.reload()
        runEvents.reload()
      }

      function resourceView(resource, render) {
        if (resource.error) return h(ErrorBox, { error: resxMapError(resource.error), onRetry: resource.reload })
        if (!resource.data) return h(Spinner)
        return render(resource.data)
      }

      function resetForm() {
        setForm({ id: '', statement: '', status: 'candidate', evidence: [] })
      }

      function beginEdit(item) {
        setForm({
          id: item.id || '',
          statement: item.statement || '',
          status: item.status || 'candidate',
          evidence: (item.evidence || []).map((entry) => ({
            type: entry.type || 'analysis',
            ref: entry.ref || '',
            note: entry.note || ''
          }))
        })
        setFormNotice('正在修改结论 ' + String(item.id || '').slice(0, 8) + '…；保存后生成新的不可变归档快照。')
      }

      function updateEvidence(index, patch) {
        setForm((previous) => ({
          id: previous.id,
          statement: previous.statement,
          status: previous.status,
          evidence: previous.evidence.map((entry, position) =>
            position === index ? Object.assign({}, entry, patch) : entry
          )
        }))
      }

      function addEvidence() {
        setForm((previous) => ({
          id: previous.id,
          statement: previous.statement,
          status: previous.status,
          evidence: previous.evidence.concat([{ type: 'analysis', ref: '', note: '' }])
        }))
      }

      function removeEvidence(index) {
        setForm((previous) => ({
          id: previous.id,
          statement: previous.statement,
          status: previous.status,
          evidence: previous.evidence.filter((entry, position) => position !== index)
        }))
      }

      async function onSaveConclusion() {
        setFormNotice('')
        const evidence = form.evidence
          .filter((entry) => String(entry.ref || '').trim())
          .map((entry) => ({ type: entry.type, ref: String(entry.ref).trim(), note: String(entry.note || '').trim() }))
        const payload = { statement: form.statement, status: form.status, evidence: evidence }
        if (form.id) payload.id = form.id
        const result = await saveAction.run(async () => {
          const data = await ddjApi('/api/conclusions/upsert', { method: 'POST', body: payload })
          return resxEnsureOk(data, form.id ? '修改结论失败' : '保存结论失败')
        }, undefined)
        if (result) {
          setFormNotice(
            (form.id ? '结论已更新并归档' : '结论已保存并归档') +
              '：' + (result.conclusion && result.conclusion.id ? String(result.conclusion.id).slice(0, 8) + '…' : '') +
              '（保存记录不等于科学结论成立）'
          )
          resetForm()
          reloadConclusions()
        }
      }

      async function onReconcile() {
        setFormNotice('')
        const result = await reconcileAction.run(async () => {
          const data = await ddjApi('/api/conclusions/reconcile', { method: 'POST' })
          return resxEnsureOk(data, '结论库同步失败')
        }, undefined)
        if (result) {
          setFormNotice(
            '结论库已同步：' + (result.count || 0) + ' 条结论，修复归档 ' + (result.repaired || 0) + ' 条' +
              (result.index_path ? '；索引：' + result.index_path : '')
          )
          reloadConclusions()
        }
      }

      function openTrace(item) {
        if (trace.id === item.id) {
          setTrace({ id: '', loading: false, data: null, error: null })
          return
        }
        setTrace({ id: item.id, loading: true, data: null, error: null })
        ddjApi('/api/conclusions/trace?id=' + encodeURIComponent(item.id))
          .then((data) => {
            const checked = resxEnsureOk(data, '证据链读取失败')
            setTrace({ id: item.id, loading: false, data: checked, error: null })
          })
          .catch((error) => setTrace({ id: item.id, loading: false, data: null, error: error }))
      }

      function buildRunInput() {
        if (runType === 'citation_audit') return { force: forceCitation === true }
        if (runType === 'figure_audit') return { cloud_authorized: cloudAuthorized === true }
        if (runType === 'stats_report') return { cloud_authorized: cloudAuthorized === true }
        return { cloud_authorized: cloudAuthorized === true }
      }

      async function onSubmitRun() {
        setRunNotice('')
        const result = await submitAction.run(async () => {
          const data = await ddjApi('/api/runs/submit', {
            method: 'POST',
            body: { task_type: runType, input: buildRunInput() }
          })
          return resxEnsureOk(data, '提交运行失败')
        }, undefined)
        if (result) {
          const run = result.run || {}
          setRunNotice(
            result.existing
              ? '同类型核验已在队列/执行中，已复用运行 ' + String(run.run_id || '').slice(0, 8) + '…'
              : '已提交运行 ' + String(run.run_id || '').slice(0, 8) + '…（' + (RESX_RUN_STATUS_TEXT[run.status] || run.status || '') + '）；运行成功 ≠ 科学验收。'
          )
          reloadRuns()
        }
      }

      async function onCancelRun(run) {
        setRunNotice('')
        const result = await cancelAction.run(async () => {
          const data = await ddjApi('/api/runs/cancel', { method: 'POST', body: { run_id: run.run_id } })
          return resxEnsureOk(data, '取消运行失败')
        }, undefined)
        if (result) {
          setRunNotice('已请求取消运行 ' + String(run.run_id || '').slice(0, 8) + '…（取消不代表研究产物被接受）')
          reloadRuns()
        }
      }

      async function onRetryRun(run) {
        setRunNotice('')
        const result = await retryAction.run(async () => {
          const data = await ddjApi('/api/runs/retry', { method: 'POST', body: { run_id: run.run_id } })
          return resxEnsureOk(data, '重试运行失败')
        }, undefined)
        if (result) {
          const next = result.run || {}
          setRunNotice('已重试 ' + String(run.run_id || '').slice(0, 8) + '… → 新运行 ' + String(next.run_id || '').slice(0, 8) + '…')
          reloadRuns()
        }
      }




      const conclusionColumns = [
        { key: 'status', title: '状态', render: (item) => resxStatusChip(item.status) },
        {
          key: 'statement',
          title: '结论',
          render: (item) =>
            h(
              'div',
              { style: { maxWidth: 440 } },
              h('div', null, item.statement || '（未命名结论）'),
              h('div', { className: 'ddj-muted' }, '更新于 ' + (item.updated_at || item.created_at || '未记录'))
            )
        },
        {
          key: 'evidence',
          title: '证据',
          render: (item) => {
            const evidence = item.evidence || []
            const missing = evidence.some((entry) => entry.exists === false || entry.run_found === false)
            return h(
              'div',
              null,
              h('span', null, evidence.length + ' 项'),
              missing ? h('span', { style: { marginLeft: 6 } }, h(Chip, { tone: 'warn' }, '有缺失')) : null
            )
          }
        },
        {
          key: 'archive',
          title: '归档',
          render: (item) =>
            h(
              'span',
              { className: 'ddj-muted' },
              item.archive && item.archive.path ? short(item.archive.path, 40) : '未归档'
            )
        },
        {
          key: 'actions',
          title: '操作',
          render: (item) =>
            h(
              'div',
              { className: 'ddj-row' },
              h(Btn, { variant: 'ghost', onClick: () => openTrace(item) }, trace.id === item.id ? '收起证据链' : '查看证据链'),
              h(Btn, { variant: 'ghost', onClick: () => beginEdit(item) }, '修改')
            )
        }
      ]

      const traceBlock =
        trace.id && (trace.loading || trace.error || trace.data)
          ? h(
              'div',
              { className: 'ddj-list', style: { marginTop: 12 } },
              trace.loading
                ? h(Spinner)
                : trace.error
                  ? h(ErrorBox, { error: resxMapError(trace.error) })
                  : (() => {
                      const detail = trace.data.trace || {}
                      const record = trace.data.conclusion || {}
                      return h(
                        'div',
                        null,
                        h(
                          'div',
                          { className: 'ddj-row' },
                          h('strong', null, '完整证据链'),
                          resxStatusChip(record.status || detail.status),
                          h('span', { className: 'ddj-muted' }, detail.generated_at ? '生成于 ' + detail.generated_at : '')
                        ),
                        h('p', { className: 'ddj-muted' }, detail.conclusion || record.statement || ''),
                        h('p', null, detail.summary || ''),
                        (detail.steps || []).length
                          ? h(
                              'div',
                              { className: 'ddj-list' },
                              detail.steps.map((step) =>
                                h(
                                  'div',
                                  { key: step.number, className: 'ddj-item' },
                                  h(
                                    'div',
                                    { className: 'ddj-row' },
                                    h(Chip, null, step.label || '来源'),
                                    h('span', null, step.source || '未命名来源'),
                                    step.verifiable ? h(Chip, { tone: 'ok' }, '可核验') : h(Chip, { tone: 'warn' }, '不可核验')
                                  ),
                                  step.note ? h('div', { className: 'ddj-muted' }, step.note) : null,
                                  h(
                                    'div',
                                    { className: 'ddj-muted' },
                                    step.verification || '' + (step.sha256 ? ' · 指纹 ' + String(step.sha256).slice(0, 12) + '…' : '')
                                  )
                                )
                              )
                            )
                          : h(Note, null, '尚未登记证据支点。'),
                        h(Note, { tone: 'warn' }, detail.status_note || ''),
                        h(
                          Note,
                          null,
                          '证据链审计只核验来源是否存在、指纹是否一致、运行是否成功；可核验不等于内容科学正确。'
                        )
                      )
                    })()
            )
          : null

      const conclusionsBody = h(
        'div',
        null,
        h(
          'div',
          { className: 'ddj-row' },
          h(Btn, { onClick: onReconcile, disabled: reconcileAction.busy }, reconcileAction.busy ? '同步中…' : '同步结论库'),
          h(Btn, { variant: 'ghost', onClick: reloadConclusions }, '刷新')
        ),
        reconcileAction.error ? h(ErrorBox, { error: resxMapError(reconcileAction.error) }) : null,
        formNotice ? h(Note, { tone: 'ok' }, '✓ ' + formNotice) : null,
        resourceView(conclusions, (data) => {
          const items = data.conclusions || []
          const evidenceCount = items.reduce((total, item) => total + (item.evidence || []).length, 0)
          const gaps = items.filter(
            (item) =>
              !(item.evidence || []).length ||
              (item.evidence || []).some((entry) => entry.exists === false || entry.run_found === false)
          ).length
          return h(
            'div',
            { style: { marginTop: 10 } },
            h(
              'div',
              { className: 'ddj-row' },
              h(Chip, null, '结论 ' + items.length + ' 条'),
              h(Chip, { tone: 'ok' }, '已支持 ' + items.filter((item) => item.status === 'supported').length),
              h(Chip, null, '候选 ' + items.filter((item) => item.status === 'candidate').length),
              h(Chip, { tone: 'warn' }, '有争议 ' + items.filter((item) => item.status === 'contested').length),
              h(Chip, null, '已替代 ' + items.filter((item) => item.status === 'superseded').length),
              h(Chip, null, '证据支点 ' + evidenceCount),
              h(Chip, { tone: gaps ? 'warn' : 'ok' }, '待补证据 ' + gaps)
            ),
            h(Table, {
              columns: conclusionColumns,
              rows: items.slice().reverse(),
              empty: '尚无结论。先登记候选结论，再关联真实产物、文献或受控运行。'
            }),
            traceBlock,
            h(
              Note,
              null,
              '保存结论只生成可追溯记录与不可变归档快照，不证明结论正确；「已支持」仅表示登记证据当前可核验。'
            )
          )
        })
      )

      const formBody = h(
        'div',
        null,
        h(
          Field,
          { label: '结论文本', hint: '至少 8 个字符；简洁、可证伪，避免把待验证假设写成结论' },
          h(Textarea, {
            value: form.statement,
            rows: 4,
            placeholder: '输入一条需要管理的核心结论',
            onChange: (event) => setForm(Object.assign({}, form, { statement: event.target.value }))
          })
        ),
        h(
          Field,
          { label: '状态', hint: 'supported 需要至少一项可核验证据；contested 表示存在反证或替代解释' },
          h(Select, {
            value: form.status,
            options: RESX_STATUS_OPTIONS,
            onChange: (event) => setForm(Object.assign({}, form, { status: event.target.value }))
          })
        ),
        h(
          'div',
          { className: 'ddj-row', style: { marginTop: 6 } },
          h('strong', null, '证据支点'),
          h(Btn, { variant: 'ghost', onClick: addEvidence }, '＋ 添加证据支点')
        ),
        form.evidence.length
          ? form.evidence.map((evidenceItem, index) =>
              h(
                'div',
                { key: index, className: 'ddj-item', style: { marginTop: 6 } },
                h(
                  'div',
                  { className: 'ddj-row' },
                  h(Select, {
                    value: evidenceItem.type,
                    options: RESX_EVIDENCE_TYPES,
                    onChange: (event) => updateEvidence(index, { type: event.target.value })
                  }),
                  h(Input, {
                    value: evidenceItem.ref,
                    placeholder: RESX_EVIDENCE_HINT[evidenceItem.type] || '证据引用',
                    style: { flex: '1 1 220px' },
                    onChange: (event) => updateEvidence(index, { ref: event.target.value })
                  }),
                  h(Input, {
                    value: evidenceItem.note,
                    placeholder: '补充说明（可选）',
                    style: { flex: '1 1 160px' },
                    onChange: (event) => updateEvidence(index, { note: event.target.value })
                  }),
                  h(Btn, { variant: 'ghost', onClick: () => removeEvidence(index) }, '移除')
                )
              )
            )
          : h(Note, null, '尚未添加证据支点；候选结论可以无证据保存，但不能标记为「已有支持」。'),
        h(
          Note,
          { tone: 'warn' },
          '分析产物/项目产物须填工作区内真实存在且非空的相对路径；受控运行须填已成功的 run_id；文献记录只保留引用信息，仍需按文献工作流核验。'
        ),
        h(
          'div',
          { className: 'ddj-row', style: { marginTop: 10 } },
          h(Btn, { variant: 'primary', onClick: onSaveConclusion, disabled: saveAction.busy }, saveAction.busy ? '保存中…' : form.id ? '保存修改' : '保存结论'),
          form.id ? h(Btn, { variant: 'ghost', onClick: resetForm }, '取消修改') : null
        ),
        saveAction.error ? h(ErrorBox, { error: resxMapError(saveAction.error) }) : null,
        form.status === 'supported'
          ? h(Note, { tone: 'warn' }, '当前选择「已有支持」：后端要求所有登记证据均可核验，否则拒绝保存（fail-closed）。')
          : null
      )

      const auditBody = resourceView(conclusionAudit, (data) => {
        const summary = data.summary || {}
        const details = data.details || []
        return h(
          'div',
          null,
          h(
            'div',
            { className: 'ddj-row' },
            h(Chip, null, '结论 ' + (summary.total || 0)),
            h(Chip, { tone: summary.no_evidence ? 'warn' : 'ok' }, '无证据 ' + (summary.no_evidence || 0)),
            h(Chip, { tone: summary.stale_evidence ? 'warn' : 'ok' }, '证据失效 ' + (summary.stale_evidence || 0)),
            h(Chip, { tone: summary.supported_unsafe ? 'warn' : 'ok' }, 'supported 不安全 ' + (summary.supported_unsafe || 0))
          ),
          h(Table, {
            columns: [
              { key: 'statement', title: '结论', render: (item) => short(item.statement || '（未命名）', 60) },
              { key: 'status', title: '状态', render: (item) => resxStatusChip(item.status) },
              { key: 'evidence_count', title: '证据数', render: (item) => String(item.evidence_count || 0) },
              { key: 'issues', title: '问题', render: (item) => (item.issues || []).join('；') }
            ],
            rows: details,
            empty: '没有需要复核的结论问题'
          }),
          h(
            Note,
            null,
            '结论审计核验完整性、证据文件是否存在与 SHA-256 是否一致、supported 是否有可核验证据；审计通过不等于科学结论正确。'
          )
        )
      })

      const runColumns = [
        { key: 'task_type', title: '类型', render: (run) => (RESX_TASK_OPTIONS.find((option) => option.value === run.task_type) || { label: run.task_type }).label || run.task_type },
        { key: 'status', title: '状态', render: (run) => resxRunStatusChip(run.status) },
        {
          key: 'time',
          title: '时间',
          render: (run) =>
            h(
              'div',
              { className: 'ddj-muted' },
              h('div', null, '创建 ' + (run.created_at || '—')),
              run.finished_at ? h('div', null, '结束 ' + run.finished_at) : null
            )
        },
        {
          key: 'result',
          title: '结果',
          render: (run) => h('div', { className: 'ddj-muted', style: { maxWidth: 300 } }, short(resxRunOutcome(run), 140) || '—')
        },
        {
          key: 'actions',
          title: '操作',
          render: (run) => {
            const cancellable = ['queued', 'running', 'cancel_requested'].includes(run.status)
            const retryable = ['failed', 'cancelled', 'interrupted'].includes(run.status)
            return h(
              'div',
              { className: 'ddj-row' },
              cancellable ? h(Btn, { variant: 'ghost', disabled: cancelAction.busy, onClick: () => onCancelRun(run) }, '取消') : null,
              retryable ? h(Btn, { variant: 'ghost', disabled: retryAction.busy, onClick: () => onRetryRun(run) }, '重试') : null,
              h('span', { className: 'ddj-muted' }, short(run.run_id || '', 10))
            )
          }
        }
      ]

      const flagHint =
        runType === 'citation_audit'
          ? '强制核验会绕过 24 小时结果缓存并重新查询双库。'
          : runType === 'figure_audit'
            ? '勾选「云端视觉审计」会把图片交给视觉模型，可能产生费用；默认只做本地启发式审计。'
            : runType === 'codex_agent' || runType === 'conclusion_extract'
              ? '智能体任务需显式模型数据授权，且必须满足后端输入契约；直接提交通常会被契约校验拒绝。'
              : '统计报告只读取 结果文件/data|tables 下的 CSV 并生成描述统计。'

      const runsBody = h(
        'div',
        null,
        h(
          'div',
          { className: 'ddj-row', style: { alignItems: 'flex-end' } },
          h(
            Field,
            { label: '运行类型' },
            h(Select, {
              value: runType,
              options: RESX_TASK_OPTIONS,
              onChange: (event) => setRunType(event.target.value)
            })
          ),
          runType === 'citation_audit'
            ? h(
                'label',
                { className: 'ddj-row' },
                h('input', {
                  type: 'checkbox',
                  checked: forceCitation,
                  onChange: (event) => setForceCitation(event.target.checked)
                }),
                h('span', null, '强制绕过缓存')
              )
            : null,
          runType === 'figure_audit' || runType === 'codex_agent' || runType === 'conclusion_extract'
            ? h(
                'label',
                { className: 'ddj-row' },
                h('input', {
                  type: 'checkbox',
                  checked: cloudAuthorized,
                  onChange: (event) => setCloudAuthorized(event.target.checked)
                }),
                h('span', null, runType === 'figure_audit' ? '云端视觉审计' : '模型数据授权')
              )
            : null,
          h(
            Btn,
            { onClick: onSubmitRun, disabled: submitAction.busy, variant: 'primary' },
            submitAction.busy ? '提交中…' : '提交受控运行'
          )
        ),
        h(Note, null, flagHint),
        runNotice ? h(Note, { tone: 'ok' }, '✓ ' + runNotice) : null,
        submitAction.error
          ? h(ErrorBox, { error: resxMapError(submitAction.error) })
          : cancelAction.error
            ? h(ErrorBox, { error: resxMapError(cancelAction.error) })
            : retryAction.error
              ? h(ErrorBox, { error: resxMapError(retryAction.error) })
              : null,
        h(
          Note,
          { tone: 'warn' },
          '运行成功 ≠ 科学验收：运行只说明执行器完成并发回结果；结论仍需证据核验与科学复核。'
        ),
        h('h4', { style: { margin: '12px 0 6px' } }, '运行队列'),
        resourceView(runs, (data) =>
          h('div', null, h(Table, { columns: runColumns, rows: (data.runs || []).slice().reverse(), empty: '暂无受控运行记录' }))
        ),
        h('h4', { style: { margin: '14px 0 6px' } }, '运行事件链'),
        resourceView(runEvents, (data) => {
          const events = (data.events || []).slice().reverse()
          return h(
            'div',
            null,
            h(Table, {
              columns: [
                { key: 'type', title: '事件', render: (event) => h(Chip, null, RESX_EVENT_TEXT[event.type] || event.type) },
                { key: 'at', title: '时间', render: (event) => event.at || '—' },
                {
                  key: 'run',
                  title: '运行',
                  render: (event) => h('span', { className: 'ddj-muted' }, short((event.payload && event.payload.run_id) || '', 12))
                },
                {
                  key: 'hash',
                  title: '哈希链',
                  render: (event) => h('span', { className: 'ddj-muted' }, short(event.event_hash || '', 16))
                }
              ],
              rows: events.slice(0, 20),
              empty: '暂无运行事件'
            }),
            h(
              Note,
              null,
              '事件链为追加式哈希链（previous_hash / event_hash），只证明记录未被改写，不证明任务结果科学有效。'
            )
          )
        })
      )

      const citationsBody = resourceView(citations, (data) => {
        const counts = data.counts || {}
        const referenceCount = Number(data.reference_count || 0)
        const results = data.results || []
        const verdict = data.passed
          ? '✅ 全部引用通过双库核验'
          : data.status === 'needs_references'
            ? '尚未发现可核验引用'
            : '⚠️ 核验未全部通过'
        const extra = [
          data.stale ? '结果已过期，建议重新核验' : '',
          data.status === 'pending' ? '后端正在核验或排队' : ''
        ]
          .filter(Boolean)
          .join(' · ')
        return h(
          'div',
          null,
          h(
            'div',
            { className: 'ddj-row' },
            h(Btn, { variant: 'ghost', onClick: citations.reload }, '刷新')
          ),
          h('p', { className: 'ddj-muted', style: { margin: '6px 0 0' } }, '发起核验的唯一入口在「文献库 · 引用核验」；本页只显示只读摘要。'),
          h(
            'div',
            { className: 'ddj-row', style: { marginTop: 10 } },
            h(Chip, null, '引用 ' + referenceCount),
            h(Chip, { tone: referenceCount && (counts.verified || 0) === referenceCount ? 'ok' : undefined }, '通过 ' + (counts.verified || 0)),
            h(Chip, { tone: (counts.conflict || 0) > 0 ? 'warn' : undefined }, '冲突 ' + (counts.conflict || 0)),
            h(Chip, { tone: (counts.not_found || 0) > 0 ? 'warn' : undefined }, '未找到 ' + (counts.not_found || 0)),
            h(Chip, { tone: (counts.needs_review || 0) > 0 ? 'warn' : undefined }, '待审 ' + (counts.needs_review || 0)),
            h(Chip, { tone: (counts.unavailable || 0) > 0 ? 'warn' : undefined }, '来源不可用 ' + (counts.unavailable || 0)),
            h(Chip, null, '待完成 ' + (counts.pending || 0))
          ),
          h('p', { style: { margin: '8px 0 0' } }, verdict + (extra ? ' · ' + extra : '')),
          data.checked_at ? h('p', { className: 'ddj-muted', style: { margin: '4px 0 0' } }, '最近核验：' + resxCitationTime(data.checked_at)) : null,
          data.report_path ? h('p', { className: 'ddj-muted', style: { margin: '4px 0 0' } }, '报告：' + data.report_path) : null,
          citationNotice ? h(Note, { tone: 'ok' }, '✓ ' + citationNotice) : null,
          (data.coverage_issues || []).length
            ? h(
                'div',
                { style: { marginTop: 8 } },
                h('p', { className: 'ddj-muted', style: { margin: '0 0 4px' } }, '解析覆盖问题：'),
                h(
                  'div',
                  { className: 'ddj-row' },
                  data.coverage_issues.slice(0, 12).map((issue, position) =>
                    h(Chip, { key: position, tone: 'warn' }, (issue && (issue.path || issue.issue)) || String(issue))
                  )
                )
              )
            : null,
          referenceCount
            ? h(
                'div',
                { className: 'ddj-list', style: { marginTop: 10 } },
                results.slice(0, 60).map((item, position) =>
                  h(
                    'div',
                    { key: item.id || position, className: 'ddj-item' },
                    h(
                      'div',
                      { className: 'ddj-row' },
                      resxCitationChip(item.status),
                      h('strong', null, short(item.title || item.raw || item.doi || item.id || '未命名引用', 110))
                    ),
                    h(
                      'div',
                      { className: 'ddj-muted', style: { marginTop: 4 } },
                      [
                        item.file ? item.file + (item.ordinal ? '#' + item.ordinal : '') : '',
                        item.doi ? 'DOI ' + item.doi : '',
                        item.pmid ? 'PMID ' + item.pmid : '',
                        item.year || ''
                      ]
                        .filter(Boolean)
                        .join(' · ')
                    ),
                    item.reason ? h('div', { className: 'ddj-muted' }, '原因：' + item.reason) : null,
                    (item.sources || []).length
                      ? h(
                          'div',
                          { className: 'ddj-row', style: { marginTop: 4 } },
                          item.sources.map((source, sourceIndex) =>
                            h(
                              Chip,
                              { key: sourceIndex, tone: source.state === 'matched' ? 'ok' : 'warn' },
                              (source.provider || '来源') + '：' + (source.state || '未知')
                            )
                          )
                        )
                      : h('div', { className: 'ddj-muted' }, '无来源记录')
                  )
                ),
                results.length > 60 ? h(Note, null, '仅显示前 60 条，共 ' + results.length + ' 条。') : null
              )
            : h(
                Empty,
                null,
                '尚未发现可核验引用（支持 手稿文书/、结果文件/manuscript/ 下的 md/txt/tex 与 .ris/.bib）'
              ),
          h(
            Note,
            { tone: 'warn' },
            '跨库通过 ≠ 论断成立：PubMed 与 Crossref 匹配只说明元数据一致；任一冲突、未找到、撤稿信号或来源不可用都不会判定为通过。'
          )
        )
      })

      return h(
        'div',
        { className: 'ddj-grid' },
        h(Card, { title: '结论与证据库', subtitle: '结论、证据与可复现性 · 保存记录不等于科学结论成立', wide: true }, conclusionsBody),
        h(Card, { title: form.id ? '修改结论' : '登记候选结论', subtitle: 'POST /api/conclusions/upsert' }, formBody),
        h(Card, { title: '结论全流程审计', subtitle: 'GET /api/audit/conclusions' }, auditBody),
        h(Card, { title: '受控运行队列', subtitle: 'GET/POST /api/runs* · 运行成功 ≠ 科学验收', wide: true }, runsBody),
        h(Card, { title: '引用核验（只读摘要）', subtitle: 'GET /api/audit/citations · 发起核验请到「文献库」', wide: true }, citationsBody)
      )
    }

    MODULES.push({
      id: 'results',
      label: '结果',
      order: 40,
      View: function ResultsViewExport() {
        return h(ResultsView)
      }
    })


    /**
     * 文献模块（order 50）：文献表、检索日志、RIS 导出入口、引用核验摘要。
     *
     * 数据契约（已用 curl 验证）：
     *   GET  /api/literature/list -> { ok, entries:[ { title, authors, year, journal, doi, source, abstract?, body? } ] }
     *        说明：后端把 RIS 记录与 工程文件/kb/papers/*.md 合并；目前不返回 PMID 字段。
     *   GET  /api/export/ris      -> { status:'reserved', message }  预留接口，尚未实现真实导出。
     *   GET  /api/audit/citations -> { ok, passed, status, reference_count, coverage_issues,
     *                                  counts:{verified,conflict,not_found,needs_review,unavailable,pending},
     *                                  report_path, checked_at, stale, results:[ {title,doi,pmid,status,...} ] }
     *   POST /api/audit/citations -> { force:true } 提交受控核验运行（返回最新状态 + queued/existing）。
     *   GET  /api/kb/project      -> lib.risFiles / lib.searchLogs（绝对路径），供 /api/file/read 读取。
     *   GET  /api/file/read?path= -> { ok, path, content }（仅限工作区或全局库内文件，最多 20000 字符）
     *   /api/literature/search_log 不存在（404），检索日志走 /api/kb/project + /api/file/read。
     */

    const LITX_CITATION_TEXT = {
      verified: '通过',
      conflict: '冲突',
      not_found: '未找到',
      needs_review: '待审',
      unavailable: '来源不可用',
      pending: '待完成'
    }

    const LITX_CITATION_TONE = {
      verified: 'ok',
      conflict: 'warn',
      not_found: 'warn',
      needs_review: 'warn',
      unavailable: 'warn',
      pending: 'idle'
    }

    const LITX_ERROR_TEXT = {
      no_workspace: '未绑定工作区',
      citation_path_outside_project: '引用文件路径越界，已拒绝'
    }

    function litxMapError(error) {
      if (!error) return null
      const raw = String(error.message || error)
      return { message: LITX_ERROR_TEXT[raw] || raw, status: error.status }
    }

    function litxEnsureOk(result, fallback) {
      if (!result || result.ok === false) {
        const key = result && (result.message || result.error)
        throw new Error(String(key || fallback || '操作失败'))
      }
      return result
    }

    function litxAuthorsText(value) {
      if (Array.isArray(value)) return value.filter(Boolean).join(', ')
      return String(value || '')
    }

    function litxCitationTime(value) {
      if (!value) return ''
      const numeric = typeof value === 'number' ? value : Number(value)
      if (Number.isFinite(numeric) && numeric > 1000000000 && numeric < 10000000000000) {
        return fmtTime(numeric < 100000000000 ? numeric * 1000 : numeric)
      }
      return fmtTime(value)
    }

    function litxCitationChip(status) {
      return h(Chip, { tone: LITX_CITATION_TONE[status] || 'warn' }, LITX_CITATION_TEXT[status] || status || '未知')
    }

    function litxPreviewBlock(preview, onClose, hint) {
      if (!preview.path) return null
      return h(
        'div',
        { className: 'ddj-item', style: { marginTop: 12 } },
        h(
          'div',
          { className: 'ddj-row', style: { justifyContent: 'space-between' } },
          h('strong', null, '文件内容'),
          h(
            'div',
            { className: 'ddj-row' },
            h('span', { className: 'ddj-muted' }, short(preview.path, 72)),
            h(Btn, { variant: 'ghost', onClick: onClose }, '关闭')
          )
        ),
        preview.loading
          ? h(Spinner)
          : preview.error
            ? h(ErrorBox, { error: litxMapError(preview.error) })
            : h(
                'pre',
                {
                  style: {
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    margin: '8px 0 0',
                    fontFamily: 'inherit',
                    fontSize: 12,
                    maxHeight: 320,
                    overflow: 'auto'
                  }
                },
                preview.content || '（空文件）'
              ),
        hint ? h(Note, null, hint) : null
      )
    }

    function LiteratureView() {
      const literature = useApi('/api/literature/list')
      const project = useApi('/api/kb/project')
      const citations = useApi('/api/audit/citations')
      const risAction = useAction()
      const citationAction = useAction()

      const [query, setQuery] = useState('')
      const [selectedTitle, setSelectedTitle] = useState('')
      const [logPreview, setLogPreview] = useState({ path: '', loading: false, content: '', error: null })
      const [risPreview, setRisPreview] = useState({ path: '', loading: false, content: '', error: null })
      const [risResult, setRisResult] = useState(null)
      const [citationNotice, setCitationNotice] = useState('')

      const lib = project.data && project.data.lib ? project.data.lib : {}
      const risFiles = Array.isArray(lib.risFiles) ? lib.risFiles : []
      const searchLogs = Array.isArray(lib.searchLogs) ? lib.searchLogs : []
      const entries = (literature.data && literature.data.entries) || []

      // 引用核验逐条结果里可能带 PMID；按 DOI 关联到文献表（后端文献列表本身不返回 PMID）。
      const pmidByDoi = useMemo(() => {
        const map = {}
        const results = (citations.data && citations.data.results) || []
        for (const item of results) {
          const doi = String(item.doi || '').toLowerCase()
          if (doi && item.pmid) map[doi] = String(item.pmid)
        }
        return map
      }, [citations.data])

      const filtered = useMemo(() => {
        const text = query.trim().toLowerCase()
        if (!text) return entries
        return entries.filter((entry) =>
          [entry.title, litxAuthorsText(entry.authors), entry.year, entry.journal, entry.doi, entry.source, entry.pmid]
            .some((value) => String(value || '').toLowerCase().includes(text))
        )
      }, [entries, query])

      const selected = filtered.find((entry) => entry.title === selectedTitle) || filtered[0] || null
      const withDoi = entries.filter((entry) => entry.doi).length
      const withYear = entries.filter((entry) => entry.year).length

      function readFile(path, kind) {
        if (!path) return
        const setter = kind === 'log' ? setLogPreview : setRisPreview
        setter({ path: path, loading: true, content: '', error: null })
        ddjApi('/api/file/read?path=' + encodeURIComponent(path))
          .then((data) => {
            const checked = litxEnsureOk(data, '读取文件失败')
            setter({ path: path, loading: false, content: checked.content || '', error: null })
          })
          .catch((error) => setter({ path: path, loading: false, content: '', error: error }))
      }

      async function onRisExport() {
        setRisResult(null)
        const result = await risAction.run(async () => {
          const data = await ddjApi('/api/export/ris')
          return data || {}
        }, undefined)
        if (result) setRisResult(result)
      }

      async function onCitationVerify() {
        setCitationNotice('')
        const result = await citationAction.run(async () => {
          const data = await ddjApi('/api/audit/citations', { method: 'POST', body: { force: true } })
          return litxEnsureOk(data, '提交引用核验失败')
        }, undefined)
        if (result) {
          const queued = result.queued || (result.run && result.run.run_id)
          setCitationNotice(
            result.existing
              ? '该结论的引用核验运行已在队列/执行中，已复用现有运行。'
              : queued
                ? '已提交引用核验运行 ' + String(queued).slice(0, 8) + '…；完成后请刷新或到「结果」页查看逐条结果。'
                : '引用核验状态已刷新。'
          )
          citations.reload()
        }
      }

      const tableColumns = [
        {
          key: 'title',
          title: '标题',
          render: (entry) => h('div', { style: { maxWidth: 420 } }, entry.title || '未命名文献')
        },
        { key: 'authors', title: '作者', render: (entry) => short(litxAuthorsText(entry.authors) || '—', 60) },
        { key: 'year', title: '年份', render: (entry) => entry.year || '—' },
        { key: 'doi', title: 'DOI', render: (entry) => h('span', { className: 'ddj-muted' }, entry.doi || '—') },
        {
          key: 'pmid',
          title: 'PMID',
          render: (entry) => {
            const doi = String(entry.doi || '').toLowerCase()
            return (doi && pmidByDoi[doi]) || entry.pmid || '—'
          }
        },
        { key: 'source', title: '来源', render: (entry) => h('span', { className: 'ddj-muted' }, short(entry.source || '—', 48)) },
        {
          key: 'actions',
          title: '操作',
          render: (entry) =>
            h(Btn, { variant: 'ghost', onClick: () => setSelectedTitle(entry.title || '') }, selected && selected.title === entry.title ? '查看中' : '查看')
        }
      ]

      const listBody = h(
        'div',
        null,
        h(
          'div',
          { className: 'ddj-row' },
          h(Chip, null, '文献 ' + entries.length + ' 条'),
          h(Chip, null, '含 DOI ' + withDoi + ' 条'),
          h(Chip, null, '含年份 ' + withYear + ' 条'),
          h(Chip, null, 'RIS 文件 ' + risFiles.length + ' 个'),
          h(Chip, null, '检索日志 ' + searchLogs.length + ' 份'),
          h(Btn, { variant: 'ghost', onClick: literature.reload }, '刷新')
        ),
        h(
          'div',
          { className: 'ddj-row', style: { marginTop: 10 } },
          h(Input, {
            value: query,
            placeholder: '按标题 / 作者 / 年份 / DOI / 来源过滤',
            style: { flex: '1 1 260px' },
            onChange: (event) => setQuery(event.target.value)
          }),
          query ? h(Btn, { variant: 'ghost', onClick: () => setQuery('') }, '清除') : null,
          h('span', { className: 'ddj-muted' }, '命中 ' + filtered.length + ' 条')
        ),
        literature.error
          ? h(ErrorBox, { error: literature.error, onRetry: literature.reload })
          : !literature.data
            ? h(Spinner)
            : h(
                'div',
                { style: { marginTop: 10 } },
                h(Table, { columns: tableColumns, rows: filtered.slice(0, 120), empty: '暂无文献（后端合并 RIS 与 工程文件/kb/papers，不伪造数据）' }),
                filtered.length > 120 ? h(Note, null, '仅显示前 120 条，共 ' + filtered.length + ' 条；请用过滤框缩小范围。') : null,
                selected
                  ? h(
                      'div',
                      { className: 'ddj-item', style: { marginTop: 12 } },
                      h('div', { className: 'ddj-row' }, h('strong', null, selected.title || '未命名文献')),
                      h(
                        'div',
                        { className: 'ddj-muted', style: { marginTop: 4 } },
                        [
                          litxAuthorsText(selected.authors),
                          selected.year,
                          selected.journal,
                          selected.doi ? 'DOI ' + selected.doi : '',
                          selected.source
                        ]
                          .filter(Boolean)
                          .join(' · ')
                      ),
                      selected.abstract || selected.body
                        ? h(
                            'pre',
                            {
                              style: {
                                whiteSpace: 'pre-wrap',
                                wordBreak: 'break-word',
                                margin: '8px 0 0',
                                fontFamily: 'inherit',
                                fontSize: 12,
                                maxHeight: 260,
                                overflow: 'auto'
                              }
                            },
                            selected.abstract || selected.body
                          )
                        : h(Note, null, '该条目没有摘要正文。')
                    )
                  : null,
                h(
                  Note,
                  null,
                  '文献列表由 RIS 记录与知识库 papers 合并；PMID 优先取引用核验逐条结果（按 DOI 关联），列表接口本身不返回 PMID 时显示 —。'
                )
              )
      )

      const risBody = h(
        'div',
        null,
        h(
          'div',
          { className: 'ddj-row' },
          h(Btn, { onClick: onRisExport, disabled: risAction.busy }, risAction.busy ? '请求中…' : '调用 RIS 导出接口'),
          h(Btn, { variant: 'ghost', onClick: project.reload }, '刷新文件列表')
        ),
        risAction.error ? h(ErrorBox, { error: litxMapError(risAction.error) }) : null,
        risResult
          ? h(
              'div',
              { className: 'ddj-item', style: { marginTop: 10 } },
              h('div', { className: 'ddj-row' }, h(Chip, { tone: 'warn' }, 'status: ' + (risResult.status || 'unknown'))),
              h('p', { className: 'ddj-muted', style: { margin: '6px 0 0' } }, risResult.message || '接口未返回说明'),
              h(Note, { tone: 'warn' }, '该接口当前为预留状态（GET /api/export/ris），不会生成真实 RIS 文件，本页不伪造导出结果。')
            )
          : h(Note, null, '导出接口为预留实现；可用路径：直接预览项目内已有的 RIS 文件。'),
        h('h4', { style: { margin: '12px 0 6px' } }, '项目内 RIS 文件'),
        project.error
          ? h(ErrorBox, { error: project.error, onRetry: project.reload })
          : !project.data
            ? h(Spinner)
            : risFiles.length
              ? h(
                  'div',
                  { className: 'ddj-list' },
                  risFiles.slice(0, 30).map((file, position) =>
                    h(
                      'div',
                      { key: file.path || position, className: 'ddj-item' },
                      h('div', { className: 'ddj-row' }, h('strong', null, file.name || short(file.path || '', 60)), file.kind ? h(Chip, null, file.kind) : null),
                      h('div', { className: 'ddj-muted', style: { marginTop: 4 } }, short(file.path || '', 120)),
                      h(
                        'div',
                        { className: 'ddj-row', style: { marginTop: 6 } },
                        h(Btn, { variant: 'ghost', onClick: () => readFile(file.path, 'ris') }, '预览 RIS')
                      )
                    )
                  )
                )
              : h(Empty, null, '项目内未发现 .ris 文件（后端在 结果文件/ 与 工程文件/ 下递归查找）'),
        litxPreviewBlock(risPreview, () => setRisPreview({ path: '', loading: false, content: '', error: null }), 'RIS 预览同样经 /api/file/read，最多 20000 字符。')
      )

      const logBody = h(
        'div',
        null,
        project.error
          ? h(ErrorBox, { error: project.error, onRetry: project.reload })
          : !project.data
            ? h(Spinner)
            : searchLogs.length
              ? h(
                  'div',
                  { className: 'ddj-list' },
                  searchLogs.map((file, position) =>
                    h(
                      'div',
                      { key: file.path || position, className: 'ddj-item' },
                      h('div', { className: 'ddj-row' }, h('strong', null, file.name || short(file.path || '', 60)), file.kind ? h(Chip, null, file.kind) : null),
                      h('div', { className: 'ddj-muted', style: { marginTop: 4 } }, short(file.path || '', 120)),
                      h(
                        'div',
                        { className: 'ddj-row', style: { marginTop: 6 } },
                        h(Btn, { variant: 'ghost', onClick: () => readFile(file.path, 'log') }, '读取检索日志')
                      )
                    )
                  )
                )
              : h(
                  Empty,
                  null,
                  '未发现检索日志：后端在 结果文件/literature/ 下查找 search_log*.md（/api/literature/search_log 不存在，已确认 404）'
                ),
        litxPreviewBlock(logPreview, () => setLogPreview({ path: '', loading: false, content: '', error: null }), '检索日志是原始记录，不证明检索完备；发现与筛选数量需人工核对。')
      )

      const citationData = citations.data || null
      const citationBody = citations.error
        ? h(ErrorBox, { error: citations.error, onRetry: citations.reload })
        : !citations.data
          ? h(Spinner)
          : h(
              'div',
              null,
              (() => {
                const counts = citationData.counts || {}
                const referenceCount = Number(citationData.reference_count || 0)
                const verdict = citationData.passed
                  ? '✅ 全部引用通过双库核验'
                  : citationData.status === 'needs_references'
                    ? '尚未发现可核验引用'
                    : '⚠️ 核验未全部通过'
                const extra = [
                  citationData.stale ? '结果已过期，建议重新核验' : '',
                  citationData.status === 'pending' ? '后端正在核验或排队' : ''
                ]
                  .filter(Boolean)
                  .join(' · ')
                return h(
                  'div',
                  null,
                  h(
                    'div',
                    { className: 'ddj-row' },
                    h(Chip, null, '引用 ' + referenceCount),
                    h(Chip, { tone: (counts.verified || 0) === referenceCount && referenceCount > 0 ? 'ok' : undefined }, '通过 ' + (counts.verified || 0)),
                    h(Chip, { tone: (counts.conflict || 0) > 0 ? 'warn' : undefined }, '冲突 ' + (counts.conflict || 0)),
                    h(Chip, { tone: (counts.not_found || 0) > 0 ? 'warn' : undefined }, '未找到 ' + (counts.not_found || 0)),
                    h(Chip, { tone: (counts.needs_review || 0) > 0 ? 'warn' : undefined }, '待审 ' + (counts.needs_review || 0)),
                    h(Chip, { tone: (counts.unavailable || 0) > 0 ? 'warn' : undefined }, '来源不可用 ' + (counts.unavailable || 0)),
                    h(Chip, null, '待完成 ' + (counts.pending || 0))
                  ),
                  h('p', { style: { margin: '8px 0 0' } }, verdict + (extra ? ' · ' + extra : '')),
                  citationData.checked_at ? h('p', { className: 'ddj-muted', style: { margin: '4px 0 0' } }, '最近核验：' + litxCitationTime(citationData.checked_at)) : null,
                  citationData.report_path ? h('p', { className: 'ddj-muted', style: { margin: '4px 0 0' } }, '报告：' + citationData.report_path) : null,
                  referenceCount
                    ? h(
                        'div',
                        { className: 'ddj-row', style: { marginTop: 6 } },
                        ((citationData.results || []).slice(0, 8) || []).map((item, position) =>
                          h(
                            'span',
                            { key: item.id || position, className: 'ddj-row' },
                            litxCitationChip(item.status),
                            h('span', { className: 'ddj-muted' }, short(item.title || item.doi || item.id || '未命名引用', 42))
                          )
                        ),
                        (citationData.results || []).length > 8
                          ? h('span', { className: 'ddj-muted' }, '…共 ' + citationData.results.length + ' 条，详见「结果」页')
                          : null
                      )
                    : null,
                  (citationData.coverage_issues || []).length
                    ? h(
                        'div',
                        { style: { marginTop: 8 } },
                        h('p', { className: 'ddj-muted', style: { margin: '0 0 4px' } }, '解析覆盖问题：'),
                        h(
                          'div',
                          { className: 'ddj-row' },
                          citationData.coverage_issues.slice(0, 8).map((issue, position) =>
                            h(Chip, { key: position, tone: 'warn' }, (issue && (issue.path || issue.issue)) || String(issue))
                          )
                        )
                      )
                    : null,
                  h(
                    'div',
                    { className: 'ddj-row', style: { marginTop: 10 } },
                    h(Btn, { onClick: onCitationVerify, disabled: citationAction.busy }, citationAction.busy ? '提交中…' : '重新核验（PubMed × Crossref）'),
                    h(Btn, { variant: 'ghost', onClick: citations.reload }, '刷新摘要')
                  ),
                  citationAction.error ? h(ErrorBox, { error: litxMapError(citationAction.error) }) : null,
                  citationNotice ? h(Note, { tone: 'ok' }, '✓ ' + citationNotice) : null
                )
              })(),
              h(
                Note,
                { tone: 'warn' },
                '跨库通过 ≠ 论断成立：PubMed 与 Crossref 匹配只说明文献元数据一致，不证明研究论断正确。逐条核验结果、来源状态与报告路径见「结果」页。'
              )
            )

      return h(
        'div',
        { className: 'ddj-grid' },
        h(Card, { title: '文献表', subtitle: '由 RIS 与知识库 papers 合并（GET /api/literature/list）', wide: true }, listBody),
        h(Card, { title: 'RIS 导出', subtitle: 'GET /api/export/ris（预留接口）+ 项目内 RIS 文件预览' }, risBody),
        h(Card, { title: '检索日志', subtitle: '工程文件/kb 与 结果文件/literature 下的 search_log*.md' }, logBody),
        h(Card, { title: '引用核验摘要', subtitle: '入口：GET/POST /api/audit/citations · 详细逐条结果在「结果」页', wide: true }, citationBody)
      )
    }

    MODULES.push({
      id: 'literature',
      label: '文献',
      order: 50,
      View: function LiteratureViewExport() {
        return h(LiteratureView)
      }
    })


    /**
     * 知识库模块（order 60）：全局库 / 项目库分类浏览、检索、新增、摘要、备份、重建索引，
     * 以及交接班读取、写入与「标记已处理」。
     *
     * 数据契约（已用 curl 验证）：
     *   GET  /api/kb              -> { digest, index }            index 为 JSON 字符串（updated/entries）
     *   GET  /api/kb/project      -> { ok, project, lib }         lib 键：papers/data-dicts/sop/journals/
     *                                                             learnings/memory/lessons/audit/review/
     *                                                             risFiles/searchLogs
     *   GET  /api/kb/search       -> { entries }                  支持 q/type/scope
     *   POST /api/kb/add          -> { ok, path, scope }          type/scope 由后端归一
     *   POST /api/kb/backup       -> { ok, status }               status: backup | no-changes
     *   POST /api/kb/regenerate   -> { ok } | { ok:false, error, message }
     *   GET  /api/handoff         -> { ok, handoff:{ exists, path, meta, updated } }
     *   POST /api/handoff/write   -> { ok, path }                 body: { content }
     *   POST /api/handoff/clear   -> { ok }                       仅置 meta.processed=true，不删正文
     *   GET  /api/file/read       -> { ok, path, content }        path 必须是工作区或全局库内绝对路径
     */

    const KBX_GLOBAL_TYPES = [
      { value: '', label: '全部' },
      { value: 'paper', label: '文献' },
      { value: 'data-dict', label: '数据字典' },
      { value: 'sop', label: 'SOP' },
      { value: 'journal', label: '期刊' },
      { value: 'learning', label: '笔记' },
      { value: 'lesson', label: '教训' },
      { value: 'project_memory', label: '项目记忆' },
      { value: 'handoff_trace', label: '交接痕迹' },
      { value: 'audit', label: '审计' },
      { value: 'review', label: '审稿' }
    ]

    const KBX_PROJECT_CATEGORIES = [
      { key: 'papers', label: '文献' },
      { key: 'data-dicts', label: '数据字典' },
      { key: 'sop', label: 'SOP' },
      { key: 'journals', label: '期刊' },
      { key: 'learnings', label: '笔记' },
      { key: 'memory', label: '记忆' },
      { key: 'lessons', label: '教训' },
      { key: 'audit', label: '审计记录' },
      { key: 'review', label: '审稿意见' },
      { key: 'risFiles', label: 'RIS 文件' },
      { key: 'searchLogs', label: '检索日志' },
      { key: 'conclusions', label: '研究结论' }
    ]

    const KBX_ADD_TYPES = [
      { value: 'learning', label: '学习笔记（默认 learnings/）' },
      { value: 'lesson', label: '教训（可写全局 lessons/）' },
      { value: 'paper', label: '文献（papers/）' },
      { value: 'sop', label: 'SOP（sop/）' },
      { value: 'journal', label: '期刊（journals/）' },
      { value: 'data-dict', label: '数据字典（data-dicts/）' },
      { value: 'audit', label: '审计记录（仅项目库 audit_records）' },
      { value: 'review', label: '审稿意见（仅项目库 review_comments）' }
    ]

    const KBX_ERROR_TEXT = {
      no_workspace: '未绑定工作区，无法执行该操作',
      invalid_conclusion_store: '结论库数据格式异常',
      missing_name: '缺少名称字段'
    }

    const KBX_TYPE_TEXT = {
      paper: '文献',
      'data-dict': '数据字典',
      sop: 'SOP',
      journal: '期刊',
      learning: '笔记',
      lesson: '教训',
      project_memory: '项目记忆',
      handoff_trace: '交接痕迹',
      audit: '审计',
      review: '审稿'
    }

    function kbxMapError(error) {
      if (!error) return null
      const raw = String(error.message || error)
      return { message: KBX_ERROR_TEXT[raw] || raw, status: error.status }
    }

    function kbxEnsureOk(result, fallback) {
      if (!result || result.ok === false) {
        const key = result && (result.message || result.error)
        throw new Error(String(key || fallback || '操作失败'))
      }
      return result
    }

    function kbxParseIndex(raw) {
      if (!raw) return { updated: '', entries: [] }
      if (typeof raw === 'object') {
        return {
          updated: raw.updated || '',
          entries: Array.isArray(raw.entries) ? raw.entries : []
        }
      }
      try {
        const parsed = JSON.parse(raw)
        if (!parsed || typeof parsed !== 'object') return { updated: '', entries: [] }
        return {
          updated: parsed.updated || '',
          entries: Array.isArray(parsed.entries) ? parsed.entries : []
        }
      } catch {
        return { updated: '', entries: [] }
      }
    }

    function kbxTypeLabel(type) {
      return KBX_TYPE_TEXT[type] || type || '未分类'
    }

    function kbxNotice(text) {
      return text ? h(Note, { tone: 'ok' }, '✓ ' + text) : null
    }

    function kbxPreviewBlock(preview, onClose) {
      if (!preview.path) return null
      return h(
        'div',
        { className: 'ddj-item', style: { marginTop: 12 } },
        h(
          'div',
          { className: 'ddj-row', style: { justifyContent: 'space-between' } },
          h('strong', null, '文件预览'),
          h(
            'div',
            { className: 'ddj-row' },
            h('span', { className: 'ddj-muted' }, short(preview.path, 72)),
            h(Btn, { variant: 'ghost', onClick: onClose }, '关闭')
          )
        ),
        preview.loading
          ? h(Spinner)
          : preview.error
            ? h(ErrorBox, { error: preview.error })
            : h(
                'pre',
                {
                  style: {
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    margin: '8px 0 0',
                    fontFamily: 'inherit',
                    fontSize: 12,
                    maxHeight: 320,
                    overflow: 'auto'
                  }
                },
                preview.content || '（空文件）'
              ),
        h(Note, null, '预览由 /api/file/read 返回，超过 20000 字符会截断；工作区外路径会被后端拒绝。')
      )
    }

    function KbView({ initialScope, readOnly }) {
      // 2026-11-25 去冗余：左栏「全局知识库」只读（浏览 + 检索 + 预览），
      // 写入 / 备份 / 重建 / 写交接班 只在右栏「项目知识库」（initialScope='project'）出现。
      const writable = readOnly === false ? true : initialScope === 'project'
      const kb = useApi('/api/kb')
      const project = useApi('/api/kb/project')
      const handoff = useApi('/api/handoff')
      const pipeline = useApi('/api/pipeline/status')
      const addAction = useAction()
      const backupAction = useAction()
      const regenerateAction = useAction()
      const handoffWriteAction = useAction()
      const handoffClearAction = useAction()

      const [scope, setScope] = useState(initialScope === 'project' ? 'project' : 'global')
      const [typeFilter, setTypeFilter] = useState('')
      const [category, setCategory] = useState('papers')
      const [query, setQuery] = useState('')
      const [searchState, setSearchState] = useState({ loading: false, data: null, error: null, for: '' })
      const [preview, setPreview] = useState({ path: '', loading: false, content: '', error: null })
      const [addForm, setAddForm] = useState({ title: '', type: 'learning', scope: 'project', body: '' })
      const [addNotice, setAddNotice] = useState('')
      const [maintenanceNotice, setMaintenanceNotice] = useState('')
      const [handoffText, setHandoffText] = useState('')
      const [handoffNotice, setHandoffNotice] = useState('')
      const [handoffContent, setHandoffContent] = useState({ loading: false, content: '', error: null })

      const index = useMemo(() => kbxParseIndex(kb.data && kb.data.index), [kb.data])
      const allEntries = index.entries || []
      const globalEntries = useMemo(
        () => allEntries.filter((entry) => entry.scope !== 'project'),
        [allEntries]
      )
      const visibleGlobal = useMemo(() => {
        const list = typeFilter ? globalEntries.filter((entry) => entry.type === typeFilter) : globalEntries
        return list.slice().sort((a, b) => Number(b.mtime || 0) - Number(a.mtime || 0))
      }, [globalEntries, typeFilter])

      const lib = project.data && project.data.lib ? project.data.lib : null
      const projectName = (project.data && project.data.project) || ''
      const workspace = (pipeline.data && pipeline.data.workspace) || ''
      const handoffInfo = (handoff.data && handoff.data.handoff) || null
      const handoffPath = handoffInfo && handoffInfo.exists ? handoffInfo.path || '' : ''
      const handoffMeta = (handoffInfo && handoffInfo.meta) || {}

      useEffect(() => {
        if (!handoffPath) {
          setHandoffContent({ loading: false, content: '', error: null })
          return undefined
        }
        let alive = true
        setHandoffContent({ loading: true, content: '', error: null })
        ddjApi('/api/file/read?path=' + encodeURIComponent(handoffPath))
          .then((data) => {
            if (!alive) return
            const checked = kbxEnsureOk(data, '读取交接班正文失败')
            setHandoffContent({ loading: false, content: checked.content || '', error: null })
          })
          .catch((error) => {
            if (alive) setHandoffContent({ loading: false, content: '', error })
          })
        return () => {
          alive = false
        }
      }, [handoffPath])

      function readFile(path, label) {
        if (!path) return
        setPreview({ path: path, loading: true, content: '', error: null })
        ddjApi('/api/file/read?path=' + encodeURIComponent(path))
          .then((data) => {
            const checked = kbxEnsureOk(data, '读取' + (label || '文件') + '失败')
            setPreview({ path: path, loading: false, content: checked.content || '', error: null })
          })
          .catch((error) => setPreview({ path: path, loading: false, content: '', error }))
      }

      async function onSearch() {
        const text = query.trim()
        if (!text) {
          setSearchState({ loading: false, data: null, error: null, for: '' })
          return
        }
        setSearchState({ loading: true, data: null, error: null, for: text })
        try {
          const params = ['q=' + encodeURIComponent(text), 'scope=' + encodeURIComponent(scope)]
          if (typeFilter) params.push('type=' + encodeURIComponent(typeFilter))
          const data = await ddjApi('/api/kb/search?' + params.join('&'))
          // 后端 /api/kb/search 只返回 { entries }（无 ok 字段）：形状不对就明确报错，不当成"0 条结果"。
          if (!data || !Array.isArray(data.entries)) throw new Error('后端返回格式异常（缺少 entries 数组）')
          setSearchState({ loading: false, data: data, error: null, for: text })
        } catch (error) {
          setSearchState({ loading: false, data: null, error: error, for: text })
        }
      }

      function clearSearch() {
        setQuery('')
        setSearchState({ loading: false, data: null, error: null, for: '' })
      }

      async function onAdd() {
        setAddNotice('')
        const payload = {
          title: addForm.title,
          type: addForm.type,
          scope: addForm.scope,
          body: addForm.body,
          source: 'DSH 工作台'
        }
        const result = await addAction.run(async () => {
          const data = await ddjApi('/api/kb/add', { method: 'POST', body: payload })
          return kbxEnsureOk(data, '写入知识库失败')
        }, undefined)
        if (result) {
          const actualScope = result.scope === 'global' ? '全局' : '项目'
          setAddNotice('已写入：' + (result.path || '') + '（实际范围：' + actualScope + '）')
          setAddForm(Object.assign({}, addForm, { title: '', body: '' }))
          kb.reload()
          project.reload()
        }
      }

      async function onBackup() {
        setMaintenanceNotice('')
        const result = await backupAction.run(async () => {
          const data = await ddjApi('/api/kb/backup', { method: 'POST' })
          return kbxEnsureOk(data, '知识库备份失败')
        }, undefined)
        if (result) {
          setMaintenanceNotice(
            result.status === 'no-changes' ? '备份检查完成：知识库没有新变更需要提交' : '知识库已备份（全局库 git 提交完成）'
          )
        }
      }

      async function onRegenerate() {
        setMaintenanceNotice('')
        const result = await regenerateAction.run(async () => {
          const data = await ddjApi('/api/kb/regenerate', { method: 'POST' })
          return kbxEnsureOk(data, '重建知识库索引失败')
        }, undefined)
        if (result) {
          setMaintenanceNotice('知识库摘要已重建（_digest.md）')
          kb.reload()
        }
      }

      async function onHandoffWrite() {
        // 危险操作：后端会整篇覆盖 工程文件/交接班.md
        if (!window.confirm('写入交接班会整篇覆盖 工程文件/交接班.md（当前正文会被替换）。确定继续？')) return
        setHandoffNotice('')
        const result = await handoffWriteAction.run(async () => {
          const data = await ddjApi('/api/handoff/write', { method: 'POST', body: { content: handoffText } })
          return kbxEnsureOk(data, '写入交接班失败')
        }, undefined)
        if (result) {
          setHandoffNotice('交接班已写入（含管线快照与自动工作总结）：' + (result.path || ''))
          setHandoffText('')
          handoff.reload()
        }
      }

      async function onHandoffClear() {
        setHandoffNotice('')
        const result = await handoffClearAction.run(async () => {
          const data = await ddjApi('/api/handoff/clear', { method: 'POST' })
          if (!data || data.ok !== true) throw new Error('标记已处理失败：没有可标记的交接班记录')
          return data
        }, undefined)
        if (result) {
          setHandoffNotice('交接班已标记为已处理（只写入 meta.processed，不删除正文）')
          handoff.reload()
        }
      }

      function renderGlobalList() {
        if (!visibleGlobal.length) {
          return h(Empty, null, typeFilter ? '该分类下暂无全局条目' : '全局库暂无条目')
        }
        return h(
          'div',
          { className: 'ddj-list', style: { marginTop: 10 } },
          visibleGlobal.slice(0, 80).map((entry, position) =>
            h(
              'div',
              { key: entry.path || entry.title || position, className: 'ddj-item' },
              h(
                'div',
                { className: 'ddj-row' },
                h(Chip, null, kbxTypeLabel(entry.type)),
                h('strong', null, entry.title || '未命名条目'),
                h(Chip, { tone: 'ok' }, '全局')
              ),
              h(
                'div',
                { className: 'ddj-muted', style: { marginTop: 4 } },
                [
                  entry.source ? '来源：' + entry.source : '',
                  entry.tags && entry.tags.length ? '标签：' + entry.tags.slice(0, 4).join('、') : '',
                  entry.mtime ? fmtTime(entry.mtime) : ''
                ]
                  .filter(Boolean)
                  .join(' · ')
              ),
              entry.path
                ? h(
                    'div',
                    { className: 'ddj-row', style: { marginTop: 6 } },
                    h(Btn, { variant: 'ghost', onClick: () => readFile(entry.path, '条目') }, '预览文件')
                  )
                : null
            )
          ),
          visibleGlobal.length > 80 ? h(Note, null, '仅显示前 80 条，共 ' + visibleGlobal.length + ' 条；可用检索缩小范围。') : null
        )
      }

      function projectCategoryItems() {
        if (category === 'conclusions') {
          if (!workspace) return []
          return [
            {
              name: 'research_conclusions.md',
              path: workspace.replace(/\/+$/, '') + '/工程文件/kb/research_conclusions.md'
            }
          ]
        }
        if (!lib) return []
        const items = lib[category]
        return Array.isArray(items) ? items : []
      }

      function renderProjectList() {
        if (project.error) return h(ErrorBox, { error: project.error, onRetry: project.reload })
        if (!project.data) return h(Spinner)
        const items = projectCategoryItems()
        const categoryLabel = (
          KBX_PROJECT_CATEGORIES.find((item) => item.key === category) || { label: category }
        ).label
        return h(
          'div',
          { style: { marginTop: 10 } },
          h('p', { className: 'ddj-muted', style: { margin: '0 0 8px' } }, '项目：' + (projectName || '未绑定') + ' · 分类：' + categoryLabel + ' · ' + items.length + ' 项'),
          category === 'conclusions'
            ? h(Note, null, '研究结论索引由「结果」页的「同步结论库」生成（工程文件/kb/research_conclusions.md）；若从未同步过，预览会提示文件不存在。')
            : null,
          items.length
            ? h(
                'div',
                { className: 'ddj-list' },
                items.map((item, position) =>
                  h(
                    'div',
                    { key: item.path || item.name || position, className: 'ddj-item' },
                    h(
                      'div',
                      { className: 'ddj-row' },
                      h('strong', null, item.name || short(item.path || '', 60)),
                      item.kind ? h(Chip, null, item.kind) : null
                    ),
                    h('div', { className: 'ddj-muted', style: { marginTop: 4 } }, short(item.path || '', 120)),
                    item.path
                      ? h(
                          'div',
                          { className: 'ddj-row', style: { marginTop: 6 } },
                          h(Btn, { variant: 'ghost', onClick: () => readFile(item.path, categoryLabel) }, '预览文件')
                        )
                      : null
                  )
                )
              )
            : h(Empty, null, '该分类暂无条目')
        )
      }

      function renderSearchResults() {
        if (searchState.loading) return h(Spinner)
        if (searchState.error) return h(ErrorBox, { error: kbxMapError(searchState.error) })
        const entries = (searchState.data && searchState.data.entries) || []
        if (!entries.length) return h(Empty, null, '没有命中「' + searchState.for + '」的条目')
        return h(
          'div',
          { style: { marginTop: 10 } },
          h('p', { className: 'ddj-muted', style: { margin: '0 0 8px' } }, '检索「' + searchState.for + '」命中 ' + entries.length + ' 条（后端 /api/kb/search）'),
          h(
            'div',
            { className: 'ddj-list' },
            entries.slice(0, 80).map((entry, position) =>
              h(
                'div',
                { key: entry.path || entry.title || position, className: 'ddj-item' },
                h(
                  'div',
                  { className: 'ddj-row' },
                  h(Chip, null, kbxTypeLabel(entry.type)),
                  h('strong', null, entry.title || '未命名条目'),
                  entry.scope === 'global' ? h(Chip, { tone: 'ok' }, '全局') : h(Chip, null, entry.project || '项目')
                ),
                h(
                  'div',
                  { className: 'ddj-muted', style: { marginTop: 4 } },
                  [entry.source, entry.doi ? 'DOI ' + entry.doi : '', entry.path ? short(entry.path, 100) : '']
                    .filter(Boolean)
                    .join(' · ')
                ),
                entry.path
                  ? h(
                      'div',
                      { className: 'ddj-row', style: { marginTop: 6 } },
                      h(Btn, { variant: 'ghost', onClick: () => readFile(entry.path, '检索结果') }, '预览文件')
                    )
                  : null
              )
            )
          )
        )
      }

      const browseBody = h(
        'div',
        null,
        h(
          'div',
          { className: 'ddj-row' },
          h(Btn, { variant: scope === 'global' ? 'primary' : undefined, onClick: () => setScope('global') }, '全局库'),
          h(Btn, { variant: scope === 'project' ? 'primary' : undefined, onClick: () => setScope('project') }, '项目库'),
          h(
            'span',
            { className: 'ddj-muted' },
            scope === 'global' ? '全局条目 ' + globalEntries.length + ' 条' : '项目：' + (projectName || '未绑定')
          ),
          h(Btn, { variant: 'ghost', onClick: () => (scope === 'global' ? kb.reload() : project.reload()) }, '刷新')
        ),
        h(
          'div',
          { className: 'ddj-row', style: { marginTop: 8 } },
          h(Input, {
            value: query,
            placeholder: '搜索知识库（标题 / 标签 / 来源）',
            style: { flex: '1 1 240px' },
            onChange: (event) => setQuery(event.target.value),
            onKeyDown: (event) => {
              if (event.key === 'Enter') onSearch()
            }
          }),
          h(Btn, { onClick: onSearch, disabled: searchState.loading }, searchState.loading ? '检索中…' : '检索'),
          searchState.data ? h(Btn, { variant: 'ghost', onClick: clearSearch }, '清除检索') : null
        ),
        h(
          'div',
          { className: 'ddj-row', style: { marginTop: 10 } },
          (scope === 'global' ? KBX_GLOBAL_TYPES : KBX_PROJECT_CATEGORIES).map((item) => {
            const value = scope === 'global' ? item.value : item.key
            const active = scope === 'global' ? typeFilter === item.value : category === item.key
            return h(
              Btn,
              {
                key: value || 'all',
                variant: active ? 'primary' : 'ghost',
                onClick: () => {
                  if (scope === 'global') {
                    setTypeFilter(item.value)
                  } else {
                    setCategory(item.key)
                  }
                  if (searchState.data) clearSearch()
                }
              },
              item.label
            )
          })
        ),
        searchState.data || searchState.loading
          ? renderSearchResults()
          : scope === 'global'
            ? renderGlobalList()
            : renderProjectList(),
        kbxPreviewBlock(preview, () => setPreview({ path: '', loading: false, content: '', error: null }))
      )

      const addBody = h(
        'div',
        null,
        h(
          Field,
          { label: '标题', hint: '留空时后端记为「未命名笔记」' },
          h(Input, {
            value: addForm.title,
            placeholder: '条目标题',
            onChange: (event) => setAddForm(Object.assign({}, addForm, { title: event.target.value }))
          })
        ),
        h(
          Field,
          { label: '类型' },
          h(Select, {
            value: addForm.type,
            options: KBX_ADD_TYPES,
            onChange: (event) => setAddForm(Object.assign({}, addForm, { type: event.target.value }))
          })
        ),
        h(
          Field,
          { label: '写入范围', hint: '全局库只接受「教训 lesson」与扩展工具类写入；其它类型会被后端归入项目库' },
          h(Select, {
            value: addForm.scope,
            options: [
              { value: 'project', label: '项目库（工程文件/kb）' },
              { value: 'global', label: '全局库（~/ddj/kb）' }
            ],
            onChange: (event) => setAddForm(Object.assign({}, addForm, { scope: event.target.value }))
          })
        ),
        h(
          Field,
          { label: '正文' },
          h(Textarea, {
            value: addForm.body,
            rows: 5,
            placeholder: 'Markdown 正文；写入后自动重建知识库摘要',
            onChange: (event) => setAddForm(Object.assign({}, addForm, { body: event.target.value }))
          })
        ),
        h(
          'div',
          { className: 'ddj-row', style: { marginTop: 10 } },
          h(Btn, { variant: 'primary', onClick: onAdd, disabled: addAction.busy }, addAction.busy ? '写入中…' : '写入知识库')
        ),
        addAction.error ? h(ErrorBox, { error: kbxMapError(addAction.error) }) : null,
        kbxNotice(addNotice),
        h(Note, null, '新增只在本地写入 Markdown 并更新索引；知识库条目是工作记忆，不是已核验的科学结论。')
      )

      const maintenanceBody = h(
        'div',
        null,
        h(
          'div',
          { className: 'ddj-row' },
          h(Btn, { onClick: onBackup, disabled: backupAction.busy }, backupAction.busy ? '备份中…' : '备份知识库'),
          h(Btn, { onClick: onRegenerate, disabled: regenerateAction.busy }, regenerateAction.busy ? '重建中…' : '重建索引与摘要')
        ),
        backupAction.error ? h(ErrorBox, { error: kbxMapError(backupAction.error) }) : null,
        regenerateAction.error ? h(ErrorBox, { error: kbxMapError(regenerateAction.error) }) : null,
        kbxNotice(maintenanceNotice),
        h(Note, null, '备份 = 对 ~/ddj/kb 做 git 提交；重建索引 = 重写 _digest.md。两者都不会删除条目正文。')
      )

      const digestBody = h(
        'div',
        null,
        kb.error
          ? h(ErrorBox, { error: kb.error, onRetry: kb.reload })
          : !kb.data
            ? h(Spinner)
            : h(
                'div',
                null,
                h(
                  'div',
                  { className: 'ddj-row', style: { marginBottom: 8 } },
                  h(Chip, null, '索引更新：' + (index.updated || '未知')),
                  h(Chip, null, '索引条目 ' + allEntries.length + ' 条')
                ),
                h(
                  'pre',
                  {
                    style: {
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                      margin: 0,
                      fontFamily: 'inherit',
                      fontSize: 12,
                      maxHeight: 380,
                      overflow: 'auto'
                    }
                  },
                  kb.data.digest || '暂无摘要（可点击「重建索引与摘要」）'
                )
              ),
        h(Note, null, '摘要由后端按全局库 + 当前项目库 + 交接痕迹生成，只读展示；阅读顺序：先全局库 → 再交接班 → 最后项目库。')
      )

      const handoffCardBody = handoff.error
        ? h(ErrorBox, { error: handoff.error, onRetry: handoff.reload })
        : !handoff.data
          ? h(Spinner)
          : !handoffInfo || !handoffInfo.exists
            ? h(
                'div',
                null,
                h(Empty, null, '当前项目没有交接班记录'),
                h(Note, null, '写入交接班会生成 工程文件/交接班.md（含管线快照、自动工作总结与审计状态），供下一位接手者阅读。')
              )
            : h(
                'div',
                null,
                h(KV, {
                  items: [
                    { label: '记录文件', value: handoffInfo.path || '' },
                    { label: '最近交接', value: handoffMeta.lastHandoffAt || handoffInfo.updated || '未记录' },
                    { label: '交接次数', value: String(handoffMeta.handoffCount || 0) },
                    {
                      label: '处理状态',
                      value: handoffMeta.processed
                        ? '已标记处理' + (handoffMeta.processedAt ? '（' + handoffMeta.processedAt + '）' : '')
                        : '待处理'
                    },
                    { label: '场景', value: handoffMeta.scenario || '未记录' },
                    { label: '当前步骤', value: handoffMeta.currentStep || '未记录' },
                    { label: '下一步', value: handoffMeta.nextStep || '未记录' },
                    {
                      label: '缺失产物',
                      value:
                        handoffMeta.missingArtifacts && handoffMeta.missingArtifacts.length
                          ? handoffMeta.missingArtifacts.join('、')
                          : '无'
                    },
                    { label: '最近摘要', value: handoffMeta.lastHandoffContent || '未记录' }
                  ]
                }),
                handoffMeta.plan && handoffMeta.plan.length
                  ? h(
                      'div',
                      { className: 'ddj-row', style: { marginTop: 10 } },
                      handoffMeta.plan.map((step, position) =>
                        h(Chip, { key: position, tone: step.status === 'done' ? 'ok' : step.status === 'stale' ? 'warn' : undefined }, step.label + '：' + (step.status || '?'))
                      )
                    )
                  : null,
                handoffMeta.upcoming && handoffMeta.upcoming.length
                  ? h('p', { className: 'ddj-muted', style: { margin: '8px 0 0' } }, '后续步骤：' + handoffMeta.upcoming.join('、'))
                  : null,
                h('h4', { style: { margin: '14px 0 6px' } }, '交接班正文'),
                handoffContent.loading
                  ? h(Spinner)
                  : handoffContent.error
                    ? h(ErrorBox, { error: kbxMapError(handoffContent.error) })
                    : h(
                        'pre',
                        {
                          style: {
                            whiteSpace: 'pre-wrap',
                            wordBreak: 'break-word',
                            margin: 0,
                            fontFamily: 'inherit',
                            fontSize: 12,
                            maxHeight: 360,
                            overflow: 'auto'
                          }
                        },
                        handoffContent.content || '（正文为空）'
                      ),
                h(
                  'div',
                  { className: 'ddj-row', style: { marginTop: 10 } },
                  h(Btn, { onClick: handoff.reload }, '刷新交接班'),
                  writable
                    ? h(
                        Btn,
                        { onClick: onHandoffClear, disabled: handoffClearAction.busy || handoffMeta.processed === true },
                        handoffClearAction.busy ? '标记中…' : handoffMeta.processed ? '已标记处理' : '标记已处理'
                      )
                    : null
                ),
                handoffClearAction.error ? h(ErrorBox, { error: kbxMapError(handoffClearAction.error) }) : null,
                h(Note, null, '「标记已处理」只更新文件头 meta.processed，不删除交接内容；接手者仍可阅读。')
              )

      const handoffWriteBody = h(
        'div',
        { style: { marginTop: 12 } },
        h(
          Field,
          { label: '本次交接说明', hint: '进展 / 待办 / 遗留问题；留空时后端写入「以管线状态快照为准」' },
          h(Textarea, {
            value: handoffText,
            rows: 4,
            placeholder: '例：已完成文献检索与筛选，纳入 12 篇；下一步做 Meta 分析……',
            onChange: (event) => setHandoffText(event.target.value)
          })
        ),
        h(
          'div',
          { className: 'ddj-row' },
          h(Btn, { variant: 'primary', onClick: onHandoffWrite, disabled: handoffWriteAction.busy }, handoffWriteAction.busy ? '写入中…' : '写入交接班')
        ),
        handoffWriteAction.error ? h(ErrorBox, { error: kbxMapError(handoffWriteAction.error) }) : null,
        kbxNotice(handoffNotice)
      )

      return h(
        'div',
        { className: 'ddj-grid' },
        h(Card, { title: '知识库', subtitle: '全局库 ~/ddj/kb 与项目库 工程文件/kb · 分类浏览、检索与文件预览', wide: true }, browseBody),
        writable
          ? h(Card, { title: '写入知识库', subtitle: 'POST /api/kb/add' }, addBody)
          : h(Note, null, '全局知识库为只读视图：写入 / 备份 / 重建 / 写交接班请到右栏「项目知识库」。'),
        writable ? h(Card, { title: '维护', subtitle: '备份与摘要重建' }, maintenanceBody) : null,
        h(Card, { title: '知识库摘要', subtitle: 'GET /api/kb 返回的 digest 字段（跨窗口记忆）', wide: true }, digestBody),
        h(
          Card,
          { title: writable ? '交接班' : '交接班（只读）', subtitle: writable ? '读取 / 写入 / 标记已处理（GET + POST /api/handoff*）' : '读取与处理状态（只读；写入在右栏「项目知识库」）', wide: true },
          handoffCardBody,
          writable ? handoffWriteBody : null
        )
      )
    }

    MODULES.push({
      id: 'kb',
      label: '知识库',
      order: 60,
      View: function KbViewExport(props) {
        return h(KbView, { initialScope: props && props.initialScope })
      }
    })


    /**
     * 绘图模块：Python/R 绘图栈体检、CSV 出图、历史图库、图片审计与统计报告。
     * 对标扩展 main.js 的 renderPlot；接口：/api/plot/check|generate|list|figures|img、/api/audit/figures、/api/stats/report。
     */

    const PLOT_FORM_DEFAULT = {
      csv: '',
      type: 'scatter',
      x: '',
      y: '',
      group: '',
      title: '',
      name: 'figure',
      format: 'png',
      style: 'nature',
      palette: 'viridis',
      width: '3.5',
      height: '2.6',
      dpi: '300',
    }

    const PLOT_TYPE_META = [
      { value: 'scatter', label: '散点 + 趋势', hint: '散点 + 线性趋势线；需要 x、y 列。' },
      { value: 'line', label: '折线图', hint: '折线图；x、y 必填，分组列可选。' },
      { value: 'hist', label: '直方图', hint: '直方图；仅需 y 列（或 x 列）。' },
      { value: 'box', label: '箱线图 + 显著性', hint: '箱线图 + Mann-Whitney 显著性标注；需要 y 与分组列。' },
      { value: 'bar', label: '均值 ± SD 柱状图', hint: '均值 ± SD 柱状图；需要 x、y 列，分组列可选。' },
      { value: 'volcano', label: '火山图', hint: '火山图；x = log2FC、y = pvalue，阈值 |FC| > 1、p < 0.05。' },
    ]

    function plotTypeMeta(type) {
      return PLOT_TYPE_META.find((item) => item.value === type) || PLOT_TYPE_META[0]
    }

    function plotImageMime(name) {
      const value = String(name || '').toLowerCase()
      if (/\.png$/.test(value)) return 'image/png'
      if (/\.jpe?g$/.test(value)) return 'image/jpeg'
      if (/\.webp$/.test(value)) return 'image/webp'
      if (/\.gif$/.test(value)) return 'image/gif'
      return ''
    }

    /* 解析 ddj_plot_check.py 文本：状态 + Python/R 包数量 + 缺失包。 */
    function plotParseCheckText(text) {
      const lines = String(text || '').split(/\r?\n/)
      const result = { status: '', python: { ok: 0, total: 0 }, r: { ok: 0, total: 0 }, missing: [] }
      const header = /体检\s*\[([A-Za-z]+)\]/.exec(String(text || ''))
      if (header) result.status = header[1]
      let section = ''
      for (const line of lines) {
        const trimmed = line.trim()
        if (/^\[Python\]/.test(trimmed)) {
          section = 'python'
          continue
        }
        if (/^\[R\]/.test(trimmed)) {
          section = 'r'
          continue
        }
        const matched = /^\[\s*(OK|DOWN|FAIL|MISSING)\s*\]\s*([^:]+):\s*(.+)$/.exec(trimmed)
        if (!matched || !section) continue
        const bucket = result[section]
        bucket.total += 1
        if (matched[1] === 'OK') bucket.ok += 1
        else result.missing.push(matched[2].trim())
      }
      return result
    }


    MODULES.push({
      id: 'plots',
      label: '绘图',
      order: 70,
      View: function PlotsView() {
        const figures = useApi('/api/plot/figures')
        const samples = useApi('/api/plot/list')
        const [form, setForm] = useState(PLOT_FORM_DEFAULT)
        const [checkResult, setCheckResult] = useState(null)
        const [withSamples, setWithSamples] = useState(false)
        const [generateResult, setGenerateResult] = useState(null)
        const [auditResult, setAuditResult] = useState(null)
        const [statsResult, setStatsResult] = useState(null)
        const [aiConfirm, setAiConfirm] = useState(false)
        const [preview, setPreview] = useState(null)
        const checkAction = useAction()
        const generateAction = useAction()
        const auditAction = useAction()
        const statsAction = useAction()
        const sampleAction = useAction()

        function setField(key, value) {
          setForm((prev) => Object.assign({}, prev, { [key]: value }))
        }

        async function runCheck() {
          const result = await checkAction.run(() => ddjApi('/api/plot/check', { method: 'POST', body: {} }), '')
          if (result) setCheckResult(result)
        }

        async function renderSamples() {
          const result = await sampleAction.run(() => ddjApi('/api/plot/check', { method: 'POST', body: { render: true } }), '')
          if (result) {
            setCheckResult(result)
            samples.reload()
          }
        }

        async function runGenerate() {
          const result = await generateAction.run(() => ddjApi('/api/plot/generate', { method: 'POST', body: form }), '')
          if (result) {
            setGenerateResult(result)
            if (result.ok) figures.reload()
          }
        }

        async function runAudit(withAi) {
          setAiConfirm(false)
          const path = withAi ? '/api/audit/figures?ai=1' : '/api/audit/figures'
          const result = await auditAction.run(() => ddjApi(path), '')
          if (result) setAuditResult(result)
        }

        async function runStats() {
          const result = await statsAction.run(() => ddjApi('/api/stats/report', { method: 'POST', body: {} }), '')
          if (result) setStatsResult(result)
        }

        function openFigure(file) {
          if (file.thumb) {
            setPreview({ name: file.name, src: file.thumb, path: file.path, note: '缩略图预览（后端生成）；原图保存在项目 结果文件/figures/。' })
          } else {
            setPreview({
              name: file.name,
              path: file.path,
              note: /pdf|svg/i.test(file.ext || '') ? 'PDF / SVG 无法在面板内预览，请用本地查看器打开原文件。' : '预览不可用（缺少缩略图）。',
            })
          }
        }

        async function openSample(name) {
          setPreview({ name, note: '读取中…', src: '' })
          try {
            const data = await ddjApi('/api/plot/img?name=' + encodeURIComponent(name))
            if (data && data.ok && data.base64) {
              const mime = plotImageMime(name)
              if (mime) setPreview({ name, src: 'data:' + mime + ';base64,' + data.base64, note: '内置样例图（/tmp/ddj_plot_samples）。' })
              else setPreview({ name, note: '该格式无法在面板内预览。' })
            } else {
              setPreview({ name, note: (data && (data.error || data.message)) || '读取样例图失败。' })
            }
          } catch (error) {
            setPreview({ name, note: '读取样例图失败：' + String((error && error.message) || error) })
          }
        }

        const checkSummary = checkResult && checkResult.text ? plotParseCheckText(checkResult.text) : null
        const figureFiles = (figures.data && figures.data.files) || []
        const sampleFiles = (samples.data && samples.data.files) || []
        const typeMeta = plotTypeMeta(form.type)

        const figureGrid = (files, onOpen) =>
          files.length
            ? h(
                'div',
                { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 10, marginTop: 10 } },
                files.map((file) =>
                  h(
                    'button',
                    {
                      key: file.path || file.name,
                      type: 'button',
                      onClick: () => onOpen(file),
                      title: file.path || file.name,
                      style: {
                        display: 'block',
                        textAlign: 'left',
                        padding: 8,
                        border: '1px solid var(--dsw-alias-border-l1)',
                        borderRadius: 10,
                        background: 'var(--dsw-alias-bg-layer-2)',
                        color: 'var(--dsw-alias-label-primary)',
                        font: 'inherit',
                        cursor: 'pointer',
                      },
                    },
                    file.thumb
                      ? h('img', {
                          src: file.thumb,
                          alt: file.name,
                          style: { width: '100%', height: 96, objectFit: 'contain', borderRadius: 6, background: 'var(--dsw-alias-bg-base)' },
                        })
                      : h('div', { className: 'ddj-muted', style: { height: 96, display: 'flex', alignItems: 'center', justifyContent: 'center' } }, file.ext || '图'),
                    h('div', { style: { marginTop: 6, fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, file.name),
                  ),
                ),
              )
            : h(Empty, null, '暂无历史图 — 生成的图片会自动存入 结果文件/figures/')

        return h(
          'div',
          { className: 'ddj-grid' },
          h(
            Card,
            {
              title: '绘图栈体检',
              subtitle: '体检 Python 8 包 + R 16 包版本与整套出图栈（ddj-plot-check）。',
              wide: true,
              // 2026-11-25：两个按钮都 POST /api/plot/check，合并为一个（可选勾选顺带渲染样例）
              actions: h(
                'div',
                { className: 'ddj-card-actions' },
                h('label', { className: 'ddj-muted', style: { display: 'inline-flex', alignItems: 'center', gap: 4, marginRight: 6, cursor: 'pointer' }, title: '勾选后同时在内置样例目录渲染示例图（1–2 分钟）' },
                  h('input', { type: 'checkbox', checked: !!withSamples, onChange: (event) => setWithSamples(event.target.checked) }),
                  '含样例渲染',
                ),
                h(Btn, { onClick: () => (withSamples ? renderSamples() : runCheck()), disabled: checkAction.busy || sampleAction.busy }, checkAction.busy || sampleAction.busy ? '体检中…' : withSamples ? '体检并渲染样例' : '体检绘图栈'),
              ),
            },
            checkResult
              ? h(
                  'div',
                  null,
                  h(
                    'div',
                    { className: 'ddj-row' },
                    h(Chip, { tone: checkResult.ok ? 'ok' : 'warn' }, '状态 ' + (checkSummary && checkSummary.status ? checkSummary.status : checkResult.ok ? 'OK' : 'DOWN')),
                    checkResult.code !== undefined ? h(Chip, null, '退出码 ' + checkResult.code) : null,
                    checkSummary ? h(Chip, { tone: checkSummary.python.ok === checkSummary.python.total ? 'ok' : 'warn' }, 'Python ' + checkSummary.python.ok + '/' + checkSummary.python.total) : null,
                    checkSummary ? h(Chip, { tone: checkSummary.r.ok === checkSummary.r.total ? 'ok' : 'warn' }, 'R ' + checkSummary.r.ok + '/' + checkSummary.r.total) : null,
                  ),
                  checkSummary && checkSummary.missing.length ? h(Note, { tone: 'warn' }, '缺失包：' + checkSummary.missing.join('、')) : null,
                  h(
                    'details',
                    { style: { marginTop: 8 } },
                    h('summary', { className: 'ddj-muted' }, '原始体检输出'),
                    h(
                      'pre',
                      {
                        style: {
                          margin: '8px 0 0',
                          padding: '10px 12px',
                          maxHeight: 260,
                          overflow: 'auto',
                          whiteSpace: 'pre-wrap',
                          wordBreak: 'break-word',
                          fontSize: 12,
                          border: '1px solid var(--dsw-alias-border-l1)',
                          borderRadius: 8,
                          background: 'var(--dsw-alias-bg-base)',
                        },
                      },
                      String(checkResult.text || checkResult.error || ''),
                    ),
                  ),
                )
              : h('p', { className: 'ddj-muted' }, '尚未体检 — 点击“体检绘图栈”读取本机 Python / R 绘图依赖。'),
            checkAction.error ? h(ErrorBox, { error: checkAction.error }) : null,
            sampleAction.error ? h(ErrorBox, { error: sampleAction.error }) : null,
          ),
          h(
            Card,
            {
              title: '数据出图',
              subtitle: 'CSV → 期刊风格图片，默认 300 DPI；生成结果存入项目 结果文件/figures/。',
              wide: true,
            },
            h(
              'div',
              { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0 14px' } },
              h(
                Field,
                { label: 'CSV 路径', hint: '须为真实存在的绝对路径（后端不会展开 ~）' },
                h(Input, { value: form.csv, placeholder: '/path/to/data.csv', onChange: (event) => setField('csv', event.target.value) }),
              ),
              h(
                Field,
                { label: '图类型' },
                h(Select, {
                  value: form.type,
                  options: PLOT_TYPE_META.map((item) => ({ value: item.value, label: item.label })),
                  onChange: (event) => setField('type', event.target.value),
                }),
              ),
              h(Field, { label: 'X 列', hint: typeMeta.value === 'volcano' ? '火山图填 log2FC 列' : '列名与 CSV 表头一致' }, h(Input, { value: form.x, onChange: (event) => setField('x', event.target.value) })),
              h(Field, { label: 'Y 列', hint: typeMeta.value === 'volcano' ? '火山图填 pvalue 列' : '列名与 CSV 表头一致' }, h(Input, { value: form.y, onChange: (event) => setField('y', event.target.value) })),
              h(Field, { label: '分组列', hint: '可选；box 必填' }, h(Input, { value: form.group, onChange: (event) => setField('group', event.target.value) })),
              h(Field, { label: '标题' }, h(Input, { value: form.title, onChange: (event) => setField('title', event.target.value) })),
              h(Field, { label: '文件名', hint: '不含扩展名，非法字符会被替换' }, h(Input, { value: form.name, onChange: (event) => setField('name', event.target.value) })),
              h(
                Field,
                { label: '格式' },
                h(Select, { value: form.format, options: ['png', 'pdf', 'svg'], onChange: (event) => setField('format', event.target.value) }),
              ),
              h(
                Field,
                { label: '期刊样式' },
                h(Select, {
                  value: form.style,
                  options: ['nature', 'science', 'ieee', 'grid', 'retina', 'default'],
                  onChange: (event) => setField('style', event.target.value),
                }),
              ),
              h(
                Field,
                { label: '配色' },
                h(Select, {
                  value: form.palette,
                  options: [
                    { value: 'viridis', label: 'viridis' },
                    { value: 'colorblind', label: '色盲友好（colorblind）' },
                    { value: 'default', label: 'default' },
                  ],
                  onChange: (event) => setField('palette', event.target.value),
                }),
              ),
              h(
                Field,
                { label: '尺寸', hint: '单栏 3.5×2.6 in；双栏 7×4.5 in' },
                h(
                  'div',
                  { className: 'ddj-row' },
                  h(Btn, { variant: form.width === '3.5' ? 'primary' : 'ghost', onClick: () => { setField('width', '3.5'); setField('height', '2.6') } }, '单栏 3.5in'),
                  h(Btn, { variant: form.width === '7' ? 'primary' : 'ghost', onClick: () => { setField('width', '7'); setField('height', '4.5') } }, '双栏 7in'),
                ),
              ),
              h(Field, { label: 'DPI', hint: '默认 300' }, h(Input, { type: 'number', value: form.dpi, onChange: (event) => setField('dpi', event.target.value) })),
            ),
            h('p', { className: 'ddj-muted', style: { marginTop: 8 } }, typeMeta.hint),
            h(
              'div',
              { className: 'ddj-row', style: { marginTop: 10 } },
              h(Btn, { variant: 'primary', onClick: runGenerate, disabled: generateAction.busy || !form.csv.trim() }, generateAction.busy ? '生成中…' : '生成图片（存至 结果文件/figures/）'),
              h('span', { className: 'ddj-muted' }, 'X/Y 列名需与 CSV 表头一致；成功 != 科学正确，图注与统计仍需人工核验。'),
            ),
            generateResult
              ? h(
                  'div',
                  { style: { marginTop: 10 } },
                  generateResult.ok
                    ? h(Note, null, '生成成功：' + (generateResult.path || '') + '（历史图库已刷新）')
                    : h(Note, { tone: 'warn' }, '生成失败：' + (generateResult.msg || generateResult.error || '未知原因')),
                )
              : null,
            generateAction.error ? h(ErrorBox, { error: generateAction.error }) : null,
          ),
          h(
            Card,
            {
              title: '历史图库',
              subtitle: '扫描项目 结果文件/figures/；PNG / JPEG / WebP 有缩略图，PDF / SVG 需本地查看器。',
              wide: true,
              actions: h(Btn, { variant: 'ghost', onClick: figures.reload, disabled: figures.loading }, figures.loading ? '刷新中…' : '刷新图库'),
            },
            figures.error ? h(ErrorBox, { error: figures.error, onRetry: figures.reload }) : figureGrid(figureFiles, openFigure),
          ),
          preview
            ? h(
                Card,
                {
                  title: '图片预览' + (preview.name ? '：' + preview.name : ''),
                  wide: true,
                  actions: h(Btn, { variant: 'ghost', onClick: () => setPreview(null) }, '关闭预览'),
                },
                preview.src
                  ? h('img', {
                      src: preview.src,
                      alt: preview.name || '预览',
                      style: { maxWidth: '100%', maxHeight: 520, display: 'block', margin: '0 auto', borderRadius: 8 },
                    })
                  : null,
                h('p', { className: 'ddj-muted', style: { marginTop: 8 } }, preview.note || ''),
                h('p', { className: 'ddj-muted', style: { marginTop: 4, fontSize: 12, wordBreak: 'break-all' } }, preview.path || ''),
              )
            : null,
          h(
            Card,
            {
              title: '图片审计',
              subtitle: 'PIL 启发式 + 数据源一致性；AI 语义审计默认不发起，需显式授权。',
              wide: true,
              actions: h(
                'div',
                { className: 'ddj-card-actions' },
                h(Btn, { onClick: () => runAudit(false), disabled: auditAction.busy }, auditAction.busy ? '审计中…' : '本地审计'),
                h(Btn, { variant: 'ghost', onClick: () => setAiConfirm(true), disabled: auditAction.busy || aiConfirm }, 'AI 语义审计（显式授权）'),
              ),
            },
            h(
              Note,
              { tone: 'warn' },
              '图片审计 ≠ 科学正确：算法只能发现空白、纯色、模糊、贴边裁切、图片被替换或数据源缺失等工程问题，不能证明图表统计方法、图注与结论正确。AI 语义审计会调用线上视觉模型并产生费用，默认不发起，单批最多 30 张。',
            ),
            aiConfirm
              ? h(
                  'div',
                  { className: 'ddj-item', style: { marginTop: 10 } },
                  h(Note, { tone: 'warn' }, '确认仅为本次审计显式授权 AI 语义检查（会调用线上视觉模型）；审计结果同样不等于科学验收。'),
                  h(
                    'div',
                    { className: 'ddj-row', style: { marginTop: 8 } },
                    h(Btn, { variant: 'primary', onClick: () => runAudit(true), disabled: auditAction.busy }, auditAction.busy ? '审计中…' : '确认发起 AI 审计'),
                    h(Btn, { variant: 'ghost', onClick: () => setAiConfirm(false) }, '取消'),
                  ),
                )
              : null,
            auditResult
              ? h(
                  'div',
                  { style: { marginTop: 10 } },
                  (() => {
                    const summary = auditResult.summary || {}
                    return h(
                      'div',
                      { className: 'ddj-row' },
                      h(Chip, { tone: summary.visual_issues ? 'warn' : 'ok' }, '视觉 ' + (summary.visual_issues || 0) + '/' + (summary.total || 0)),
                      h(Chip, { tone: summary.data_issues ? 'warn' : 'ok' }, '数据 ' + (summary.data_issues || 0) + '/' + (summary.total || 0)),
                      h(Chip, { tone: summary.ai_issues ? 'warn' : 'ok' }, 'AI ' + (summary.ai_issues || 0) + '/' + (summary.ai_checked || 0)),
                    )
                  })(),
                  h(Table, {
                    columns: [
                      { key: 'name', title: '图片', render: (row) => h('span', { style: { wordBreak: 'break-all' } }, row.name) },
                      {
                        key: 'visual',
                        title: '视觉检查',
                        render: (row) =>
                          row.visual && row.visual.ok
                            ? h(Status, { tone: 'ok' }, '通过')
                            : h(Status, { tone: 'warn' }, short(((row.visual && row.visual.issues) || []).join('；') || '有问题', 90)),
                      },
                      {
                        key: 'data',
                        title: '数据源一致性',
                        render: (row) =>
                          h(
                            Status,
                            { tone: row.data && row.data.status === 'ok' ? 'ok' : 'warn' },
                            short((row.data && row.data.detail) || (row.data && row.data.status) || '未检查', 110),
                          ),
                      },
                      {
                        key: 'ai',
                        title: 'AI 语义',
                        render: (row) =>
                          row.ai ? h(Status, { tone: row.ai.ok ? 'ok' : 'warn' }, row.ai.ok ? '通过' : short((row.ai.issues || []).join('；') || '有疑点', 90)) : h('span', { className: 'ddj-muted' }, '未检查'),
                      },
                    ],
                    rows: (auditResult.figures || []).slice(0, 60),
                    empty: '结果文件/figures/ 下没有可审计的 PNG / JPEG / WebP 图片',
                  }),
                  (auditResult.figures || []).length > 60 ? h('p', { className: 'ddj-muted' }, '+ 其余 ' + ((auditResult.figures || []).length - 60) + ' 张未展开') : null,
                )
              : h('p', { className: 'ddj-muted', style: { marginTop: 8 } }, '尚未审计图片。请先点“本地审计”。'),
            auditAction.error ? h(ErrorBox, { error: auditAction.error }) : null,
          ),
          h(
            Card,
            {
              title: '统计报告',
              subtitle: '扫描 结果文件/data/*.csv 与 结果文件/tables/*.csv，输出数值列描述统计到 结果文件/tables/stats_report.md。',
              wide: true,
              actions: h(Btn, { onClick: runStats, disabled: statsAction.busy }, statsAction.busy ? '生成中…' : '生成统计报告'),
            },
            statsResult
              ? h(
                  'div',
                  null,
                  statsResult.ok
                    ? h(Note, null, '报告已生成：' + (statsResult.path || ''))
                    : h(Note, { tone: 'warn' }, '未生成：' + (statsResult.msg || statsResult.error || '统计执行失败或没有可用数值列')),
                  Array.isArray(statsResult.files) && statsResult.files.length
                    ? h('div', { className: 'ddj-row', style: { marginTop: 6 } }, statsResult.files.map((file) => h(Chip, { key: file }, file)))
                    : null,
                  statsResult.preview
                    ? h(
                        'details',
                        { style: { marginTop: 8 } },
                        h('summary', { className: 'ddj-muted' }, '报告预览（前 800 字符）'),
                        h(
                          'pre',
                          {
                            style: {
                              margin: '8px 0 0',
                              padding: '10px 12px',
                              maxHeight: 320,
                              overflow: 'auto',
                              whiteSpace: 'pre-wrap',
                              wordBreak: 'break-word',
                              fontSize: 12,
                              border: '1px solid var(--dsw-alias-border-l1)',
                              borderRadius: 8,
                              background: 'var(--dsw-alias-bg-base)',
                            },
                          },
                          String(statsResult.preview),
                        ),
                      )
                    : null,
                )
              : h(
                  'p',
                  { className: 'ddj-muted', style: { marginTop: 8 } },
                  '描述统计（行数、均值、中位数、标准差、最小 / 最大值）不等于完整统计分析；正式报告仍需人工核对变量类型、缺失值与统计假设。',
                ),
            statsAction.error ? h(ErrorBox, { error: statsAction.error }) : null,
          ),
          h(
            Card,
            {
              title: '内置样例图库',
              subtitle: '读取 /tmp/ddj_plot_samples（由“体检并渲染样例”生成）；点击按需加载 base64 预览。',
              wide: true,
              actions: h(Btn, { variant: 'ghost', onClick: samples.reload, disabled: samples.loading }, samples.loading ? '刷新中…' : '刷新样例'),
            },
            samples.error
              ? h(ErrorBox, { error: samples.error, onRetry: samples.reload })
              : sampleFiles.length
                ? h(
                    'div',
                    { className: 'ddj-row', style: { marginTop: 8 } },
                    sampleFiles.map((name) =>
                      h(
                        Btn,
                        { key: name, variant: 'ghost', onClick: () => openSample(name), title: '点击预览 ' + name },
                        name,
                      ),
                    ),
                  )
                : h(Empty, null, '暂无内置样例 — 可先点上方“体检并渲染样例（1–2 分钟）”生成'),
          ),
        )
      },
    })


    /**
     * 手稿模块：扫描 手稿文书/ 与 结果文件/manuscript/、文本/Markdown/DOCX 预览、全局作者库读写。
     * 数据来自 DSH Host 新增的本地路由 /ddj-host/*（不经过 /ddj-api 控制面代理）：
     *   GET  /ddj-host/fs/list?path=<相对项目根>  → { ok, workspace, entries:[{name,path,dir,size,mtime}] }
     *   GET  /ddj-host/fs/read?path=<相对路径>    → { ok, text, truncated }
     *   GET  /ddj-host/docx?path=<相对路径>       → { ok, html }（宿主无 docx 转换能力时返回 501）
     *   GET  /ddj-host/authors                    → { ok, authors:[...] }
     *   POST /ddj-host/authors { authors:[...] }  → { ok }
     * 页面只展示相对路径，不回显绝对家目录。
     * PDF/DOCX 等二进制格式点击后优先通过 DSH 右侧栏文档预览打开；面板内仅保留文本/Markdown 预览，并提供「关闭预览」。
     */

    const MANUSCRIPT_ROOTS = ['手稿文书', '结果文件/manuscript']

    async function manuscriptHostApi(path, init) {
      const options = Object.assign({}, init || {})
      options.headers = Object.assign({ accept: 'application/json' }, (init && init.headers) || {})
      if (options.body && typeof options.body !== 'string') {
        options.headers['content-type'] = 'application/json'
        options.body = JSON.stringify(options.body)
      }
      options.headers = Object.assign({ 'x-ddj-workbench': '1' }, options.headers || {})
      let response
      try {
        response = await fetch('/ddj-host' + path, options)
      } catch (error) {
        const network = new Error('无法访问本地宿主路由 /ddj-host（Host 插件未就绪，或 DSH 应用尚未重启）')
        network.status = 0
        throw network
      }
      const text = await response.text()
      let data = null
      try {
        data = text ? JSON.parse(text) : null
      } catch {
        data = { raw: text }
      }
      if (!response.ok) {
        const fallback =
          response.status === 404
            ? '宿主路由不存在（404）'
            : response.status === 501
              ? '宿主能力未实现（501）'
              : response.status === 503
                ? '宿主能力暂不可用（503）'
                : 'HTTP ' + response.status
        const error = new Error((data && (data.error || data.message || data.detail)) || fallback)
        error.status = response.status
        error.data = data
        throw error
      }
      return data
    }

    /** 后端控制面（带当前会话上下文，不依赖 Host 工作区缓存）优先；旧后端缺失路由时回退 /ddj-host。 */
    async function manuscriptBackendApi(path, init) {
      const options = Object.assign({}, init || {})
      options.headers = Object.assign({ accept: 'application/json' }, (init && init.headers) || {})
      if (options.body && typeof options.body !== 'string') {
        options.headers['content-type'] = 'application/json'
        options.body = JSON.stringify(options.body)
      }
      options.headers = Object.assign({ 'x-ddj-workbench': '1' }, options.headers || {})
      let response
      try {
        response = await fetch('/ddj-api/api/manuscript' + path, options)
      } catch (error) {
        const network = new Error('无法访问叮咚鸡后端工作区文件接口')
        network.status = 0
        throw network
      }
      const text = await response.text()
      let data = null
      try {
        data = text ? JSON.parse(text) : null
      } catch {
        data = { raw: text }
      }
      if (!response.ok) {
        const error = new Error((data && (data.error || data.message || data.detail)) || 'HTTP ' + response.status)
        error.status = response.status
        error.data = data
        throw error
      }
      return data
    }

    async function manuscriptFileApi(path, init, hostPath) {
      try {
        return await manuscriptBackendApi(path, init)
      } catch (error) {
        const status = error && error.status
        if (status === 0 || status === 404 || status === 405 || status === 501) {
          return manuscriptHostApi(hostPath || path, init)
        }
        throw error
      }
    }

    function manuscriptFileKind(name) {
      const value = String(name || '').toLowerCase()
      if (/\.(md|markdown)$/.test(value)) return 'markdown'
      if (/\.(txt|tex|text)$/.test(value)) return 'text'
      if (/\.docx$/.test(value)) return 'docx'
      if (/\.pdf$/.test(value)) return 'pdf'
      return 'other'
    }

    function manuscriptKindLabel(kind) {
      return { markdown: 'Markdown', text: '纯文本', docx: 'DOCX', pdf: 'PDF' }[kind] || '其他'
    }

    function manuscriptSize(bytes) {
      const size = Number(bytes || 0)
      if (!size) return ''
      if (size < 1024) return size + ' B'
      if (size < 1024 * 1024) return (size / 1024).toFixed(1) + ' KB'
      return (size / 1024 / 1024).toFixed(1) + ' MB'
    }

    function manuscriptTime(value) {
      if (value === undefined || value === null || value === '') return ''
      if (typeof value === 'number') return fmtTime(new Date(value < 1e12 ? value * 1000 : value).toISOString())
      return fmtTime(value)
    }

    function manuscriptParent(current, root) {
      if (!current || current === root) return root
      const parts = String(current).split('/')
      parts.pop()
      const parent = parts.join('/')
      if (!parent || parent.length < root.length) return root
      return parent
    }

    /**
     * 两条列表路由的 entry 形状不同，这里只按后端真实形状取：
     *   /api/manuscript/list  → { name, dir, size, mtime }（**无 path**，相对路径由当前目录 + name 拼出）
     *   /ddj-host/fs/list     → { name, path, dir, size, mtime }
     */
    function manuscriptEntryPath(entry, current) {
      if (entry && entry.path) return String(entry.path)
      const name = String((entry && entry.name) || '')
      return current ? current + '/' + name : name
    }

    function manuscriptIsDir(entry) {
      return !!(entry && entry.dir === true)
    }

    function manuscriptIsHostUnavailable(error) {
      const status = error && error.status
      return !status || status === 404 || status === 501 || status === 503
    }

    function sanitizeDocxHtml(html) {
      const source = String(html || '')
      if (!source) return ''
      if (typeof DOMParser === 'undefined') return ''
      const doc = new DOMParser().parseFromString(source, 'text/html')
      doc.querySelectorAll('script,style,link,base,iframe,object,embed,form,meta').forEach((node) => node.remove())
      const walk = [doc.body, ...doc.body.querySelectorAll('*')]
      for (const el of walk) {
        for (const attr of Array.from(el.attributes)) {
          const name = attr.name.toLowerCase()
          if (name.startsWith('on') || name === 'srcdoc') {
            el.removeAttribute(attr.name)
            continue
          }
          if ((name === 'href' || name === 'src' || name === 'xlink:href') && /^\s*(javascript|vbscript|data:text\/html)/i.test(attr.value)) {
            el.removeAttribute(attr.name)
          }
        }
      }
      return doc.body.innerHTML
    }

    MODULES.push({
      id: 'manuscript',
      label: '手稿',
      order: 90,
      View: function ManuscriptView() {
        const [dirs, setDirs] = useState(() =>
          MANUSCRIPT_ROOTS.map((root) => ({ root, current: root, entries: [], loading: true, error: null, notice: '' })),
        )
        const [hostIssue, setHostIssue] = useState('')
        const [preview, setPreview] = useState(null)
        const previewSeq = useRef(0)
        const [authorState, setAuthorState] = useState({ loading: true, error: null, list: [] })
        const [authorNote, setAuthorNote] = useState('')
        const [authorBusy, setAuthorBusy] = useState(false)
        const [authorApplyNote, setAuthorApplyNote] = useState('')
        const [authorApplyBusy, setAuthorApplyBusy] = useState(false)

        function noteHostIssue(error) {
          if (manuscriptIsHostUnavailable(error)) {
            setHostIssue(String((error && error.message) || error || '宿主路由不可用'))
          }
        }

        async function loadDir(index, relative) {
          setDirs((prev) => prev.map((dir, at) => (at === index ? Object.assign({}, dir, { loading: true, error: null, notice: '', current: relative }) : dir)))
          try {
            const data = await manuscriptFileApi('/list?path=' + encodeURIComponent(relative), null, '/fs/list?path=' + encodeURIComponent(relative))
            const entries = Array.isArray(data && data.entries) ? data.entries : []
            setDirs((prev) =>
              prev.map((dir, at) =>
                at === index
                  ? { root: dir.root, current: relative, loading: false, error: null, notice: data && data.ok === false ? String(data.error || '目录不可读') : '', entries }
                  : dir,
              ),
            )
            if (hostIssue) setHostIssue('')
          } catch (error) {
            noteHostIssue(error)
            setDirs((prev) => prev.map((dir, at) => (at === index ? Object.assign({}, dir, { loading: false, entries: [], error }) : dir)))
          }
        }

        async function loadAuthors() {
          setAuthorState((prev) => Object.assign({}, prev, { loading: true, error: null }))
          try {
            const data = await manuscriptHostApi('/authors')
            const list = Array.isArray(data && data.authors) ? data.authors : Array.isArray(data && data.items) ? data.items : []
            setAuthorState({ loading: false, error: null, list: list.map((author) => Object.assign({ corresponding: false }, author)) })
            if (hostIssue) setHostIssue('')
          } catch (error) {
            noteHostIssue(error)
            setAuthorState({ loading: false, error, list: [] })
          }
        }

        function retryAll() {
          setHostIssue('')
          loadDir(0, MANUSCRIPT_ROOTS[0])
          loadDir(1, MANUSCRIPT_ROOTS[1])
          loadAuthors()
        }

        useEffect(() => {
          loadDir(0, MANUSCRIPT_ROOTS[0])
          loadDir(1, MANUSCRIPT_ROOTS[1])
          loadAuthors()
          // eslint-disable-next-line react-hooks/exhaustive-deps
        }, [])

        async function openFile(entry, current) {
          const requestId = (previewSeq.current += 1)
          const path = manuscriptEntryPath(entry, current)
          const name = String(entry.name || path.split('/').pop())
          const kind = manuscriptFileKind(name)
          const basePreview = { path, name, kind, loading: false, text: '', truncated: false, html: '', error: null, docxFailed: false, nativeOnly: kind === 'pdf' || kind === 'other', openedInSidebar: false, sidebarError: null }
          // PDF / DOCX 直接交给 DSH 右侧栏文档预览（比面板内转换更接近原件，也支持分页/搜索）。
          if (kind !== 'markdown' && kind !== 'text') {
            try {
              runtime.openFilePreview(path)
              setPreview(Object.assign({}, basePreview, { openedInSidebar: true }))
              return
            } catch (error) {
              setPreview(Object.assign({}, basePreview, { loading: kind === 'docx', sidebarError: error }))
              if (kind !== 'docx') return
            }
          }
          setPreview(Object.assign({}, basePreview, { loading: true }))
          if (kind === 'pdf' || kind === 'other') {
            setPreview((prev) => Object.assign({}, prev, { loading: false }))
            return
          }
          try {
            if (kind === 'docx') {
              try {
                const data = await manuscriptFileApi('/docx?path=' + encodeURIComponent(path), null, '/docx?path=' + encodeURIComponent(path))
                if (requestId !== previewSeq.current) return
                if (data && typeof data.html === 'string' && data.html) {
                  setPreview((prev) => Object.assign({}, prev, { loading: false, html: data.html }))
                } else {
                  throw new Error('DOCX 解析未返回可用 HTML')
                }
              } catch (error) {
                noteHostIssue(error)
                setPreview((prev) => Object.assign({}, prev, { loading: false, error, docxFailed: true }))
              }
            } else {
              const data = await manuscriptFileApi('/read?path=' + encodeURIComponent(path), null, '/fs/read?path=' + encodeURIComponent(path))
              if (requestId !== previewSeq.current) return
              if (data && data.ok === false) throw new Error(data.error || '读取失败')
              setPreview((prev) =>
                Object.assign({}, prev, {
                  loading: false,
                  text: String((data && data.text) || ''),
                  truncated: !!(data && data.truncated),
                }),
              )
            }
          } catch (error) {
            if (requestId !== previewSeq.current) return
            noteHostIssue(error)
            setPreview((prev) => Object.assign({}, prev, { loading: false, error }))
          }
        }

        function updateAuthor(index, key, value) {
          setAuthorState((prev) =>
            Object.assign({}, prev, {
              list: prev.list.map((author, at) => (at === index ? Object.assign({}, author, { [key]: value }) : author)),
            }),
          )
        }

        function addAuthor() {
          setAuthorState((prev) =>
            Object.assign({}, prev, {
              list: prev.list.concat([{ name: '', affiliation: '', orcid: '', contribution: '', corresponding: false }]),
            }),
          )
          setAuthorNote('')
        }

        function removeAuthor(index) {
          setAuthorState((prev) => Object.assign({}, prev, { list: prev.list.filter((author, at) => at !== index) }))
          setAuthorNote('未保存的修改会在点击“保存作者库”后生效。')
        }

        async function saveAuthors() {
          const list = authorState.list.map((author) => ({
            name: String(author.name || '').trim(),
            affiliation: String(author.affiliation || '').trim(),
            orcid: String(author.orcid || '').trim(),
            contribution: String(author.contribution || '').trim(),
            corresponding: author.corresponding === true,
          }))
          const invalid = list.find((author) => !author.name || !author.affiliation)
          if (invalid) {
            setAuthorNote('保存失败：每位作者至少需要“姓名”和“单位”（后端会校验作者库格式）。')
            return
          }
          setAuthorBusy(true)
          setAuthorNote('')
          try {
            const data = await manuscriptHostApi('/authors', { method: 'POST', body: { authors: list } })
            if (!data || data.ok !== true) throw new Error((data && (data.error || data.message)) || '作者库保存失败')
            setAuthorNote('作者库已保存到本机全局投稿资料。写入手稿前请人工确认署名顺序、通讯作者与贡献声明。')
            loadAuthors()
          } catch (error) {
            noteHostIssue(error)
            setAuthorNote('保存失败：' + String((error && error.message) || error))
          } finally {
            setAuthorBusy(false)
          }
        }

        function currentAuthorsForApply() {
          return authorState.list
            .map((author) => ({
              name: String(author.name || '').trim(),
              affiliation: String(author.affiliation || '').trim(),
              orcid: String(author.orcid || '').trim(),
              contribution: String(author.contribution || '').trim(),
              corresponding: author.corresponding === true,
            }))
            .filter((author) => author.name && author.affiliation)
        }

        async function openWithSystemApp(path) {
          setAuthorApplyNote('')
          try {
            const data = await manuscriptHostApi('/open', { method: 'POST', body: { path } })
            if (!data || data.ok !== true) throw new Error((data && (data.error || data.message)) || '系统打开失败')
            setAuthorApplyNote('已交给系统应用打开：' + path)
          } catch (error) {
            noteHostIssue(error)
            setAuthorApplyNote('系统打开失败：' + String((error && error.message) || error))
          }
        }

        async function applyAuthorsToPreview() {
          if (!preview || !preview.path) return
          const authors = currentAuthorsForApply()
          if (!authors.length) {
            setAuthorApplyNote('作者库为空或缺少“姓名/单位”；请先在下方维护并保存作者库。')
            return
          }
          const names = authors.map((author, index) => `${index + 1}. ${author.name}${author.corresponding ? '（通讯作者）' : ''}`).join('\n')
          if (!window.confirm(`将以下作者写入「${preview.path}」？\n\n${names}\n\n写入前会自动备份原文件；署名顺序与贡献仍需全体作者确认。`)) return
          setAuthorApplyBusy(true)
          setAuthorApplyNote('')
          try {
            const data = await manuscriptHostApi('/authors/apply', { method: 'POST', body: { path: preview.path, authors } })
            if (!data || data.ok !== true) throw new Error((data && (data.error || data.message)) || '写入失败')
            setAuthorApplyNote(`已写入手稿：${data.path || preview.path}；备份：${data.backup || '（未返回备份路径）'}`)
            setPreview(null)
            await loadDir(0, dirs[0].current)
            await loadDir(1, dirs[1].current)
          } catch (error) {
            noteHostIssue(error)
            setAuthorApplyNote('写入手稿失败：' + String((error && error.message) || error))
          } finally {
            setAuthorApplyBusy(false)
          }
        }

        const entryRow = (entry, index, current) => {
          const isDir = manuscriptIsDir(entry)
          const name = String(entry.name || '')
          const path = manuscriptEntryPath(entry, current)
          const meta = isDir ? '目录' : [manuscriptKindLabel(manuscriptFileKind(name)), manuscriptSize(entry.size), manuscriptTime(entry.mtime)].filter(Boolean).join(' · ')
          return h(
            'button',
            {
              key: path || name || index,
              type: 'button',
              className: 'ddj-item',
              title: path,
              onClick: () => (isDir ? loadDir(index, path) : openFile(entry, current)),
              style: {
                display: 'flex',
                width: '100%',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 10,
                textAlign: 'left',
                font: 'inherit',
                color: 'var(--dsw-alias-label-primary)',
                cursor: 'pointer',
                marginBottom: 6,
              },
            },
            h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, (isDir ? '▸ ' : '') + name),
            h('span', { className: 'ddj-muted', style: { fontSize: 11, whiteSpace: 'nowrap', flexShrink: 0 } }, meta),
          )
        }

        const rootList = (dir, index) => {
          const sorted = (dir.entries || []).slice().sort((left, right) => {
            const leftDir = manuscriptIsDir(left) ? 0 : 1
            const rightDir = manuscriptIsDir(right) ? 0 : 1
            if (leftDir !== rightDir) return leftDir - rightDir
            return String(left.name || '').localeCompare(String(right.name || ''), 'zh-Hans-CN')
          })
          return h(
            'div',
            { key: dir.root, style: { marginBottom: 16 } },
            h(
              'div',
              { className: 'ddj-row', style: { justifyContent: 'space-between' } },
              h('strong', null, dir.root.replace(/\/$/, '') + '/'),
              h('span', { className: 'ddj-muted', style: { fontSize: 11 } }, sorted.length + ' 项'),
            ),
            h(
              'div',
              { className: 'ddj-row', style: { margin: '6px 0' } },
              h(Btn, { variant: 'ghost', onClick: () => loadDir(index, manuscriptParent(dir.current, dir.root)), disabled: dir.current === dir.root || dir.loading }, '上一级'),
              h(Btn, { variant: 'ghost', onClick: () => loadDir(index, dir.current), disabled: dir.loading }, dir.loading ? '读取中…' : '刷新'),
              h('span', { className: 'ddj-muted', style: { fontSize: 11, wordBreak: 'break-all' } }, dir.current),
            ),
            dir.loading
              ? h(Spinner)
              : dir.error
                ? h(Note, { tone: 'warn' }, '目录读取失败：' + String(dir.error.message || dir.error))
                : sorted.length
                  ? h('div', null, sorted.slice(0, 200).map((entry, at) => entryRow(entry, index, dir.current)))
                  : h(Empty, null, dir.notice || '目录为空'),
            sorted.length > 200 ? h('p', { className: 'ddj-muted', style: { fontSize: 11 } }, '仅展示前 200 项，请进入子目录查看。') : null,
          )
        }

        const previewBody = () => {
          if (!preview) return h(Empty, null, '点击左侧文件预览（Markdown / 纯文本 / DOCX）')
          if (preview.loading) return h(Spinner)
          const editable = preview.kind === 'markdown' || preview.kind === 'text'
          const closePreview = h(Btn, { variant: 'ghost', title: '关闭预览面板', onClick: () => setPreview(null) }, '× 关闭预览')
          const toolbar = h(
            'div',
            { className: 'ddj-row', style: { marginBottom: 8, flexWrap: 'wrap' } },
            h(Chip, null, manuscriptKindLabel(preview.kind)),
            h(Btn, { variant: 'ghost', onClick: () => void openWithSystemApp(preview.path) }, '用系统应用打开'),
            editable
              ? h(Btn, { variant: 'primary', disabled: authorApplyBusy, onClick: () => void applyAuthorsToPreview() }, authorApplyBusy ? '写入中…' : '写入手稿署名')
              : null,
            preview.truncated ? h(Chip, { tone: 'warn' }, '内容已截断') : null,
            !preview.openedInSidebar && preview.kind !== 'markdown' && preview.kind !== 'text'
              ? h(Btn, {
                  variant: 'ghost',
                  onClick: () => {
                    try {
                      runtime.openFilePreview(preview.path)
                      setPreview((prev) => Object.assign({}, prev, { openedInSidebar: true, loading: false, sidebarError: null }))
                    } catch (error) {
                      setPreview((prev) => Object.assign({}, prev, { sidebarError: error }))
                    }
                  },
                }, '在右侧栏预览')
              : null,
            closePreview,
          )
          if (preview.openedInSidebar) {
            return h(
              'div',
              null,
              toolbar,
              h(Note, { tone: 'ok' }, '已在 DSH 右侧栏打开该文件的文档预览；面板内不再重复渲染。'),
              preview.sidebarError ? h(Note, { tone: 'warn' }, '右侧栏打开记录：' + String(preview.sidebarError.message || preview.sidebarError)) : null,
              h('div', { className: 'ddj-row' }, h(Btn, { onClick: () => { try { runtime.openFilePreview(preview.path) } catch (error) { setPreview((prev) => Object.assign({}, prev, { sidebarError: error })) } } }, '再次在右侧栏打开')),
              h('p', { className: 'ddj-muted' }, '若右侧栏已关闭，点“再次在右侧栏打开”即可恢复；也可以随时关闭本预览。'),
            )
          }
          if (preview.docxFailed) {
            return h(
              'div',
              null,
              toolbar,
              preview.sidebarError ? h(Note, { tone: 'warn' }, '右侧栏预览打开失败：' + String(preview.sidebarError.message || preview.sidebarError)) : null,
              h(Note, { tone: 'warn' }, '面板内 DOCX 预览不可用：' + String((preview.error && (preview.error.message || preview.error)) || '宿主未提供 docx 转换能力')),
              h('p', { className: 'ddj-muted' }, '请用系统应用打开该文件（在访达中定位后打开）：' + preview.path),
              h(Note, null, 'DOCX 转换依赖本机 mammoth / macOS textutil；转换成功也不代表稿件内容或投稿材料已通过科学审查。'),
            )
          }
          if (preview.error) {
            return h(
              'div',
              null,
              toolbar,
              h(ErrorBox, { error: preview.error }),
              h('p', { className: 'ddj-muted' }, '请用系统应用打开该文件：' + preview.path),
            )
          }
          if (preview.nativeOnly) {
            return h(
              'div',
              null,
              toolbar,
              h(Note, { tone: 'warn' }, manuscriptKindLabel(preview.kind) + ' 不在面板内预览。'),
              h('p', { className: 'ddj-muted' }, '请用系统应用打开该文件：' + preview.path),
            )
          }
          if (preview.html) {
            return h(
              'div',
              null,
              toolbar,
              h('div', {
                dangerouslySetInnerHTML: { __html: sanitizeDocxHtml(preview.html) },
                style: {
                  maxHeight: '60vh',
                  overflow: 'auto',
                  border: '1px solid var(--dsw-alias-border-l1)',
                  borderRadius: 8,
                  padding: '10px 14px',
                  fontSize: 13,
                  lineHeight: 1.65,
                  wordBreak: 'break-word',
                },
              }),
              h(Note, null, 'DOCX 已由本机转换器转为语义 HTML（图片内联）；版式与 Word / WPS 可能略有差异，投稿前请以原件为准。'),
            )
          }
          return h(
            'div',
            null,
            toolbar,
            h(
              'pre',
              {
                style: {
                  margin: 0,
                  padding: '10px 12px',
                  maxHeight: '60vh',
                  overflow: 'auto',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                  fontSize: 12,
                  lineHeight: 1.6,
                  border: '1px solid var(--dsw-alias-border-l1)',
                  borderRadius: 8,
                  background: 'var(--dsw-alias-bg-base)',
                },
              },
              preview.text,
            ),
            h(Note, null, preview.kind === 'markdown' ? 'Markdown 按原文展示，不做渲染，避免样式掩盖真实内容。' : '纯文本预览；写入或修改请回到本机编辑器。'),
          )
        }

        const authorsEditor = () => {
          if (authorState.loading) return h(Spinner)
          if (authorState.error) return h(ErrorBox, { error: authorState.error, onRetry: loadAuthors })
          return h(
            'div',
            null,
            h(
              'p',
              { className: 'ddj-muted' },
              '全局作者库保存在本机投稿资料目录（不在项目内）。字段：姓名、单位、ORCID、贡献声明、通讯作者标记；保存前请人工确认，作者库不会自动写入手稿，也不会向期刊提交稿件。',
            ),
            authorState.list.length
              ? h(
                  'div',
                  { className: 'ddj-list', style: { marginTop: 8 } },
                  authorState.list.map((author, index) =>
                    h(
                      'div',
                      { key: index, className: 'ddj-item' },
                      h(
                        'div',
                        { className: 'ddj-row', style: { justifyContent: 'space-between' } },
                        h('strong', null, '作者 ' + String(index + 1).padStart(2, '0')),
                        h(
                          'div',
                          { className: 'ddj-row' },
                          h(
                            'label',
                            { className: 'ddj-row', style: { cursor: 'pointer', gap: 6 } },
                            h('input', {
                              type: 'checkbox',
                              checked: author.corresponding === true,
                              onChange: (event) => updateAuthor(index, 'corresponding', event.target.checked),
                            }),
                            h('span', { className: 'ddj-muted', style: { fontSize: 12 } }, '通讯作者'),
                          ),
                          h(Btn, { variant: 'ghost', onClick: () => removeAuthor(index) }, '删除'),
                        ),
                      ),
                      h(
                        'div',
                        { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0 12px' } },
                        h(Field, { label: '姓名' }, h(Input, { value: author.name || '', onChange: (event) => updateAuthor(index, 'name', event.target.value) })),
                        h(Field, { label: '单位' }, h(Input, { value: author.affiliation || '', onChange: (event) => updateAuthor(index, 'affiliation', event.target.value) })),
                        h(Field, { label: 'ORCID' }, h(Input, { value: author.orcid || '', placeholder: '0000-0000-0000-0000', onChange: (event) => updateAuthor(index, 'orcid', event.target.value) })),
                        h(Field, { label: '贡献声明' }, h(Input, { value: author.contribution || '', placeholder: '如：概念构思、数据分析、论文撰写', onChange: (event) => updateAuthor(index, 'contribution', event.target.value) })),
                      ),
                    ),
                  ),
                )
              : h(Empty, null, '作者库为空 — 点“新增作者”开始维护'),
            h(
              'div',
              { className: 'ddj-row', style: { marginTop: 10 } },
              h(Btn, { variant: 'ghost', onClick: addAuthor, disabled: authorBusy }, '新增作者'),
              h(Btn, { variant: 'primary', onClick: saveAuthors, disabled: authorBusy }, authorBusy ? '保存中…' : '保存作者库'),
            ),
            authorNote ? h(Note, { tone: /失败/.test(authorNote) ? 'warn' : null }, authorNote) : null,
          )
        }

        return h(
          'div',
          { className: 'ddj-grid' },
          hostIssue
            ? h(
                Card,
                { title: '宿主本地能力未就绪', wide: true, tone: 'warn' },
                h(Note, { tone: 'warn' }, '/ddj-host/* 路由暂不可用：' + hostIssue),
                h('p', { className: 'ddj-muted' }, '/ddj-host/* 由 DSH Host 插件注册，插件安装或更新后需要重启 DSH 应用才会生效。重启后点“重试全部”；在此之前手稿与作者库操作不可用，不会修改任何文件。'),
                h('div', { className: 'ddj-row' }, h(Btn, { onClick: retryAll }, '重试全部')),
              )
            : null,
          h(
            Card,
            {
              title: '手稿文件',
              subtitle: '只读取「手稿文书」与「结果文件/manuscript」，不复制、不自动审查或修改文件；目录可逐级进入。',
              wide: true,
              actions: h(Btn, { variant: 'ghost', onClick: retryAll, disabled: dirs.some((dir) => dir.loading) }, '重新扫描'),
            },
            authorApplyNote ? h(Note, { tone: /失败|为空/.test(authorApplyNote) ? 'warn' : 'ok' }, authorApplyNote) : null,
            h('div', { className: 'ddj-split' }, h('div', null, dirs.map((dir, index) => rootList(dir, index))), h('div', null, h('strong', null, '预览'), h('div', { style: { marginTop: 8 } }, previewBody()))),
          ),
          h(
            Card,
            {
              title: '全局作者库',
              subtitle: '维护姓名、单位、ORCID、贡献声明与通讯作者标记；写入前人工确认。',
              wide: true,
              actions: h(Btn, { variant: 'ghost', onClick: loadAuthors, disabled: authorState.loading }, '重新读取'),
            },
            authorsEditor(),
          ),
          h(
            Card,
            { title: '投稿边界', wide: true },
            h(
              Note,
              { tone: 'warn' },
              '“投稿管理”不会自动向期刊提交稿件。作者库与手稿文件均为本机数据；面板内预览只读，DOCX 转换结果仅供人工初审，最终以原件为准。',
            ),
            h(Note, null, '扫描范围仅限 手稿文书/ 与 结果文件/manuscript/；页面只展示相对路径，不显示绝对家目录。'),
          ),
        )
      },
    })


    /**
     * 叮咚鸡插件三层信息架构（源码片段）：
     *  - 左侧栏主面板：全局控制（设置 / 全局知识库 / 技能 MCP / API 库 / 后端管理）
     *  - 对话区会话视图：研究闭环、管线进度、人格预设（conversation.view）
     *  - 可展开右侧栏：项目内库（仪表盘 / 结论库 / 文献库 / 图表库 / 手稿库 / 项目知识库）
     */

    const RAIL_STORAGE_KEY = 'dsh-ddj-workbench.rail-collapsed'
    const RB_ID_PREFIX = '@local/dsh-ddj-workbench/rightbar-'

    const runtime = { openChat: () => {}, openMain: () => {}, openTab: () => {}, openFilePreview: () => { throw new Error('右侧栏预览服务尚未就绪') } }

    const GLOBAL_MODULES = [
      ['settings', '⚙️', '设置', '偏好与工作区'],
      ['kb', '🌐', '全局知识库', '只读浏览与检索'],
      ['skills', '🧩', '技能 / MCP', '技能库与连接器'],
      ['backend', '🩺', '运行环境', '健康、凭据、备份与自检'],
    ]

    const PROJECT_TABS = [
      { key: 'dashboard', kind: 'ddj-dashboard', label: '仪表盘', hint: '闭环驾驶舱与项目控制', description: '科学问题 · 计划管线 · 结论成果 · 后续再研究' },
      { key: 'conclusions', kind: 'ddj-conclusions', label: '结论库', hint: '结论、证据与受控运行', description: '结论证据链、运行队列与审计' },
      { key: 'literature', kind: 'ddj-literature', label: '文献库', hint: '文献、检索与引用核验', description: '文献表、检索日志与跨库核验' },
      { key: 'figures', kind: 'ddj-figures', label: '图表库', hint: '绘图、图库与图片审计', description: '科研绘图、历史图库与一致性审计' },
      { key: 'manuscript', kind: 'ddj-manuscript', label: '手稿库', hint: '手稿文件、作者库与署名', description: '手稿浏览、DOCX 预览与作者库' },
      { key: 'kb', kind: 'ddj-project-kb', label: '项目知识库', hint: '项目库、交接班与索引', description: '项目知识条目、交接班与研究结论索引' },
    ]

    const shellStyles = `
      .ddj-cv { min-height: 100%; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-size: 13px; }
      .ddj-cv-shell { max-width: 880px; margin: 0 auto; padding: 24px 24px 56px; display: flex; flex-direction: column; gap: 14px; }
      .ddj-cv-top { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
      .ddj-cv-title { font-size: 20px; font-weight: 650; }
      .ddj-cv-sub { color: var(--dsw-alias-label-secondary); font-size: 12px; }
      .ddj-cv-stages { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; }
      .ddj-cv-stage { text-align: left; font: inherit; color: inherit; cursor: pointer; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); }
      .ddj-cv-stage[data-recommended="true"] { border-color: var(--dsw-alias-brand-primary); }
      .ddj-cv-stage b { display: block; font-size: 13px; }
      .ddj-cv-stage small { color: var(--dsw-alias-label-secondary); }
      .ddj-cv-bar { height: 6px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2); overflow: hidden; margin: 8px 0; }
      .ddj-cv-bar > i { display: block; height: 100%; background: var(--dsw-alias-brand-primary); }
      .ddj-cv-presets { display: flex; flex-wrap: wrap; gap: 6px; }
      .ddj-cv-card { background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; padding: 14px 16px; }
      .ddj-cv-card h3 { margin: 0 0 8px; font-size: 14px; }
      .ddj-cv-actions { display: flex; flex-wrap: wrap; gap: 8px; }
      @media (max-width: 760px) { .ddj-cv-shell { padding: 14px 12px 40px; } }
      /* 中部长条：标题栏 chip + 对话区上方可调尺寸面板 */
      .ddj-pulse-wrap { position: relative; display: inline-flex; }
      .ddj-pulse-bar { display: inline-flex; align-items: center; gap: 7px; max-width: 340px; padding: 4px 10px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 999px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; cursor: pointer; transition: border-color .15s ease, background-color .15s ease; }
      .ddj-pulse-bar:hover { border-color: var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2); }
      .ddj-pulse-bar[aria-expanded="true"] { border-color: var(--dsw-alias-label-primary); }
      .ddj-pulse-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--dsw-alias-state-idle-primary); flex: none; }
      .ddj-pulse-dot[data-state="active"] { background: var(--dsw-alias-state-success-primary); animation: ddj-pulse-breathe 2.4s ease-in-out infinite; }
      .ddj-pulse-dot[data-state="error"] { background: var(--dsw-alias-state-error-primary); }
      .ddj-pulse-name { font-weight: 650; }
      .ddj-pulse-text { color: var(--dsw-alias-label-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .ddj-pulse-mini { display: inline-flex; align-items: center; gap: 2px; width: 38px; flex: none; }
      .ddj-pulse-mini > i { display: block; flex: 1; height: 3px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2); transition: background-color .25s ease; }
      .ddj-pulse-mini > i[data-state="done"] { background: var(--dsw-alias-state-success-primary); }
      .ddj-pulse-mini > i[data-state="next"] { background: var(--dsw-alias-label-primary); animation: ddj-pulse-breathe 2.4s ease-in-out infinite; }
      .ddj-pulse-caret { color: var(--dsw-alias-label-secondary); font-size: 10px; }
      .ddj-pulse-float { display: block; }
      .ddj-pulse-dock { width: 100%; }
      .ddj-pulse-panel { display: flex; flex-direction: column; gap: 8px; box-sizing: border-box; width: min(600px, 90vw); height: 380px; min-width: 300px; min-height: 170px; max-width: 92vw; max-height: 72vh; padding: 12px 14px; overflow: auto; resize: both; border: 1px solid var(--dsw-alias-border-l2); border-radius: 12px; background: var(--dsw-alias-bg-overlay); box-shadow: 0 16px 44px rgba(0, 0, 0, .32); animation: ddj-pop-in .16s ease-out both; }
      .ddj-pulse-panel[data-mode="flow"] { width: 100%; height: auto; min-height: 0; max-height: 46vh; resize: vertical; margin-bottom: 10px; }
      .ddj-pulse-grip { display: none; }
      .ddj-pulse-panel-head { display: flex; align-items: baseline; gap: 8px; margin-bottom: 2px; }
      .ddj-pulse-panel-head b { font-size: 14px; }
      .ddj-pulse-panel-sub { color: var(--dsw-alias-label-secondary); font-size: 11px; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .ddj-pulse-icon { border: 0; background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; cursor: pointer; padding: 2px 6px; border-radius: 6px; }
      .ddj-pulse-icon:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
      .ddj-pulse-body { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
      .ddj-pulse-main { min-width: 0; }
      .ddj-pulse-progress { padding: 2px 0; }
      .ddj-pulse-progress-top { display: flex; justify-content: space-between; gap: 8px; font-size: 12px; margin-bottom: 6px; }
      .ddj-pulse-progress-top em { color: var(--dsw-alias-label-secondary); font-style: normal; font-size: 11px; }
      .ddj-pulse-track { height: 5px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2); overflow: hidden; }
      .ddj-pulse-track > i { display: block; height: 100%; background: var(--dsw-alias-label-primary); transition: width .45s ease; }
      .ddj-pulse-chips { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 8px; }
      .ddj-pulse-pipeline { min-width: 0; }
      .ddj-pulse-section-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 5px; }
      .ddj-pulse-section-title { color: var(--dsw-alias-label-secondary); font-size: 11px; margin-bottom: 0; }
      .ddj-pulse-section-toggle { border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-secondary); font: inherit; font-size: 10px; padding: 1px 8px; border-radius: 999px; cursor: pointer; transition: border-color .15s ease, color .15s ease; }
      .ddj-pulse-section-toggle:hover { border-color: var(--dsw-alias-border-l2); color: var(--dsw-alias-label-primary); }
      .ddj-pulse-steps { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0; list-style: none; }
      .ddj-pulse-steps li { display: flex; align-items: flex-start; gap: 8px; padding: 5px 8px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); }
      .ddj-pulse-steps li[data-status="current"], .ddj-pulse-steps li[data-status="active"] { border-color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-2); }
      .ddj-pulse-step-mark { width: 16px; flex: none; text-align: center; color: var(--dsw-alias-label-secondary); }
      .ddj-pulse-steps li[data-status="done"] .ddj-pulse-step-mark { color: var(--dsw-alias-state-success-primary); }
      .ddj-pulse-steps li[data-status="current"] .ddj-pulse-step-mark, .ddj-pulse-steps li[data-status="active"] .ddj-pulse-step-mark { color: var(--dsw-alias-label-primary); }
      .ddj-pulse-step-copy { min-width: 0; }
      .ddj-pulse-step-copy b { display: block; font-size: 12px; font-weight: 550; }
      .ddj-pulse-step-copy small { color: var(--dsw-alias-label-secondary); font-size: 10px; }
      .ddj-pulse-note { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 11px; }
      .ddj-pulse-side { display: none; }

      .ddj-pulse-presets { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; }
      .ddj-pulse-presets-label { color: var(--dsw-alias-label-secondary); font-size: 11px; margin-right: 2px; }
      .ddj-pulse-actions { display: flex; flex-wrap: wrap; gap: 7px; }
      @media (max-width: 820px) {
        .ddj-pulse-panel { width: 92vw; height: 320px; }
        .ddj-pulse-body { grid-template-columns: 1fr; }
        .ddj-pulse-side { padding-left: 0; border-left: 0; border-top: 1px dashed var(--dsw-alias-border-l1); padding-top: 8px; }
      }

      /* 科学问题待办 */
      .ddj-todo-card { display: flex; flex-direction: column; gap: 8px; }
      .ddj-todo-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
      .ddj-todo-head b { font-size: 12px; }
      .ddj-todo-head small { display: block; color: var(--dsw-alias-label-secondary); font-size: 10px; }
      .ddj-todo-list { display: flex; flex-direction: column; gap: 5px; margin: 0; padding: 0; list-style: none; }
      .ddj-todo-item { display: flex; align-items: flex-start; gap: 8px; padding: 6px 8px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); }
      .ddj-todo-item[data-status="agreed"], .ddj-todo-item[data-status="resolved"] { border-color: var(--dsw-alias-state-success-primary); }
      .ddj-todo-item[data-status="discussing"] { border-color: var(--dsw-alias-state-warn-primary); }
      .ddj-todo-mark { width: 16px; flex: none; text-align: center; color: var(--dsw-alias-label-secondary); }
      .ddj-todo-item[data-status="agreed"] .ddj-todo-mark, .ddj-todo-item[data-status="resolved"] .ddj-todo-mark { color: var(--dsw-alias-state-success-primary); }
      .ddj-todo-item[data-status="discussing"] .ddj-todo-mark { color: var(--dsw-alias-state-warn-primary); }
      .ddj-todo-copy { min-width: 0; }
      .ddj-todo-copy b { display: block; font-size: 12px; font-weight: 550; }
      .ddj-todo-copy small { color: var(--dsw-alias-label-secondary); font-size: 10px; }
      .ddj-todo-note { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 10px; }

      /* 仪表盘驾驶舱 */
      .ddj-dash { display: flex; flex-direction: column; gap: 10px; }
      .ddj-dash-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
      .ddj-dash-title b { display: block; font-size: 14px; }
      .ddj-dash-title small { color: var(--dsw-alias-label-secondary); font-size: 10px; }
      .ddj-dash-muted { color: var(--dsw-alias-label-secondary); font-size: 10px; }
      .ddj-dash-loop { position: relative; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; }
      .ddj-dash-loop::before { position: absolute; top: 12px; right: 12%; left: 12%; height: 2px; border-radius: 999px; background: var(--dsw-alias-border-l1); content: ''; }
      .ddj-dash-node { position: relative; z-index: 1; display: flex; flex-direction: column; align-items: center; gap: 2px; min-width: 0; padding: 0 2px 4px; border: 0; border-radius: 8px; background: transparent; color: inherit; font: inherit; text-align: center; cursor: pointer; }
      .ddj-dash-node-dot { display: grid; place-items: center; width: 24px; height: 24px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 50%; background: var(--dsw-alias-bg-layer-1); font-size: 11px; line-height: 1; transition: border-color .15s ease, box-shadow .15s ease; }
      .ddj-dash-node:hover .ddj-dash-node-dot { border-color: var(--dsw-alias-border-l2); }
      .ddj-dash-node[data-done="true"] .ddj-dash-node-dot { border-color: var(--dsw-alias-state-success-primary); color: var(--dsw-alias-state-success-primary); }
      .ddj-dash-node[data-active="true"] .ddj-dash-node-dot { border-color: var(--dsw-alias-label-primary); box-shadow: 0 0 0 3px color-mix(in srgb, var(--dsw-alias-label-primary) 16%, transparent); animation: ddj-pulse-breathe 2.6s ease-in-out infinite; }
      .ddj-dash-node-num { max-width: 100%; overflow: hidden; font-size: 13px; font-weight: 650; line-height: 1.15; text-overflow: ellipsis; white-space: nowrap; }
      .ddj-dash-live { display: inline-flex; align-items: center; gap: 4px; padding: 1px 7px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 999px; color: var(--dsw-alias-label-secondary); font-size: 9px; white-space: nowrap; }
      .ddj-dash-live > i { width: 5px; height: 5px; border-radius: 50%; background: var(--dsw-alias-state-success-primary); animation: ddj-pulse-breathe 2.4s ease-in-out infinite; }
      .ddj-dash-live[data-connection="down"] { color: var(--dsw-alias-state-error-primary); border-color: var(--dsw-alias-state-error-primary); }
      .ddj-dash-live[data-connection="down"] > i { background: var(--dsw-alias-state-error-primary); animation: ddj-pulse-breathe 1.2s ease-in-out infinite; }
      .ddj-dash-node-title { max-width: 100%; overflow: hidden; color: var(--dsw-alias-label-primary); font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }
      .ddj-dash-node-sub { max-width: 100%; overflow: hidden; color: var(--dsw-alias-label-secondary); font-size: 8px; text-overflow: ellipsis; white-space: nowrap; }
      .ddj-dash-card { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); }
      .ddj-dash-card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
      .ddj-dash-card-head b { font-size: 12px; }
      .ddj-dash-pipeline { display: flex; align-items: center; gap: 12px; }
      .ddj-dash-ring { position: relative; display: grid; place-items: center; width: 54px; height: 54px; flex: none; border-radius: 50%; background: conic-gradient(var(--dsw-alias-label-primary) calc(var(--ddj-dash-p) * 1%), var(--dsw-alias-bg-layer-2) 0); transition: background .4s ease; }
      .ddj-dash-ring::before { position: absolute; inset: 5px; border-radius: 50%; background: var(--dsw-alias-bg-layer-1); content: ''; }
      .ddj-dash-ring span { position: relative; font-size: 11px; font-weight: 650; color: var(--dsw-alias-label-primary); }
      .ddj-dash-pipeline-copy { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 3px; }
      .ddj-dash-pipeline-copy b { font-size: 12px; }
      .ddj-dash-pipeline-copy small { color: var(--dsw-alias-label-secondary); font-size: 9px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .ddj-dash-track { height: 4px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2); overflow: hidden; margin-top: 2px; }
      .ddj-dash-track > i { display: block; height: 100%; background: var(--dsw-alias-label-primary); transition: width .45s ease; }
      .ddj-dash-next { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; }
      .ddj-dash-todo { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0; list-style: none; }
      .ddj-dash-todo li { display: flex; align-items: flex-start; gap: 7px; padding: 5px 7px; border-radius: 7px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2); }
      .ddj-dash-todo-mark { width: 14px; flex: none; text-align: center; color: var(--dsw-alias-label-secondary); }
      .ddj-dash-todo-mark[data-tone="ok"] { color: var(--dsw-alias-state-success-primary); }
      .ddj-dash-todo-mark[data-tone="warn"] { color: var(--dsw-alias-state-warn-primary); }
      .ddj-dash-todo-copy { min-width: 0; }
      .ddj-dash-todo-copy b { display: block; font-size: 11px; font-weight: 550; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .ddj-dash-todo-copy small { color: var(--dsw-alias-label-secondary); font-size: 9px; }
      .ddj-dash-foot { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 9px; }
      .ddj-dash-status { display: flex; flex-wrap: wrap; gap: 6px; }
      .ddj-dash-status-item { display: inline-flex; align-items: center; gap: 5px; padding: 3px 8px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); font-size: 10px; color: var(--dsw-alias-label-secondary); }
      .ddj-dash-status-item em { font-style: normal; color: var(--dsw-alias-label-primary); }
      .ddj-dash-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-state-idle-primary); }
      .ddj-dash-dot[data-tone="ok"] { background: var(--dsw-alias-state-success-primary); }
      .ddj-dash-dot[data-tone="warn"] { background: var(--dsw-alias-state-warn-primary); }
      .ddj-dash-actions { display: flex; flex-wrap: wrap; gap: 6px; }

      .ddj-dash-head-actions { display: flex; gap: 2px; }
      .ddj-dash-warn { color: var(--dsw-alias-state-warn-primary); }
      .ddj-dash-card-critical { border-color: var(--dsw-alias-state-warn-primary); box-shadow: inset 3px 0 0 var(--dsw-alias-state-warn-primary); }
      .ddj-intake-list { display: flex; flex-direction: column; gap: 4px; margin: 6px 0 0; padding: 0; list-style: none; }
      .ddj-intake-list li { display: flex; align-items: flex-start; gap: 6px; padding: 5px 7px; border-radius: 7px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2); }
      .ddj-intake-list li[data-level="critical"] { border-color: var(--dsw-alias-state-warn-primary); }
      .ddj-intake-icon { flex: none; font-size: 11px; line-height: 1.5; }
      .ddj-intake-copy { min-width: 0; display: flex; flex-direction: column; gap: 1px; }
      .ddj-intake-copy b { font-size: 11px; font-weight: 550; }
      .ddj-intake-detail { color: var(--dsw-alias-label-secondary); font-size: 10px; line-height: 1.5; cursor: pointer; word-break: break-word; }
      .ddj-intake-action { color: var(--dsw-alias-label-secondary); font-size: 9px; font-style: normal; opacity: .85; }
      .ddj-dash-q-new { display: flex; gap: 6px; align-items: center; margin-top: 6px; }
      .ddj-dash-q-new input, .ddj-dash-q-discuss input, .ddj-dash-plan-form input, .ddj-dash-plan-form select {
        flex: 1; min-width: 0; padding: 5px 8px; border-radius: 7px;
        border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1);
        color: var(--dsw-alias-label-primary); font: inherit; font-size: 11px;
      }
      .ddj-dash-q-actions { display: flex; gap: 4px; flex-wrap: wrap; margin-top: 3px; }
      .ddj-dash-q-discuss { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin-top: 4px; }
      .ddj-dash-plan-form, .ddj-dash-plan-task { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin-top: 5px; }
      .ddj-dash-plan-task input { flex: 2; }
      .ddj-dash-plan-task select { flex: 1; }
      .ddj-dash-plan-preview { margin-top: 4px; padding: 5px 8px; border-radius: 7px; border: 1px dashed var(--dsw-alias-border-l1); }
      .ddj-dash-scenario-warn { margin: 6px 0 0; padding: 6px 9px; border-radius: 8px; border: 1px dashed var(--dsw-alias-state-warn-primary); color: var(--dsw-alias-state-warn-primary); font-size: 10px; line-height: 1.5; }
      .ddj-dash-failures { margin: 0; padding: 6px 9px; border-radius: 8px; border: 1px dashed var(--dsw-alias-state-warn-primary); color: var(--dsw-alias-state-warn-primary); font-size: 9px; line-height: 1.5; }
      .ddj-dash-failures ul { margin: 3px 0 0; padding-left: 14px; }
      .ddj-dash-gate { display: flex; flex-direction: column; gap: 2px; margin: 0; padding: 0 0 0 13px; color: var(--dsw-alias-state-warn-primary); font-size: 9px; line-height: 1.45; }
      .ddj-dash-detail { display: flex; flex-direction: column; gap: 8px; padding-top: 4px; border-top: 1px dashed var(--dsw-alias-border-l1); }
      .ddj-dash-controls { display: flex; flex-wrap: wrap; gap: 6px; }
      .ddj-dash-steps { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0; list-style: none; }
      .ddj-dash-steps li { display: flex; align-items: flex-start; gap: 7px; padding: 5px 7px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 7px; background: var(--dsw-alias-bg-layer-2); }
      .ddj-dash-steps li[data-status="current"], .ddj-dash-steps li[data-status="active"] { border-color: var(--dsw-alias-label-primary); }
      .ddj-dash-step-mark { width: 14px; flex: none; text-align: center; color: var(--dsw-alias-label-secondary); }
      .ddj-dash-steps li[data-status="done"] .ddj-dash-step-mark { color: var(--dsw-alias-state-success-primary); }
      .ddj-dash-steps li[data-status="current"] .ddj-dash-step-mark, .ddj-dash-steps li[data-status="active"] .ddj-dash-step-mark { color: var(--dsw-alias-label-primary); }
      .ddj-dash-step-copy { min-width: 0; }
      .ddj-dash-step-copy b { display: block; font-size: 11px; font-weight: 550; }
      .ddj-dash-step-copy small { color: var(--dsw-alias-label-secondary); font-size: 9px; }
      .ddj-dash-plans { display: flex; flex-direction: column; gap: 4px; }
      .ddj-dash-plan { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; padding: 4px 7px; border-radius: 6px; background: var(--dsw-alias-bg-layer-2); }
      .ddj-dash-plan b { font-size: 11px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .ddj-dash-plan small { color: var(--dsw-alias-label-secondary); font-size: 9px; white-space: nowrap; }
      .ddj-dash-metrics { display: flex; flex-wrap: wrap; gap: 12px; font-size: 11px; color: var(--dsw-alias-label-secondary); }
      .ddj-dash-metrics b { color: var(--dsw-alias-label-primary); font-size: 14px; }
      .ddj-dash-mini { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0; list-style: none; }
      .ddj-dash-mini li { display: flex; align-items: baseline; gap: 6px; padding: 4px 7px; border-radius: 6px; background: var(--dsw-alias-bg-layer-2); font-size: 10px; }
      .ddj-dash-mini li span:last-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dsw-alias-label-secondary); }

      .ddj-dash-audit-block { display: flex; flex-direction: column; gap: 4px; padding: 6px 0; border-top: 1px dashed var(--dsw-alias-border-l1); }
      .ddj-dash-audit-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
      .ddj-dash-audit-head b { font-size: 11px; }
      .ddj-dash-tags { display: flex; flex-wrap: wrap; gap: 4px; }
      .ddj-dash-check { display: flex; align-items: center; gap: 6px; font-size: 11px; color: var(--dsw-alias-label-secondary); }
      .ddj-dash-key { display: flex; flex-direction: column; gap: 4px; }
      .ddj-dash-key code { display: block; padding: 5px 8px; border-radius: 6px; background: var(--dsw-alias-bg-base); border: 1px solid var(--dsw-alias-border-l1); font-size: 11px; word-break: break-all; }

      /* 三层视觉统一：卡片对齐、图标、细节动效 */
      .ddj-dash-card-title { display: flex; align-items: center; gap: 6px; min-width: 0; }
      .ddj-dash-card-title b { font-size: 12px; }
      .ddj-dash-card-icon { font-size: 13px; line-height: 1; filter: saturate(.9); }
      .ddj-rb-icon { font-size: 14px; line-height: 1; }
      .ddj-rb-bar strong { font-size: 13px; }
      .ddj-rail { background: linear-gradient(180deg, color-mix(in srgb, var(--dsw-alias-bg-layer-1) 88%, transparent), transparent 62%); }
      .ddj-brand-mark { position: relative; }
      .ddj-brand-mark::after { position: absolute; inset: -5px; border-radius: 13px; background: radial-gradient(circle at 32% 22%, color-mix(in srgb, var(--dsw-alias-brand-primary) 22%, transparent), transparent 70%); content: ''; pointer-events: none; }
      .ddj-workspace { position: relative; }
      .ddj-dash { gap: 12px; }
      .ddj-dash-card, .ddj-dash-kpi { border-radius: 11px; }
      .ddj-dash-card-head { margin-bottom: 2px; }
      .ddj-dash-card-head > .ddj-row:last-child { flex: none; }
      .ddj-dash-metrics { align-items: baseline; }
      .ddj-pulse-track > i, .ddj-dash-track > i { background: linear-gradient(90deg, var(--dsw-alias-label-primary), color-mix(in srgb, var(--dsw-alias-label-primary) 55%, transparent)); }
      .ddj-rb-section { transition: border-color .15s ease; }
      .ddj-rb-section:hover { border-color: var(--dsw-alias-border-l2); }
      .ddj-rb-section > summary { list-style: none; display: flex; align-items: center; gap: 6px; }
      .ddj-rb-section > summary::-webkit-details-marker { display: none; }
      .ddj-rb-section > summary::before { content: '▸'; color: var(--dsw-alias-label-secondary); font-size: 10px; transition: transform .15s ease; }
      .ddj-rb-section[open] > summary::before { transform: rotate(90deg); }

      /* 全局控制：最多两列、卡片等宽、内容限高滚动、杜绝重叠 */
      .ddj-workspace-bar { padding: 10px 20px; min-height: 54px; }
      .ddj-module-body { padding: 14px 20px 32px; }
      .ddj-module-body > div { max-width: none; margin: 0; }
      .ddj-module-body > .ddj-grid {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: 8px;
        align-items: start;
        align-content: start;
        grid-auto-flow: row;
      }
      .ddj-module-body > .ddj-grid > .ddj-card {
        grid-column: auto !important;  /* 取消整行大卡：最多两列，每张卡半宽 */
        display: flex;
        flex-direction: column;
        width: 100%;
        max-width: 100%;
        min-width: 0;
        height: auto;
        max-height: none;
        overflow: hidden;
        padding: 10px 12px;
        box-shadow: none;
      }
      .ddj-module-body > .ddj-grid > .ddj-card:hover { transform: none; box-shadow: none; }
      .ddj-module-body > .ddj-grid > .ddj-card[data-collapsed="true"] { height: 44px; min-height: 44px; padding: 6px 12px; }
      .ddj-module-body > .ddj-grid > .ddj-card[data-collapsed="true"] .ddj-card-head { margin-bottom: 0; }
      .ddj-module-body .ddj-card-head { margin-bottom: 6px; }
      .ddj-module-body .ddj-card-head h3 { font-size: 11px; }
      .ddj-module-body .ddj-card-head p { font-size: 9px; margin-top: 1px; line-height: 1.35; }
      .ddj-module-body .ddj-card-head { flex: none; }
      .ddj-module-body .ddj-card-body { flex: 1 1 auto; min-width: 0; max-height: 46vh; min-height: 0; overflow: auto; font-size: 11px; scrollbar-width: thin; }
      .ddj-module-body .ddj-card-body > * { min-width: 0; }
      .ddj-module-body .ddj-card .ddj-split,
      .ddj-module-body .ddj-card .ddj-grid { grid-template-columns: 1fr; }
      .ddj-module-body .ddj-table-wrap { max-width: 100%; overflow-x: auto; }
      .ddj-module-body pre, .ddj-module-body code { max-width: 100%; overflow-x: auto; }
      .ddj-module-body .ddj-item { font-size: 11px; padding: 5px 8px; }
      .ddj-module-body .ddj-kv dt { font-size: 10px; }
      .ddj-module-body .ddj-kv dd { font-size: 11px; }
      .ddj-card { padding: 14px 16px; }
      .ddj-card-head { margin-bottom: 8px; }
      .ddj-card-head h3 { font-size: 13px; }
      .ddj-card-head p { margin-top: 3px; font-size: 11px; }
      .ddj-empty { padding: 18px 0; }
      .ddj-loading { padding: 20px 0; }
      .ddj-note { margin: 8px 0 0; }
      .ddj-grid { gap: 12px; }
      .ddj-split { gap: 12px; }
      .ddj-item { padding: 8px 10px; }
      .ddj-rb { padding: 8px 10px 40px; }
      .ddj-rb .ddj-card { padding: 12px; }
      .ddj-rb .ddj-grid { grid-template-columns: 1fr; gap: 10px; }
      .ddj-rb .ddj-card-head { margin-bottom: 6px; }
      .ddj-dash { gap: 10px; }
      .ddj-dash-card { padding: 10px 12px; }
      .ddj-dash-kpi { padding: 8px 10px; }
      .ddj-dash-kpi-num { font-size: 18px; }
      .ddj-dash-actions { padding-top: 2px; }
      @media (max-width: 900px) {
        .ddj-module-body > .ddj-grid { grid-template-columns: 1fr; }
        .ddj-module-body { padding: 12px 12px 28px; }
        .ddj-workspace-bar { padding: 10px 12px; }
        .ddj-module-body > .ddj-grid > .ddj-card { height: auto !important; max-height: none !important; }
        .ddj-module-body .ddj-card-body { max-height: none; }
      }

      /* 通用视觉打磨：对齐、微动效 */
      @keyframes ddj-fade-up { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
      @keyframes ddj-pop-in { from { opacity: 0; transform: translateY(-4px) scale(.99); } to { opacity: 1; transform: none; } }
      @keyframes ddj-pulse-breathe { 0%, 100% { opacity: .55; transform: scale(.86); } 50% { opacity: 1; transform: scale(1.08); } }
      .ddj-module-body > *, .ddj-rb > *, .ddj-cv-shell > * { animation: ddj-fade-up .2s ease-out both; }
      .ddj-card { transition: border-color .16s ease, box-shadow .16s ease; }
      .ddj-card:hover { border-color: var(--dsw-alias-border-l2); }
      .ddj-card-head { align-items: baseline; }
      .ddj-btn { transition: background-color .15s ease, border-color .15s ease, color .15s ease, filter .15s ease, transform .12s ease; }
      .ddj-btn:active:not(:disabled) { transform: translateY(1px); }
      .ddj-item { transition: border-color .15s ease, transform .15s ease, background-color .15s ease; }
      .ddj-item:hover { border-color: var(--dsw-alias-border-l2); }
      .ddj-nav-btn { transition: background-color .15s ease, color .15s ease, transform .12s ease; }
      .ddj-nav-btn:hover { transform: translateX(1px); }
      .ddj-workspace-bar::after { content: ''; position: absolute; right: 0; bottom: -1px; left: 0; height: 1px; background: linear-gradient(90deg, transparent, var(--dsw-alias-brand-primary), transparent); opacity: .35; }
      .ddj-workspace-actions { align-items: center; gap: 8px; }
      .ddj-grid { align-items: stretch; }
      .ddj-card > * + * { margin-top: 8px; }
      @media (prefers-reduced-motion: reduce) {
        *, *::before, *::after { animation-duration: .001ms !important; animation-iteration-count: 1 !important; transition-duration: .001ms !important; }
      }

      .ddj-rb { padding: 10px 10px 48px; font-size: 12px; }
      .ddj-rb .ddj-card { padding: 12px; }
      .ddj-rb .ddj-big { font-size: 20px; }
      .ddj-rb .ddj-grid { grid-template-columns: 1fr; }
      .ddj-rb .ddj-split { grid-template-columns: 1fr; }
      .ddj-rb-section { border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; padding: 8px 10px; margin-bottom: 10px; background: var(--dsw-alias-bg-layer-1); }
      .ddj-rb-section > summary { cursor: pointer; font-weight: 600; }
      .ddj-rb-bar { display: flex; gap: 6px; align-items: center; margin-bottom: 10px; }

      /* ── 2026-11-07 视觉精修：层级、焦点与动效 ───────────────── */
      .ddj-card {
        background: linear-gradient(180deg, color-mix(in srgb, var(--dsw-alias-bg-layer-1) 92%, var(--dsw-alias-bg-layer-2)), var(--dsw-alias-bg-layer-1));
        box-shadow: inset 0 1px 0 color-mix(in srgb, var(--dsw-alias-label-primary) 5%, transparent);
      }
      .ddj-card-head { padding-bottom: 8px; margin-bottom: 10px; border-bottom: 1px dashed var(--dsw-alias-border-l1); }
      .ddj-card-hicon { color: var(--dsw-alias-label-secondary); transition: color .15s ease, border-color .15s ease; }
      .ddj-card:hover .ddj-card-hicon { color: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-border-l2); }
      .ddj-btn { border-radius: 9px; font-size: 12px; }
      .ddj-btn:focus-visible, .ddj-nav-btn:focus-visible, .ddj-dash-node:focus-visible,
      .ddj-pulse-icon:focus-visible, .ddj-pulse-section-toggle:focus-visible {
        outline: 2px solid var(--dsw-alias-label-primary);
        outline-offset: 2px;
      }
      .ddj-nav-btn[data-active="true"] {
        background: linear-gradient(135deg, color-mix(in srgb, var(--dsw-alias-label-primary) 10%, transparent), transparent);
      }
      .ddj-dash-loop { position: relative; }
      .ddj-dash-loop::after {
        position: absolute; top: 12px; left: 12%; z-index: 0; height: 2px; width: var(--ddj-loop-p, 0%);
        max-width: 76%; border-radius: 999px; content: '';
        background: linear-gradient(90deg, var(--dsw-alias-state-success-primary), var(--dsw-alias-label-primary));
        transition: width .45s ease;
      }
      .ddj-dash-node { border-radius: 10px; transition: background-color .15s ease; }
      .ddj-dash-node:hover { background: color-mix(in srgb, var(--dsw-alias-label-primary) 5%, transparent); }
      .ddj-dash-node[data-done="true"] .ddj-dash-node-num { color: var(--dsw-alias-state-success-primary); }
      .ddj-dash-node-num { font-variant-numeric: tabular-nums; letter-spacing: -.01em; }
      .ddj-dash-card {
        background: linear-gradient(180deg, color-mix(in srgb, var(--dsw-alias-bg-layer-1) 94%, var(--dsw-alias-bg-layer-2)), var(--dsw-alias-bg-layer-1));
      }
      .ddj-dash-card-head b { letter-spacing: .02em; }
      .ddj-dash-metrics b, .ddj-dash-kpi-num { font-variant-numeric: tabular-nums; }
      .ddj-rb-bar { position: sticky; top: 0; z-index: 3; padding: 6px 2px 8px; background: color-mix(in srgb, var(--dsw-alias-bg-base) 92%, transparent); backdrop-filter: blur(10px); }
      .ddj-pulse-panel {
        background: linear-gradient(180deg, color-mix(in srgb, var(--dsw-alias-bg-overlay) 90%, var(--dsw-alias-bg-layer-2)), var(--dsw-alias-bg-overlay));
        box-shadow: 0 16px 44px rgba(0, 0, 0, .32);
      }
      .ddj-pulse-section-head { padding-bottom: 5px; border-bottom: 1px dashed var(--dsw-alias-border-l1); }
      .ddj-pulse-bar { box-shadow: 0 1px 0 color-mix(in srgb, var(--dsw-alias-label-primary) 6%, transparent) inset; }

    `

    function StyleSheet() {
      return h('style', { 'data-ddj-workbench': '' }, theStyles + shellStyles)
    }

    function initialRailCollapsed() {
      try {
        return window.localStorage.getItem(RAIL_STORAGE_KEY) === 'true'
      } catch {
        return false
      }
    }

    function moduleById(id) {
      return MODULES.find((module) => module.id === id)
    }

    function useBackendPulse() {
      const [pulse, setPulse] = useState({ loading: true, data: null })
      const [tick, setTick] = useState(0)
      useEffect(() => {
        let alive = true
        const load = () => {
          ddjApi('/api/status')
            .then((data) => alive && setPulse({ loading: false, data }))
            .catch(() => alive && setPulse({ loading: false, data: null }))
        }
        load()
        const timer = setInterval(() => {
          if (!document.hidden) load()
        }, 30000)
        return () => {
          alive = false
          clearInterval(timer)
        }
      }, [tick])
      return Object.assign({}, pulse, { reload: () => setTick((value) => value + 1) })
    }

    /** 后端连接健康：ddjApi 事件 + /api/health 定时探活，供顶部状态灯使用。 */
    function useBackendHealth() {
      const [health, setHealth] = useState({ ok: backendHealth.ok, checking: true, at: 0, detail: null })
      useEffect(() => {
        let alive = true
        const apply = (ok, detail) => {
          if (alive) setHealth({ ok: !!ok, checking: false, at: Date.now(), detail: detail || null })
        }
        const ping = () => {
          ddjApi('/api/health', { timeoutMs: 5000, retry: 0 })
            .then((data) => apply(true, data))
            .catch((error) => apply(false, { error: String((error && (error.message || error)) || 'network error') }))
        }
        ping()
        const timer = setInterval(() => {
          if (!document.hidden) ping()
        }, 20000)
        const onHealth = (event) => apply(!!(event.detail && event.detail.ok), event.detail)
        window.addEventListener(BACKEND_HEALTH_EVENT, onHealth)
        window.addEventListener('focus', ping)
        return () => {
          alive = false
          clearInterval(timer)
          window.removeEventListener(BACKEND_HEALTH_EVENT, onHealth)
          window.removeEventListener('focus', ping)
        }
      }, [])
      return health
    }

    // ── 左侧栏主面板：全局控制 ───────────────────────────────────────────────

    function GlobalWorkbenchPage() {
      const [active, setActive] = useState('settings')
      const [collapsed, setCollapsed] = useState(initialRailCollapsed)
      const pulse = useBackendPulse()
      const items = GLOBAL_MODULES.map(([id, icon, label, hint]) => ({ id, icon, label, hint, module: moduleById(id) })).filter((item) => item.module)
      const current = items.find((item) => item.id === active) || items[0]
      const rememberCollapsed = (next) => {
        setCollapsed(next)
        try {
          window.localStorage.setItem(RAIL_STORAGE_KEY, String(next))
        } catch {
          /* ignore */
        }
      }
      return h(
        'div',
        { className: 'ddj-root' },
        h(StyleSheet),
        h(
          'div',
          { className: 'ddj-workbench', 'data-collapsed': String(collapsed) },
          h(
            'aside',
            { className: 'ddj-rail', 'aria-label': '叮咚鸡全局控制' },
            h(
              'button',
              { type: 'button', className: 'ddj-brand', title: '全局控制', onClick: () => setActive(items.length ? items[0].id : '') },
              h('span', { className: 'ddj-brand-mark' }, h(WorkbenchIcon, { size: 22, active: true })),
              h('span', { className: 'ddj-brand-copy' }, h('b', null, '叮咚鸡'), h('small', null, '全局控制 · 项目在右侧')),
            ),
            h('div', { className: 'ddj-rail-rule' }),
            h('div', { className: 'ddj-nav-label' }, '全局'),
            h(
              'nav',
              { className: 'ddj-nav', 'aria-label': '全局控制导航' },
              items.map((item) =>
                h(
                  'button',
                  {
                    key: item.id,
                    type: 'button',
                    className: 'ddj-nav-btn',
                    'data-active': String(current && current.id === item.id),
                    'data-module': item.id,
                    title: collapsed ? `${item.label} · ${item.hint}` : item.hint,
                    onClick: () => setActive(item.id),
                  },
                  h('span', { className: 'ddj-nav-icon', 'aria-hidden': 'true' }, item.icon),
                  h('span', { className: 'ddj-nav-copy' }, h('b', null, item.label), h('small', null, item.hint)),
                ),
              ),
            ),
            h(
              'div',
              { className: 'ddj-rail-footer' },
              h(
                'button',
                { type: 'button', className: 'ddj-nav-btn', title: '打开 DSH 对话', onClick: () => runtime.openChat() },
                h('span', { className: 'ddj-nav-icon', 'aria-hidden': 'true' }, '💬'),
                h('span', { className: 'ddj-nav-copy' }, h('b', null, '对话'), h('small', null, '返回 DSH Chat')),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'ddj-nav-btn',
                  title: collapsed ? '展开侧边栏' : '收起侧边栏',
                  'aria-expanded': String(!collapsed),
                  onClick: () => rememberCollapsed(!collapsed),
                },
                h('span', { className: 'ddj-nav-icon', 'aria-hidden': 'true' }, collapsed ? '»' : '«'),
                h('span', { className: 'ddj-nav-copy' }, h('b', null, collapsed ? '展开' : '收起'), h('small', null, '导航栏')),
              ),
            ),
          ),
          h(
            'section',
            { className: 'ddj-workspace' },
            h(
              'header',
              { className: 'ddj-workspace-bar' },
              h(
                'div',
                { className: 'ddj-workspace-identity' },
                h('span', { className: 'ddj-workspace-dot', 'data-online': String(!!pulse.data) }),
                h(
                  'div',
                  { className: 'ddj-workspace-copy' },
                  h('div', { className: 'ddj-workspace-name' }, current ? current.label : '全局控制'),
                  h('div', { className: 'ddj-workspace-meta' }, (current && current.hint ? current.hint + ' · ' : '') + (pulse.loading ? '读取后端状态…' : pulse.data ? '后端已连接 · 项目面板在右侧栏' : '后端未连接') + ' · v0.6.0'),
                ),
              ),
              h(
                'div',
                { className: 'ddj-workspace-actions' },
                h('button', { type: 'button', className: 'ddj-btn ddj-btn-ghost', title: '按最近活跃会话同步项目工作区并刷新', onClick: () => { void syncWorkspaceFromSession(readActiveSessionId(), true, 'global-refresh'); if (pulse && pulse.reload) pulse.reload() } }, '刷新'),
                h('button', { type: 'button', className: 'ddj-btn ddj-btn-ghost', title: '打开右侧项目仪表盘', onClick: () => runtime.openTab('ddj-dashboard') }, '项目面板'),
                h('button', { type: 'button', className: 'ddj-btn ddj-btn-ghost', title: '打开对话', onClick: () => runtime.openChat() }, '对话'),
              ),
            ),
            h(
              'main',
              { className: 'ddj-module-body' },
              current ? h(current.module.View, { key: current.module.id, onChat: runtime.openChat, onNavigate: setActive, initialScope: 'global' }) : h(Empty, null, '没有可用模块'),
            ),
          ),
        ),
      )
    }

    // ── 中部对话条：标题栏 chip + 对话区上方可调尺寸面板 ────────────────

    const PULSE_EVENT = 'ddj:pulse-toggle'
    const PULSE_MODE_KEY = 'dsh-ddj-pulse.mode'
    const PULSE_SIZE_KEY = 'dsh-ddj-pulse.size'

    function emitPulse(open) {
      try {
        window.dispatchEvent(new CustomEvent(PULSE_EVENT, { detail: { open } }))
      } catch {
        /* ignore */
      }
    }

    function readPulseMode() {
      try {
        return window.localStorage.getItem(PULSE_MODE_KEY) === 'flow' ? 'flow' : 'top'
      } catch {
        return 'top'
      }
    }

    function usePulseOpen() {
      const [open, setOpenState] = useState(false)
      useEffect(() => {
        const onToggle = (event) => {
          if (event && event.detail && typeof event.detail.open === 'boolean') setOpenState(event.detail.open)
        }
        window.addEventListener(PULSE_EVENT, onToggle)
        return () => window.removeEventListener(PULSE_EVENT, onToggle)
      }, [])
      return [
        open,
        (next) => {
          const value = typeof next === 'function' ? next(open) : next
          setOpenState(value)
          emitPulse(value)
        },
      ]
    }

    const PULSE_REFRESH_EVENT = 'ddj:pulse-refresh'
    const PULSE_TTL_MS = 20000
    const pulseCache = { at: 0, data: null, promise: null }

    /**
     * 闭环快照：对话区闭环条（strip/dock）与右侧栏仪表盘共用同一份缓存，
     * 同一轮渲染里 `/api/pipeline/status`、`/api/questions`、`/api/v1/research/objects`、
     * `/api/v1/research/schedule`、`/api/conclusions` 各只请求一次。
     * 用 `/objects` 而非 `/plans` 取计划，是为了让仪表盘与闭环条看到同一份对象集。
     */
    function fetchPulseData() {
      return Promise.all([
        ddjApi('/api/pipeline/status'),
        ddjApi('/api/questions'),
        ddjApi('/api/v1/research/objects'),
        ddjApi('/api/v1/research/schedule'),
        ddjApi('/api/conclusions'),
      ]).then(([pipeline, questions, objects, schedule, conclusions]) => {
        const objectList = objects.objects || []
        return {
          pipeline: pipeline.pipeline || null,
          workspace: pipeline.workspace || '',
          // 场景/步骤元信息在 /api/pipeline/status 顶层，随快照一起带给仪表盘与闭环条
          pipelineMeta: {
            scenario: pipeline.scenario || '',
            supported: pipeline.scenario_supported,
            stepsTotal: pipeline.steps_total,
            stepsWithArtifacts: pipeline.steps_with_artifacts,
            customSteps: pipeline.custom_steps,
            warning: pipeline.scenario_warning || '',
          },
          questions: questions.questions || [],
          summary: questions.summary || null,
          gate: questions.gate || null,
          objects: objectList,
          planObjects: objectList.filter((item) => item.type === 'plan' || (item.payload && item.payload.workflow_kind === 'plan')),
          schedule: schedule || null,
          conclusions: conclusions.conclusions || [],
        }
      })
    }

    /** 缓存命中直接复用；并发调用共享同一个 promise（避免 strip + dock + 仪表盘各取一遍）。 */
    function sharedPulse(force) {
      if (force) pulseCache.at = 0
      if (pulseCache.data && Date.now() - pulseCache.at < PULSE_TTL_MS) return Promise.resolve(pulseCache.data)
      if (!pulseCache.promise) {
        pulseCache.promise = fetchPulseData()
          .then((data) => {
            pulseCache.data = data
            pulseCache.at = Date.now()
            pulseCache.promise = null
            return data
          })
          .catch((error) => {
            pulseCache.promise = null
            throw error
          })
      }
      return pulseCache.promise
    }

    function requestPulseRefresh() {
      pulseCache.at = 0
      try {
        window.dispatchEvent(new CustomEvent(PULSE_REFRESH_EVENT))
      } catch {
        /* ignore */
      }
    }

    function useResearchPulse() {
      const [state, setState] = useState({ loading: true, error: null, data: null })
      const [tick, setTick] = useState(0)
      useEffect(() => {
        let alive = true
        sharedPulse()
          .then((data) => {
            if (alive) setState({ loading: false, error: null, data })
          })
          .catch((error) => {
            if (alive) setState({ loading: false, data: null, error })
          })
        return () => {
          alive = false
        }
      }, [tick])
      useEffect(() => {
        const onRefresh = () => setTick((value) => value + 1)
        window.addEventListener(PULSE_REFRESH_EVENT, onRefresh)
        return () => window.removeEventListener(PULSE_REFRESH_EVENT, onRefresh)
      }, [])
      return { state, reload: requestPulseRefresh }
    }

    function pulseFacts(state) {
      if (!state.data) return null
      const data = state.data
      const pipeline = data.pipeline || {}
      const steps = pipeline.steps || []
      const current = steps.find((step) => step.id === pipeline.current_step)
      const done = steps.filter((step) => step.status === 'done').length
      const gateOk = !!(data.gate && data.gate.ok)
      const plans = data.planObjects.length
      const claims = data.conclusions
      const unresolved = claims.filter((item) => item.status !== 'supported')
      const attention = data.schedule && data.schedule.job && ['active', 'blocked', 'interrupted', 'dispatching'].includes(data.schedule.job.status)
      const nextStage = attention || !gateOk ? 'questions' : !plans ? 'plans' : !claims.length ? 'results' : unresolved.length ? 'results' : 'continuation'
      const stages = [
        { id: 'questions', title: '科学问题', detail: `${data.summary ? data.summary.total || 0 : 0} 个问题`, tab: 'ddj-dashboard' },
        { id: 'plans', title: '计划管线', detail: `${plans} 个任务计划`, tab: 'ddj-dashboard' },
        { id: 'results', title: '结论成果', detail: `${claims.length} 条结论`, tab: 'ddj-conclusions' },
        { id: 'continuation', title: '后续再研究', detail: '写作与下一轮', tab: 'ddj-manuscript' },
      ]
      return { pipeline, steps, current, done, gateOk, plans, claims, unresolved, stages, nextStage, pct: steps.length ? Math.round((done / steps.length) * 100) : 0, attention }
    }

    function PulsePanel({ facts, state, reload, mode, onMode, onClose }) {
      const panelRef = useRef(null)
      const [pipelineOpen, setPipelineOpen] = useState(() => {
        try {
          return window.localStorage.getItem('dsh-ddj-pulse.pipeline-open') !== 'false'
        } catch {
          return true
        }
      })
      const togglePipeline = () => {
        setPipelineOpen((value) => {
          try {
            window.localStorage.setItem('dsh-ddj-pulse.pipeline-open', String(!value))
          } catch {
            /* ignore */
          }
          return !value
        })
      }
      const nextIndex = facts ? facts.stages.findIndex((stage) => stage.id === facts.nextStage) : -1
      useEffect(() => {
        const node = panelRef.current
        if (!node || mode !== 'top' || typeof ResizeObserver === 'undefined') return undefined
        const sizeKey = PULSE_SIZE_KEY + '.top'
        try {
          const saved = JSON.parse(window.localStorage.getItem(sizeKey) || 'null')
          if (saved && saved.width && saved.height) {
            node.style.width = saved.width + 'px'
            node.style.height = saved.height + 'px'
          }
        } catch {
          /* ignore */
        }
        const observer = new ResizeObserver(() => {
          try {
            if (node.offsetWidth > 0 && node.offsetHeight > 0) {
              window.localStorage.setItem(sizeKey, JSON.stringify({ width: node.offsetWidth, height: node.offsetHeight }))
            }
          } catch {
            /* ignore */
          }
        })
        observer.observe(node)
        return () => observer.disconnect()
      }, [mode])
      const steps = facts ? facts.steps : []
      return h(
        'section',
        { ref: panelRef, className: 'ddj-pulse-panel', 'data-mode': mode, role: 'region', 'aria-label': '叮咚鸡研究闭环' },
        h(StyleSheet),
        h(
          'header',
          { className: 'ddj-pulse-panel-head' },
          h('span', { className: 'ddj-dash-card-icon', 'aria-hidden': 'true' }, '🧭'),
          h('b', null, '研究闭环'),
          h('span', { className: 'ddj-pulse-panel-sub' }, facts ? `${facts.pipeline.project || (state.data && state.data.workspace) || '当前项目'} · ${facts.pipeline.scenario || '未启动管线'}` : state.loading ? '正在读取项目状态' : '后端未连接'),
          h('button', { type: 'button', className: 'ddj-pulse-icon', title: mode === 'top' ? '停靠到输入框上方（流式）' : '浮到对话区上方', onClick: onMode }, mode === 'top' ? '⇩' : '⇧'),
          h('button', { type: 'button', className: 'ddj-pulse-icon', title: '同步工作区并刷新', onClick: () => { void syncWorkspaceFromSession(activeSessionId, true); reload() } }, '↻'),
          h('button', { type: 'button', className: 'ddj-pulse-icon', title: '收起（Esc）', onClick: onClose }, '✕'),
        ),
        state.error ? h(Note, { tone: 'warn' }, '读取失败：' + String(state.error.message || state.error)) : null,
        facts
          ? h(
              'div',
              { className: 'ddj-pulse-body' },
              // 2026-11-25：4 个阶段芯片（纯跳转）已删除，阶段信息看仪表盘卡片
              h(
                'div',
                { className: 'ddj-pulse-progress' },
                h('div', { className: 'ddj-pulse-progress-top' }, h('span', null, facts.current ? '当前：' + facts.current.label : '尚未启动管线'), h('em', null, facts.done + '/' + facts.steps.length + ' 步 · ' + facts.pct + '%')),
                h('div', { className: 'ddj-pulse-track' }, h('i', { style: { width: facts.pct + '%' } })),
              ),
              h(
                'div',
                { className: 'ddj-pulse-pipeline' },
                h(
                  'div',
                  { className: 'ddj-pulse-section-head' },
                  h('div', { className: 'ddj-pulse-section-title' }, '管线内容'),
                  h('button', {
                    type: 'button',
                    className: 'ddj-pulse-section-toggle',
                    'aria-expanded': String(pipelineOpen),
                    title: pipelineOpen ? '收起管线内容' : '展开管线内容',
                    onClick: togglePipeline,
                  }, pipelineOpen ? '收起 ▴' : '展开 ▾'),
                ),
                pipelineOpen && steps.length
                  ? h(
                      'ol',
                      { className: 'ddj-pulse-steps' },
                      steps.map((step, index) =>
                        h(
                          'li',
                          { key: step.id, 'data-status': step.status },
                          h('span', { className: 'ddj-pulse-step-mark', 'aria-hidden': 'true' }, step.status === 'done' ? '✓' : step.status === 'current' || step.status === 'active' ? '▶' : '○'),
                          h(
                            'div',
                            { className: 'ddj-pulse-step-copy' },
                            h('b', null, step.label || step.id),
                            h('small', null, [step.module, String(index + 1) + '/' + steps.length, step.status === 'current' || step.status === 'active' ? '当前步骤' : step.status === 'done' ? '已完成' : '待开始'].filter(Boolean).join(' · ')),
                          ),
                        ),
                      ),
                    )
                  : pipelineOpen
                    ? h(Empty, null, '尚未启动管线')
                    : null,
              ),
              facts.current && facts.current.required_artifacts && facts.current.required_artifacts.length
                ? h('p', { className: 'ddj-pulse-note' }, '当前步骤必需产物：' + facts.current.required_artifacts.join('、'))
                : null,
            )
          : h(Spinner),
      )
    }

    /** 标题栏 chip：开合面板；面板默认浮在对话区上方，可拖拽/记住尺寸。 */
    const WORKSPACE_EVENT = 'ddj:workspace-changed'
    let workspaceSyncTicket = 0

    async function resolveSessionWorkspace(sessionId) {
      const query = sessionId ? '?sessionId=' + encodeURIComponent(sessionId) : ''
      // 优先走后端控制面（无需重启 DSH 宿主即可热生效），旧后端/旧宿主时回退 /ddj-host。
      try {
        return await ddjApi('/api/workspace-resolve' + query)
      } catch (error) {
        const response = await fetch('/ddj-host/workspace-resolve' + query, {
          headers: { accept: 'application/json', 'x-ddj-workbench': '1' },
        })
        if (!response.ok) throw new Error('workspace-resolve HTTP ' + response.status)
        return response.json()
      }
    }

    let workspaceWatcher = null
    let workspaceWatcherCount = 0
    let workspaceWatcherSession = ''

    /** 读取 DSH 客户端持久化的“当前会话”（dsh.sessions.current）；切换对话/标签页时更新。 */
    function readActiveSessionId() {
      const uuidPattern = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
      try {
        const raw = window.localStorage.getItem('dsh.sessions.current') || ''
        const direct = raw.match(uuidPattern)
        if (direct) return direct[0]
      } catch {
        /* storage unavailable */
      }
      try {
        for (let index = 0; index < window.localStorage.length; index += 1) {
          const key = window.localStorage.key(index) || ''
          if (!/sessions[._-]?current/i.test(key)) continue
          const match = (window.localStorage.getItem(key) || '').match(uuidPattern)
          if (match) return match[0]
        }
      } catch {
        /* ignore */
      }
      return ''
    }

    async function syncWorkspaceFromSession(sessionId, force, source) {
      const ticket = ++workspaceSyncTicket
      try {
        const resolved = await resolveSessionWorkspace(sessionId || '')
        if (!resolved || !resolved.ok || !resolved.workspace) return null
        if (ticket !== workspaceSyncTicket) return null
        const status = await ddjApi('/api/pipeline/status').catch(() => null)
        if (!force && status && status.workspace === resolved.workspace) return resolved.workspace
        await ddjApi('/api/set-context', { method: 'POST', body: { path: resolved.workspace, source: source || 'ui', sessionId: resolved.sessionId || '' } })
        if (ticket !== workspaceSyncTicket) return null
        try {
          window.dispatchEvent(new CustomEvent(WORKSPACE_EVENT, { detail: resolved }))
        } catch {
          /* ignore */
        }
        return resolved.workspace
      } catch (error) {
        console.warn('ddj-workbench: 工作区同步失败', error)
        return null
      }
    }

    async function verifyWorkspace(sessionId) {
      try {
        const resolved = await resolveSessionWorkspace(sessionId)
        if (!resolved || !resolved.ok || !resolved.workspace) return
        const status = await ddjApi('/api/pipeline/status').catch(() => null)
        if (status && status.workspace === resolved.workspace) return
        await ddjApi('/api/set-context', { method: 'POST', body: { path: resolved.workspace, source: 'watcher-verify', sessionId: resolved.sessionId || '' } })
        try {
          window.dispatchEvent(new CustomEvent(WORKSPACE_EVENT, { detail: resolved }))
        } catch {
          /* ignore */
        }
      } catch (error) {
        console.warn('ddj-workbench: 工作区校验失败', error)
      }
    }

    /** 唯一工作区同步循环：只跟随 dsh.sessions.current，不受已挂载组件的旧 props 影响。 */
    function startWorkspaceWatcher() {
      if (workspaceWatcher) return
      const tick = () => {
        if (typeof document !== 'undefined' && document.hidden) return
        const current = readActiveSessionId()
        if (current) {
          if (current !== workspaceWatcherSession) {
            workspaceWatcherSession = current
            workspaceWatcherCount = 0
            void syncWorkspaceFromSession(current, false, 'watcher')
            return
          }
          workspaceWatcherCount += 1
          if (workspaceWatcherCount % 8 === 0) void verifyWorkspace(current)
        }
      }
      workspaceWatcher = setInterval(tick, 2000)
      try {
        window.addEventListener('focus', tick)
        document.addEventListener('visibilitychange', () => {
          if (!document.hidden) tick()
        })
      } catch {
        /* ignore */
      }
      tick()
    }

    function ConversationPulseStrip(props) {
      const sessionId = props && props.sessionId
      useEffect(() => {
        const timer = setInterval(() => {
          if (!document.hidden) requestPulseRefresh()
        }, 30000)
        return () => clearInterval(timer)
      }, [])
      const [open, setOpen] = usePulseOpen()
      const [mode, setMode] = useState(readPulseMode)
      const wrapRef = useRef(null)
      const [anchor, setAnchor] = useState(null)
      const { state, reload } = useResearchPulse()
      const facts = pulseFacts(state)
      const nextIndex = facts ? facts.stages.findIndex((stage) => stage.id === facts.nextStage) : -1
      const nextStage = facts && nextIndex >= 0 ? facts.stages[nextIndex] : null
      const tone = state.error ? 'error' : facts && facts.current ? 'active' : 'idle'
      useEffect(() => {
        const syncMode = () => setMode(readPulseMode())
        window.addEventListener(PULSE_EVENT, syncMode)
        return () => window.removeEventListener(PULSE_EVENT, syncMode)
      }, [])
      useEffect(() => {
        if (!open || mode !== 'top') return undefined
        const update = () => {
          const node = wrapRef.current
          if (!node) return
          const rect = node.getBoundingClientRect()
          setAnchor({ top: Math.round(rect.bottom + 8), right: Math.round(Math.max(8, window.innerWidth - rect.right)) })
        }
        update()
        window.addEventListener('resize', update)
        return () => window.removeEventListener('resize', update)
      }, [open, mode])
      useEffect(() => {
        if (!open || mode !== 'top') return undefined
        const onKey = (event) => {
          if (event.key === 'Escape') setOpen(false)
        }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [open, mode, setOpen])
      const changeMode = (next) => {
        setMode(next)
        try {
          window.localStorage.setItem(PULSE_MODE_KEY, next)
        } catch {
          /* ignore */
        }
        emitPulse(true)
      }
      return h(
        'div',
        { className: 'ddj-pulse-wrap', ref: wrapRef },
        h(StyleSheet),
        h(
          'button',
          {
            type: 'button',
            className: 'ddj-pulse-bar',
            'aria-expanded': String(open),
            'aria-label': open ? '收起叮咚鸡研究条' : '展开叮咚鸡研究条',
            title: '叮咚鸡研究条：' + (nextStage ? '建议阶段 ' + nextStage.title : '读取项目状态'),
            onClick: () => setOpen(!open),
          },
          h('span', { className: 'ddj-pulse-dot', 'data-state': tone }),
          h('span', { className: 'ddj-pulse-name' }, '叮咚鸡'),
          h('span', { className: 'ddj-pulse-text' }, facts ? (nextStage ? '建议：' + nextStage.title : '研究闭环') + ' · ' + facts.done + '/' + facts.steps.length : state.loading ? '读取中…' : '未连接'),
          h(
            'span',
            { className: 'ddj-pulse-mini', 'aria-hidden': 'true' },
            facts
              ? facts.stages.map((stage, index) =>
                  h('i', { key: stage.id, 'data-state': index === nextIndex ? 'next' : index < nextIndex ? 'done' : 'todo' }),
                )
              : h('i', { 'data-state': 'todo' }),
          ),
          h('span', { className: 'ddj-pulse-caret', 'aria-hidden': 'true' }, open ? '▴' : '▾'),
        ),
        open && mode === 'top' && anchor
          ? h(
              'div',
              { className: 'ddj-pulse-float', style: { position: 'fixed', top: anchor.top, right: anchor.right, zIndex: 80 } },
              h(PulsePanel, { facts, state, reload, mode, onMode: () => changeMode('flow'), onClose: () => setOpen(false) }),
            )
          : null,
      )
    }

    /** 流式停靠：注册在对话输入区上方，展开时挤压聊天视口。 */
    function ConversationPulseDock(props) {
      const sessionId = props && props.sessionId
      const [open, setOpen] = usePulseOpen()
      const [mode, setMode] = useState(readPulseMode)
      const { state, reload } = useResearchPulse()
      useEffect(() => {
        if (!open || mode !== 'flow') return undefined
        const onKey = (event) => {
          if (event.key === 'Escape') setOpen(false)
        }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [open, mode, setOpen])
      useEffect(() => {
        const onToggle = () => setMode(readPulseMode())
        window.addEventListener(PULSE_EVENT, onToggle)
        return () => window.removeEventListener(PULSE_EVENT, onToggle)
      }, [])
      if (!open || mode !== 'flow') return null
      return h(
        'div',
        { className: 'ddj-pulse-dock' },
        h(PulsePanel, {
          facts: pulseFacts(state),
          state,
          reload,
          mode,
          onMode: () => {
            try {
              window.localStorage.setItem(PULSE_MODE_KEY, 'top')
            } catch {
              /* ignore */
            }
            setMode('top')
            emitPulse(true)
          },
          onClose: () => setOpen(false),
        }),
      )
    }

    // ── 右侧栏：项目仪表盘与项目库 ───────────────────────────────────────────

    function rightbarNavigate(tabKind) {
      return (moduleId) => {
        const map = {
          results: 'ddj-conclusions',
          literature: 'ddj-literature',
          plots: 'ddj-figures',
          manuscript: 'ddj-manuscript',
          kb: 'ddj-project-kb',
        }
        runtime.openTab(map[moduleId] || tabKind || 'ddj-dashboard')
      }
    }

    /** 仪表盘：闭环驾驶舱（科学问题 → 计划管线 → 结论成果 → 后续再研究）。 */
    function DashboardRing({ percent, label }) {
      return h(
        'div',
        { className: 'ddj-dash-ring', style: { '--ddj-dash-p': String(Math.max(0, Math.min(100, percent))) } },
        h('span', null, label !== undefined ? label : percent + '%'),
      )
    }

    // 项目体检：等级排序与图标（level ∈ critical|warn|info|ok）
    const INTAKE_LEVEL_RANK = { critical: 0, warn: 1, info: 2, ok: 3 }
    const INTAKE_LEVEL_META = {
      critical: { icon: '⛔', label: '严重' },
      warn: { icon: '⚠️', label: '提醒' },
      info: { icon: 'ℹ️', label: '提示' },
      ok: { icon: '✅', label: '通过' },
    }

    function DashboardBody(props) {
      const sessionId = props && props.sessionId
      const [tick, setTick] = useState(0)
      const health = useBackendHealth()
      const healthWasDown = useRef(false)
      useEffect(() => {
        if (!health.ok) healthWasDown.current = true
        else if (healthWasDown.current) {
          healthWasDown.current = false
          setTick((value) => value + 1)
        }
      }, [health.ok])
      const [dash, setDash] = useState({ loading: true, error: null })
      const [lastUpdated, setLastUpdated] = useState(0)
      const [openPipeline, setOpenPipeline] = useState(true)
      const [openAudit, setOpenAudit] = useState(false)
      const [openRemote, setOpenRemote] = useState(false)
      const [remote, setRemote] = useState(null)
      const [remoteNote, setRemoteNote] = useState('')
      const [remoteTick, setRemoteTick] = useState(0)
      const [openResults, setOpenResults] = useState(true)
      const [openContinuation, setOpenContinuation] = useState(true)
      const [busy, setBusy] = useState('')
      const [note, setNote] = useState('')
      // 科学问题 CRUD（发散 / 讨论 / 定稿）——后端写接口在 POST /api/questions/* 下。
      const [qSeed, setQSeed] = useState('')
      const [qBusy, setQBusy] = useState('')
      const [qError, setQError] = useState('')
      const [qNote, setQNote] = useState('')
      const [qRow, setQRow] = useState({ id: '', text: '', busy: '', error: '' })
      // 任务计划（闭环第二环）：绑定 question 对象 → plans/create → schedule/preview
      const emptyTask = () => ({ title: '', executor: 'stats_report' })
      const [planDraft, setPlanDraft] = useState({ clusterId: '', title: '', tasks: [emptyTask()] })
      const [planBusy, setPlanBusy] = useState('')
      const [planError, setPlanError] = useState('')
      const [planNote, setPlanNote] = useState('')
      const [planPreview, setPlanPreview] = useState({ id: '', loading: false, data: null, error: '' })
      // 项目体检（GET /api/project/audit）：独立取数，**不进 20s 轮询**（187 文件扫描 + RIS 解析很重）。
      // 只在卡片挂载、点「重新体检」、补登记成功后各取一次。
      const [intake, setIntake] = useState({ loading: true, data: null, error: '', at: 0 })
      const [intakeTick, setIntakeTick] = useState(0)
      const [syncBusy, setSyncBusy] = useState(false)
      const [syncResult, setSyncResult] = useState(null)
      const [syncError, setSyncError] = useState('')
      const [openChecks, setOpenChecks] = useState({})
      useEffect(() => {
        let alive = true
        setDash((prev) => Object.assign({}, prev, { loading: true }))
        // 逐路 settle：单个接口失败只影响对应卡片，其余照常渲染；失败原因保留到 dash.failures 并在标题下展示。
        const settle = (name, promise) =>
          promise.then((data) => ({ ok: true, name, data })).catch((error) => ({ ok: false, name, error }))
        Promise.all([
          settle('闭环快照（管线 / 科学问题 / 计划对象 / 调度 / 结论）', sharedPulse(tick > 0)),
          settle('/api/runs', ddjApi('/api/runs')),
          settle('/api/audit/citations', ddjApi('/api/audit/citations')),
          settle('/api/audit/conclusions', ddjApi('/api/audit/conclusions')),
          settle('/api/audit/figures', ddjApi('/api/audit/figures')),
        ]).then((results) => {
          if (!alive) return
          const [pulse, runs, citations, conclusionAudit, figureAudit] = results
          const failed = results.filter((item) => !item.ok)
          const snapshot = pulse.ok ? pulse.data : null
          setLastUpdated(Date.now())
          setDash({
            loading: false,
            error: failed.length === results.length ? new Error('控制面未返回任何数据') : null,
            failures: failed.map((item) => ({
              name: item.name,
              message: String((item.error && (item.error.message || item.error)) || '请求失败'),
            })),
            pipeline: (snapshot && snapshot.pipeline) || null,
            workspace: (snapshot && snapshot.workspace) || '',
            // 场景/步骤元信息随 pulse 快照而来（见 fetchPulseData），步骤只读面板与场景提示要用。
            pipelineMeta: (snapshot && snapshot.pipelineMeta) || null,
            questions: (snapshot && snapshot.questions) || [],
            summary: (snapshot && snapshot.summary) || null,
            gate: (snapshot && snapshot.gate) || null,
            objects: (snapshot && snapshot.objects) || [],
            schedule: (snapshot && snapshot.schedule && snapshot.schedule.job) || null,
            conclusions: (snapshot && snapshot.conclusions) || [],
            runs: (runs.ok && runs.data && runs.data.runs) || [],
            citations: (citations.ok && citations.data) || null,
            conclusionAudit: (conclusionAudit.ok && conclusionAudit.data) || null,
            figureAudit: (figureAudit.ok && figureAudit.data) || null,
          })
        })
        return () => {
          alive = false
        }
      }, [tick])
      // 项目体检：独立 effect，只依赖 intakeTick（挂载 1 次 / 手动刷新 / 补登记成功后各 1 次），不与 20s 轮询共用。
      useEffect(() => {
        let alive = true
        setIntake((prev) => Object.assign({}, prev, { loading: true, error: '' }))
        ddjApi('/api/project/audit', { timeoutMs: 60000, retry: 1 })
          .then((data) => {
            if (!alive) return
            setIntake({ loading: false, data: data || null, error: '', at: Date.now() })
          })
          .catch((error) => {
            if (!alive) return
            setIntake((prev) => ({ loading: false, data: prev.data, error: apiFailureText(error), at: Date.now() }))
          })
        return () => {
          alive = false
        }
      }, [intakeTick])
      const refreshIntake = () => setIntakeTick((value) => value + 1)
      const runProjectSync = async () => {
        // 危险/长操作：只写元数据（RIS→知识库、产物→manifest、重算摘要），但要先确认，且可能 30s+
        if (!window.confirm('补登记只写元数据：RIS → 知识库 papers、产物 → artifact_manifest.json、重算摘要；不改任何科研数据与手稿内容。\n\n大项目可能耗时 30 秒以上，期间请勿关闭面板。确定继续？')) return
        setSyncBusy(true)
        setSyncError('')
        setSyncResult(null)
        const result = await ddjPost('/api/project/sync', { ris: true, manifest: true, digest: true })
        setSyncBusy(false)
        if (!result.ok) {
          setSyncError(failureTextFrom(result))
          return
        }
        setSyncResult(result.data || null)
        refreshIntake()      // 补登记后重新体检一次，让徽章与列表反映最新状态
      }
      const reload = () => setTick((value) => value + 1)
      const refreshRemote = () => setRemoteTick((value) => value + 1)
      useEffect(() => {
        let alive = true
        const load = async () => {
          let data = null
          let failure = null
          try {
            data = await ddjApi('/api/remote/status')
          } catch (error) {
            failure = error
          }
          if (!data) {
            // 后端更新前/后端暂时无响应时回退 Host 本地状态（重启 DSH 后可用）。
            try {
              const response = await fetch('/ddj-host/remote/status', { headers: { accept: 'application/json', 'x-ddj-workbench': '1' } })
              if (response.ok) data = await response.json()
            } catch {
              /* ignore fallback failure */
            }
          }
          if (!alive) return
          setRemote(data || { ok: false, installed: false, error: String((failure && (failure.message || failure)) || '远程状态不可读') })
        }
        load()
        const timer = setInterval(() => {
          if (!document.hidden) load()
        }, 20000)
        window.addEventListener('focus', load)
        return () => {
          alive = false
          clearInterval(timer)
          window.removeEventListener('focus', load)
        }
      }, [remoteTick])
      // 注意：右栏 tab 以 keepMounted 保留，切换会话后 props.sessionId 可能是旧会话；
      // 工作区同步只由对话区的 strip/dock 发起，这里仅监听事件刷新数据。
      useEffect(() => {
        const onWorkspace = () => setTick((value) => value + 1)
        window.addEventListener(WORKSPACE_EVENT, onWorkspace)
        return () => window.removeEventListener(WORKSPACE_EVENT, onWorkspace)
      }, [])
      useEffect(() => {
        const timer = setInterval(() => {
          if (!document.hidden) setTick((value) => value + 1)
        }, 20000)
        return () => clearInterval(timer)
      }, [])
      const callPipeline = async (path, body, label, confirmText) => {
        if (busy) return
        if (confirmText && !window.confirm(confirmText)) return
        setBusy(label)
        setNote('')
        try {
          const result = await ddjApi(path, { method: 'POST', body: body || {} })
          if (result && result.ok === false) throw new Error(result.message || result.error || '操作失败')
          setNote(label + '完成')
          reload()
        } catch (error) {
          setNote(label + '失败：' + String((error && error.message) || error))
        } finally {
          setBusy('')
        }
      }
      // ── 科学问题 CRUD（发散 / 讨论 / 定稿）────────────────────────────────
      const questionObjects = (dash.objects || []).filter((item) => item.type === 'question' || item.type === 'idea' || item.type === 'question_cluster')
      const planObjects = (dash.objects || []).filter((item) => item.type === 'plan')

      const divergeQuestions = async () => {
        const seed = String(qSeed || '').trim()
        setQError('')
        setQNote('')
        if (seed.length < 4) {
          setQError('请至少输入 4 个字符的研究构想（后端要求 seed ≥ 4 字）')
          return
        }
        setQBusy('diverge')
        const result = await ddjPost('/api/questions/diverge', { seed })
        setQBusy('')
        if (!result.ok) {
          setQError(failureTextFrom(result))
          return
        }
        const created = (result.data && result.data.questions) || []
        setQSeed('')
        setQNote(`已发散 ${created.length} 个问题（1 个主问题 + 草案，均进入讨论态）`)
        reload()
        requestPulseRefresh()
      }

      const discussQuestion = async (item) => {
        const text = String(qRow.text || '').trim()
        if (!text) {
          setQRow({ id: item.id, text, busy: '', error: '请先写一行讨论内容' })
          return
        }
        setQRow({ id: item.id, text, busy: 'discuss', error: '' })
        const result = await ddjPost('/api/questions/discuss', { id: item.id, text })
        if (!result.ok) {
          setQRow({ id: item.id, text, busy: '', error: failureTextFrom(result) })
          return
        }
        setQRow({ id: '', text: '', busy: '', error: '' })
        setQNote('讨论已记录（该问题版本 +1，已刷新）')
        reload()
        requestPulseRefresh()
      }

      const setQuestionStatus = async (item, status) => {
        const statement = String(item.statement || item.title || '').trim()
        if (statement.length < 8) {
          setQError('该问题描述少于 8 个字符，后端会拒绝；请先在对话中补全问题陈述')
          return
        }
        setQBusy('status:' + item.id)
        setQError('')
        setQNote('')
        const submit = (version) => ddjPost('/api/questions/upsert', {
          id: item.id,
          expected_version: version,
          payload: { statement, status },
        })
        let result = await submit(item.version)
        // 讨论/编辑都会让 version +1：后端回 stale_object_version 时用 current_version 重试一次（不删重建）
        const staleVersion = !result.ok && result.data && result.data.error === 'stale_object_version' && result.data.current_version !== undefined
        if (staleVersion) {
          result = await submit(result.data.current_version)
        }
        setQBusy('')
        if (!result.ok) {
          setQError(failureTextFrom(result) + (staleVersion ? '（已用后端返回的 current_version 重试一次）' : ''))
          return
        }
        setQNote(status === 'agreed' ? '已定稿（版本已前进，gate 随下次刷新更新）' : status === 'parked' ? '已搁置' : '状态已更新')
        reload()
        requestPulseRefresh()
      }

      // ── 任务计划（闭环第二环）──────────────────────────────────────────────
      const updatePlanTask = (index, patch) =>
        setPlanDraft((prev) => Object.assign({}, prev, {
          tasks: prev.tasks.map((task, idx) => (idx === index ? Object.assign({}, task, patch) : task)),
        }))
      const addPlanTask = () => setPlanDraft((prev) => Object.assign({}, prev, { tasks: prev.tasks.concat([emptyTask()]) }))
      const removePlanTask = (index) =>
        setPlanDraft((prev) => Object.assign({}, prev, {
          tasks: prev.tasks.length > 1 ? prev.tasks.filter((task, idx) => idx !== index) : prev.tasks,
        }))

      const createPlan = async () => {
        const title = String(planDraft.title || '').trim()
        const clusterId = String(planDraft.clusterId || '')
        const tasks = planDraft.tasks
          .map((task) => ({ title: String(task.title || '').trim(), executor: task.executor || 'stats_report', depends_on: [] }))
          .filter((task) => task.title)
        setPlanError('')
        setPlanNote('')
        if (!clusterId) {
          setPlanError('请先选择绑定的科学问题对象（cluster_id 必须来自 /api/v1/research/objects?type=question）')
          return
        }
        if (title.length < 8) {
          setPlanError('计划标题至少 8 个字符（后端限制）')
          return
        }
        if (!tasks.length) {
          setPlanError('至少需要一个任务')
          return
        }
        if (tasks.some((task) => task.title.length < 3)) {
          setPlanError('每个任务标题至少 3 个字符（后端限制）')
          return
        }
        setPlanBusy('create')
        const result = await ddjPost('/api/v1/research/plans/create', { title, cluster_id: clusterId, tasks })
        setPlanBusy('')
        if (!result.ok) {
          setPlanError(failureTextFrom(result))
          return
        }
        const planId = String((result.data && result.data.plan && result.data.plan.id) || '')
        const taskCount = ((result.data && result.data.tasks) || []).length
        setPlanNote('计划已创建：' + planId.slice(0, 8) + '…（' + taskCount + ' 个任务）')
        setPlanDraft({ clusterId: '', title: '', tasks: [emptyTask()] })
        reload()
        requestPulseRefresh()
      }

      const previewPlan = async (plan) => {
        setPlanPreview({ id: plan.id, loading: true, data: null, error: '' })
        try {
          const data = await ddjApi('/api/v1/research/schedule/preview?plan_id=' + encodeURIComponent(plan.id))
          setPlanPreview({ id: plan.id, loading: false, data: data, error: '' })
        } catch (error) {
          setPlanPreview({ id: plan.id, loading: false, data: null, error: apiFailureText(error) })
        }
      }

      const copyText = async (text, what) => {
        try {
          await navigator.clipboard.writeText(text)
          setRemoteNote(what + '已复制')
        } catch {
          setRemoteNote(what + '复制失败，请手动选择文本')
        }
      }
      const openRemotePanel = () => {
        try {
          const candidates = Array.from(document.querySelectorAll('[class*="dshRemoteSidebarEntry"], [data-dsh-remote-entry]'))
          const target = candidates.find((element) => element && element.offsetParent !== null) || candidates[0]
          if (target && typeof target.click === 'function') {
            target.click()
            setRemoteNote('已打开 Remote 面板')
            return
          }
        } catch {
          /* fall through */
        }
        setRemoteNote('未找到 Remote 入口：请点左下角 Remote 按钮；若尚未出现，请重启一次 DSH Desktop 让插件 UI 完整加载。')
      }
      const remoteSteps = () =>
        [
          'dsh-Go 任意网络连接本机 DSH-叮咚鸡：',
          '1. 手机 dsh-Go → 远程主机 → 选择 DSH Remote',
          '2. 用与电脑相同的账号登录',
          '3. 在在线主机列表选择本机（' + String((remote && remote.deviceName) || '当前 Mac') + '）',
          '4. 连接后打开网页版，即可使用完整叮咚鸡界面',
          '浏览器：https://dsh.r2049.cn（同账号登录后选择本机）',
          '无需公网 IP 或端口映射。',
        ].join('\n')
      if (dash.loading && !dash.pipeline && !dash.questions) {
        return h('div', { className: 'ddj-root' }, h(StyleSheet), h('div', { className: 'ddj-rb' }, h(Spinner)))
      }
      if (dash.error) {
        return h('div', { className: 'ddj-root' }, h(StyleSheet), h('div', { className: 'ddj-rb' }, h(ErrorBox, { error: dash.error, onRetry: reload })))
      }
      const pipeline = dash.pipeline || {}
      const steps = pipeline.steps || []
      const current = steps.find((step) => step.id === pipeline.current_step)
      const currentIndex = steps.findIndex((step) => step.id === pipeline.current_step)
      const done = steps.filter((step) => step.status === 'done').length
      const pct = steps.length ? Math.round((done / steps.length) * 100) : 0
      const hard = pipeline.enforcement_mode === 'hard'
      // /api/pipeline/status 顶层的场景/步骤元信息（不在 pipeline 对象里）
      const pipelineMeta = dash.pipelineMeta || null
      // ── 项目体检（独立数据源，不进 20s 轮询）──
      const intakeData = intake.data || null
      const intakeCounts = (intakeData && intakeData.counts) || {}
      const intakeSummary = (intakeData && intakeData.summary) || {}
      const intakeCritical = Number(intakeSummary.critical != null ? intakeSummary.critical : intakeCounts.critical || 0)
      const intakeWarn = Number(intakeSummary.warn != null ? intakeSummary.warn : intakeCounts.warn || 0)
      const intakeOk = Number(intakeSummary.ok != null ? intakeSummary.ok : intakeCounts.ok || 0)
      const intakeInfo = Number(intakeSummary.info != null ? intakeSummary.info : intakeCounts.info || 0)
      const intakePipeline = (intakeData && intakeData.pipeline) || null
      const intakeChecks = (intakeData && Array.isArray(intakeData.checks) ? intakeData.checks.slice() : [])
        .sort((left, right) => (INTAKE_LEVEL_RANK[left.level] == null ? 9 : INTAKE_LEVEL_RANK[left.level]) - (INTAKE_LEVEL_RANK[right.level] == null ? 9 : INTAKE_LEVEL_RANK[right.level]))

      const plans = dash.objects.filter((item) => item.type === 'plan' || item.payload?.workflow_kind === 'plan')
      const continuations = dash.objects.filter((item) => item.payload && item.payload.workflow_kind === 'continuation')
      const questions = dash.questions
      const summary = dash.summary || {}
      const gate = dash.gate || {}
      const claims = dash.conclusions
      const supported = claims.filter((item) => item.status === 'supported').length
      const unresolved = claims.length - supported
      const citations = dash.citations || null
      const citationCounts = (dash.citations && dash.citations.counts) || {}
      const citationPassed = !!(dash.citations && dash.citations.passed)
      const conclusionIssues = (dash.conclusionAudit && dash.conclusionAudit.summary) || {}
      const figureSummary = (dash.figureAudit && dash.figureAudit.summary) || {}
      const conclusionProblemCount = Number(conclusionIssues.no_evidence || 0) + Number(conclusionIssues.stale_evidence || 0) + Number(conclusionIssues.supported_unsafe || 0)
      const conclusionIssueRows = (dash.conclusionAudit && dash.conclusionAudit.details) || []
      const figureProblemCount = Number(figureSummary.visual_issues || 0) + Number(figureSummary.data_issues || 0)
      const figureRows = (dash.figureAudit && dash.figureAudit.figures) || []
      const citationTotal = Object.values(citationCounts).reduce((sum, value) => sum + (Number(value) || 0), 0)
      const marks = { agreed: ['☑', 'ok'], resolved: ['☑', 'ok'], discussing: ['◐', 'warn'], parked: ['☐', 'idle'] }
      const remotePeers = (remote && remote.peers) || []
      const remoteOnline = !!(remote && remote.installed && remote.controlOnline)
      const formatRemoteTime = (value) => {
        const date = new Date(String(value || ''))
        return Number.isNaN(date.getTime()) ? String(value || '') : date.toLocaleString('zh-CN', { hour12: false })
      }
      const todo = questions
        .filter((item) => item.status !== 'resolved')
        .sort((left, right) => {
          const rank = { discussing: 0, agreed: 1, parked: 2 }
          return (rank[left.status] ?? 3) - (rank[right.status] ?? 3)
        })
      const nextSteps = steps.slice(currentIndex + 1, currentIndex + 3)
      const loop = [
        { id: 'questions', icon: '💡', title: '科学问题', value: String(summary.total || questions.length || 0), sub: `${summary.agreed || 0} 定稿 · ${summary.discussing || 0} 讨论中` },
        { id: 'plans', icon: '🛤️', title: '计划管线', value: steps.length ? `${done}/${steps.length}` : '未启动', sub: current ? `当前：${current.label}` : `${plans.length} 个任务计划` },
        { id: 'results', icon: '🎯', title: '结论成果', value: String(claims.length), sub: `${supported} 已支持 · ${unresolved} 待复核` },
        { id: 'continuation', icon: '🧭', title: '后续再研究', value: String(continuations.length), sub: continuations.length ? '有后续草稿待推进' : '由结论开启下一轮' },
      ]
      const activeIndex = !gate.ok ? 0 : pct < 100 ? 1 : !claims.length || unresolved > 0 ? 2 : 3
      return h(
        'div',
        { className: 'ddj-root' },
        h(StyleSheet),
        h(
          'div',
          { className: 'ddj-rb ddj-dash' },
          h(
            'div',
            { className: 'ddj-dash-head' },
            h(
              'div',
              { className: 'ddj-dash-title' },
              h('b', null, pipeline.project || dash.workspace || '当前项目'),
              h('small', null, `${pipeline.scenario || '未启动管线'} · ${hard ? '硬约束' : '软约束'}`),
            ),
            h('div', { className: 'ddj-dash-head-actions' }, remote && remote.activePeers > 0 ? h('span', { className: 'ddj-dash-live', 'data-connection': 'ok', title: 'DSH Remote 远程会话：' + remotePeers.map((peer) => peer.name || peer.platform).join('、') }, h('i', { 'aria-hidden': 'true' }), '远程 ' + remote.activePeers) : null, h('span', { className: 'ddj-dash-live', 'data-connection': health.ok ? 'ok' : 'down', title: health.ok ? ('后端连接正常；工作区每 15 秒校验，状态每 20 秒刷新' + (lastUpdated ? '；最近 ' + new Date(lastUpdated).toLocaleTimeString('zh-CN', { hour12: false }) : '')) : ('后端连接异常，自动重连中：' + String((health.detail && health.detail.error) || 'network error')) }, h('i', { 'aria-hidden': 'true' }), health.ok ? '实时' : '重连中…'), h('button', { type: 'button', className: 'ddj-pulse-icon', title: '同步当前会话工作区并刷新数据（等价于原来的 ⇄ + ↻）', onClick: () => { void syncWorkspaceFromSession(readActiveSessionId() || sessionId, true, 'dashboard-refresh'); reload() } }, '⇄'), h('button', { type: 'button', className: 'ddj-pulse-icon', title: '在对话中继续', onClick: () => runtime.openChat() }, '💬')),
          ),
          dash.failures && dash.failures.length
            ? h(
                'div',
                { className: 'ddj-dash-failures', role: 'status', title: '其余卡片仍按已取到的数据渲染；点 ↻ 重试' },
                h('b', null, `${dash.failures.length} 项数据加载失败`),
                h('ul', null, dash.failures.map((item) => h('li', { key: item.name }, `${item.name}：${item.message}`))),
              )
            : null,
          h(
            'div',
            { className: 'ddj-dash-loop', style: { '--ddj-loop-p': Math.round((activeIndex / 3) * 100) + '%' } },
            loop.map((item, index) =>
              h(
                'button',
                {
                  key: item.id,
                  type: 'button',
                  className: 'ddj-dash-node',
                  'data-active': String(index === activeIndex),
                  'data-done': String(index < activeIndex),
                  title: item.title + '：' + item.sub,
                  onClick: () => {
                    if (item.id === 'results') runtime.openTab('ddj-conclusions')
                    else if (item.id === 'continuation') runtime.openTab('ddj-manuscript')
                    else runtime.openChat()
                  },
                },
                h('span', { className: 'ddj-dash-node-dot', 'aria-hidden': 'true' }, item.icon),
                h('span', { className: 'ddj-dash-node-num' }, item.value),
                h('span', { className: 'ddj-dash-node-title' }, item.title),
                h('span', { className: 'ddj-dash-node-sub' }, item.sub),
              ),
            ),
          ),
          h(
            'div',
            { className: 'ddj-dash-card' },
            h(
              'div',
              { className: 'ddj-dash-card-head' },
              h('div', { className: 'ddj-dash-card-title' }, h('span', { className: 'ddj-dash-card-icon', 'aria-hidden': 'true' }, '💡'), h('b', null, '科学问题 · 待办')),
              h(
                'div',
                { className: 'ddj-row' },
                gate.ok ? h(Chip, { tone: 'ok' }, '门槛通过') : h(Chip, { tone: 'warn' }, '门槛未通过'),
              ),
            ),
            gate.ok
              ? null
              : h(
                  'ul',
                  { className: 'ddj-dash-gate' },
                  (gate.missing || []).slice(0, 2).map((text, index) => h('li', { key: index }, String(text))),
                ),
            todo.length
              ? h(
                  'ul',
                  { className: 'ddj-dash-todo' },
                  todo.slice(0, 8).map((item) => {
                    const mark = marks[item.status] || ['☐', 'idle']
                    const discussions = Array.isArray(item.discussion) ? item.discussion.length : Number(item.discussion_count || 0)
                    const evidence = Array.isArray(item.evidence) ? item.evidence.length : Number(item.evidence_count || 0)
                    const rowOpen = qRow.id === item.id
                    const statusBusy = qBusy === 'status:' + item.id
                    return h(
                      'li',
                      { key: item.id, 'data-status': item.status || 'pending' },
                      h('span', { className: 'ddj-dash-todo-mark', 'data-tone': mark[1] }, mark[0]),
                      h(
                        'span',
                        { className: 'ddj-dash-todo-copy' },
                        h('b', null, String(item.statement || item.title || item.id || '')),
                        h('small', null, `${{ discussing: '讨论中', agreed: '已定稿', parked: '已搁置', resolved: '已解决' }[item.status] || item.status || '待开始'} · v${item.version || 1}${discussions ? ' · ' + discussions + ' 条讨论' : ' · 尚无讨论'}${evidence ? ' · ' + evidence + ' 条证据' : ''}${item.stale_evidence ? ' · 证据失效' : ''}`),
                        h(
                          'span',
                          { className: 'ddj-dash-q-actions' },
                          h(Btn, { variant: 'ghost', disabled: statusBusy || !!qBusy, title: '定稿：POST /api/questions/upsert（status=agreed，自动带最新 version）', onClick: () => setQuestionStatus(item, 'agreed') }, statusBusy ? '提交中…' : '定稿'),
                          item.status === 'parked'
                            ? h(Btn, { variant: 'ghost', disabled: statusBusy || !!qBusy, title: '恢复讨论：status=discussing', onClick: () => setQuestionStatus(item, 'discussing') }, '恢复讨论')
                            : h(Btn, { variant: 'ghost', disabled: statusBusy || !!qBusy, title: '搁置：status=parked', onClick: () => setQuestionStatus(item, 'parked') }, '搁置'),
                          h(
                            Btn,
                            {
                              variant: 'ghost',
                              onClick: () => setQRow(rowOpen ? { id: '', text: '', busy: '', error: '' } : { id: item.id, text: '', busy: '', error: '' }),
                            },
                            rowOpen ? '收起' : '讨论',
                          ),
                        ),
                        rowOpen
                          ? h(
                              'span',
                              { className: 'ddj-dash-q-discuss' },
                              h('input', {
                                value: qRow.text,
                                placeholder: '写一行讨论（≥2 字），提交后该问题版本 +1',
                                onChange: (event) => setQRow({ id: item.id, text: event.target.value, busy: '', error: '' }),
                                onKeyDown: (event) => {
                                  if (event.key === 'Enter') void discussQuestion(item)
                                },
                              }),
                              h(Btn, { variant: 'primary', disabled: qRow.busy === 'discuss', onClick: () => void discussQuestion(item) }, qRow.busy === 'discuss' ? '提交中…' : '提交讨论'),
                              qRow.error ? h('span', { className: 'ddj-muted ddj-dash-warn' }, qRow.error) : null,
                            )
                          : null,
                      ),
                    )
                  }),
                )
              : h('p', { className: 'ddj-dash-foot' }, '还没有科学问题：在下面输入一句研究构想并「发散」，会生成 1 个主问题 + 6 个讨论草案。'),
            h(
              'div',
              { className: 'ddj-dash-q-new' },
              h('input', {
                value: qSeed,
                placeholder: '输入研究构想（≥4 字），发散成可讨论的问题清单',
                onChange: (event) => {
                  setQSeed(event.target.value)
                  setQError('')
                },
                onKeyDown: (event) => {
                  if (event.key === 'Enter') void divergeQuestions()
                },
              }),
              h(Btn, { variant: 'primary', disabled: qBusy === 'diverge', onClick: () => void divergeQuestions() }, qBusy === 'diverge' ? '发散中…' : '发散'),
            ),
            qError ? h('p', { className: 'ddj-dash-foot ddj-dash-warn' }, '失败：' + qError) : null,
            qNote ? h('p', { className: 'ddj-dash-foot' }, qNote) : null,
            h('p', { className: 'ddj-dash-foot' }, `共 ${summary.total || 0} 个问题：${summary.agreed || 0} 定稿 · ${summary.discussing || 0} 讨论中 · ${summary.parked || 0} 已搁置 · ${summary.discussed || 0} 个有讨论。凭证据解决（resolved）仍需智能体执行 /api/questions/resolve。`),
          ),
          h(
            'div',
            { className: 'ddj-dash-card' },
            h(
              'div',
              { className: 'ddj-dash-card-head' },
              h(
                'div',
                { className: 'ddj-row' },
                h('b', null, '计划管线'),
                hard ? h(Chip, { tone: 'warn' }, '硬约束') : h(Chip, null, '软约束'),
              ),
              h('button', { type: 'button', className: 'ddj-pulse-section-toggle', 'data-toggle': 'pipeline', 'aria-expanded': String(openPipeline), title: openPipeline ? '收起管线详情' : '展开管线详情', onClick: () => setOpenPipeline((value) => !value) }, openPipeline ? '收起 ▴' : '展开 ▾'),
            ),
            h(
              'div',
              { className: 'ddj-dash-pipeline' },
              h(DashboardRing, { percent: pct }),
              h(
                'div',
                { className: 'ddj-dash-pipeline-copy' },
                h('b', null, current ? current.label : '尚未启动'),
                h('small', null, `${plans.length} 个任务计划 · ${done}/${steps.length} 步完成 · ${dash.schedule ? '调度：' + String(dash.schedule.status || '进行中') : '未调度'}`),
                h('div', { className: 'ddj-dash-track' }, h('i', { style: { width: pct + '%' } })),
              ),
            ),
            nextSteps.length ? h('div', { className: 'ddj-dash-next' }, h('span', { className: 'ddj-dash-muted' }, '后续'), nextSteps.map((step) => h(Chip, { key: step.id }, step.label))) : null,
            openPipeline
              ? h(
                  'div',
                  { className: 'ddj-dash-detail' },
                  h(
                    'div',
                    { className: 'ddj-dash-controls' },
                    h(Btn, { variant: 'primary', disabled: !!busy, onClick: () => callPipeline('/api/pipeline/advance', { expected_version: pipeline.state_version }, '推进') }, '推进'),
                    // 回退/重开都是危险操作：加二次确认（推进不加）
                    h(Btn, { variant: 'ghost', disabled: !!busy, onClick: () => callPipeline('/api/pipeline/rollback', {}, '回退', '回退一步会撤销当前步骤的完成状态，确定继续？') }, '回退'),
                    h(Btn, { variant: 'ghost', disabled: !!busy || !pipeline.current_step, onClick: () => callPipeline('/api/pipeline/reopen', { step_id: pipeline.current_step }, '重开', '重开当前步骤会把已完成步骤重新打开，确定继续？') }, '重开当前'),
                    // 软/硬约束合并为一个切换按钮：显示当前模式，点击切到另一种；切向硬约束保留确认
                    hard
                      ? h(Btn, { variant: 'ghost', disabled: !!busy, title: '当前：硬约束 → 点击切回软约束', onClick: () => callPipeline('/api/pipeline/set-mode', { mode: 'soft' }, '切软约束') }, '约束：硬（点击切软）')
                      : h(Btn, { disabled: !!busy, title: '当前：软约束 → 点击切硬约束', onClick: () => callPipeline('/api/pipeline/set-mode', { mode: 'hard' }, '切硬约束', '硬约束会锁定步骤编辑与计划修改。继续？') }, '约束：软（点击切硬）'),
                  ),
                  // 场景模板告警：scenario_supported === false 时，草稿步骤不受场景门禁约束。
                  pipelineMeta && pipelineMeta.supported === false
                    ? h(
                        'p',
                        { className: 'ddj-dash-scenario-warn' },
                        `当前场景「${pipelineMeta.scenario || '未命名'}」没有内置模板：草稿步骤无场景门禁，allowed/blocked 路径不受约束；` +
                          (pipelineMeta.warning ? `后端提示：${pipelineMeta.warning}` : '请确认步骤与验收条件由人工把关。'),
                      )
                    : null,
                  h(
                    'ol',
                    { className: 'ddj-dash-steps' },
                    steps.map((step, index) =>
                      h(
                        'li',
                        { key: step.id, 'data-status': step.status },
                        h('span', { className: 'ddj-dash-step-mark', 'aria-hidden': 'true' }, step.status === 'done' ? '✓' : step.status === 'current' || step.status === 'active' ? '▶' : '○'),
                        h(
                          'div',
                          { className: 'ddj-dash-step-copy' },
                          h('b', null, step.label || step.id),
                          h('small', null, [step.module, String(index + 1) + '/' + steps.length, step.status === 'current' || step.status === 'active' ? '当前' : step.status === 'done' ? '已完成' : '待开始'].filter(Boolean).join(' · ')),
                        ),
                      ),
                    ),
                  ),
                  current && current.required_artifacts && current.required_artifacts.length ? h('p', { className: 'ddj-dash-foot' }, '当前步骤必需产物：' + current.required_artifacts.join('、')) : null,
                  h(
                    'p',
                    { className: 'ddj-dash-foot' },
                    `步骤统计（/api/pipeline/status）：共 ${pipelineMeta && pipelineMeta.stepsTotal !== undefined ? pipelineMeta.stepsTotal : steps.length} 步` +
                      `${pipelineMeta && pipelineMeta.stepsWithArtifacts !== undefined ? ' · 已有产物 ' + pipelineMeta.stepsWithArtifacts + ' 步' : ''}` +
                      `${pipelineMeta && pipelineMeta.customSteps ? ' · 自定义 ' + pipelineMeta.customSteps + ' 步' : ''}` +
                      ` · 场景模板：${pipelineMeta && pipelineMeta.supported === false ? '无内置模板' : '有内置模板'}。`,
                  ),
                  // 步骤编辑：本轮只读。接口存在，但写操作统一由 agent 执行（避免面板绕过验收/门禁）。
                  h(
                    'p',
                    { className: 'ddj-dash-foot' },
                    '步骤增删改由 agent 执行，面板不提供按钮：POST /api/pipeline/add-step · remove-step · move-step · update-step（改结构会影响门禁与验收，需在对话中确认后再执行）。',
                  ),
                  h(
                    'div',
                    { className: 'ddj-dash-plans' },
                    h('p', { className: 'ddj-dash-foot' }, `任务计划（计划管线的一部分）：共 ${plans.length} 个`),
                    plans.length
                      ? plans.slice(0, 6).map((plan) => {
                          const taskCount = plan.payload && plan.payload.task_count
                          const preview = planPreview.id === plan.id ? planPreview : null
                          const previewLoading = !!(preview && preview.loading)
                          return h(
                            'div',
                            { key: plan.id, className: 'ddj-dash-plan' },
                            h('b', null, String((plan.payload && plan.payload.title) || plan.title || plan.id || '')),
                            h('small', null, `${plan.status || 'draft'}${taskCount ? ' · ' + taskCount + ' 个任务' : ''} · id ${String(plan.id || '').slice(0, 8)}…`),
                            h(
                              'span',
                              { className: 'ddj-dash-q-actions' },
                              h(Btn, { variant: 'ghost', disabled: previewLoading, title: 'GET /api/v1/research/schedule/preview?plan_id=', onClick: () => void previewPlan(plan) }, previewLoading ? '预览中…' : '调度预览'),
                            ),
                            preview && preview.error ? h('small', { className: 'ddj-dash-warn' }, '预览失败：' + preview.error) : null,
                            preview && preview.data
                              ? h(
                                  'div',
                                  { className: 'ddj-dash-plan-preview' },
                                  h('small', null, 'task_digest ' + String(preview.data.task_digest || '').slice(0, 16) + '… · model_required=' + String(!!preview.data.model_required)),
                                  h('ol', { className: 'ddj-dash-mini' }, (preview.data.tasks || []).map((task, idx) => h('li', { key: idx }, `${task.title}（${task.executor || 'unassigned'}${(task.depends_on || []).length ? '，依赖 ' + task.depends_on.join(',') : ''}）`))),
                                )
                              : null,
                          )
                        })
                      : h('p', { className: 'ddj-dash-foot' }, '还没有任务计划：在下面绑定一个科学问题并创建（创建后点「调度预览」看 task_digest）。'),
                    h(
                      'div',
                      { className: 'ddj-dash-plan-form' },
                      h(
                        'select',
                        {
                          value: planDraft.clusterId,
                          onChange: (event) => {
                            setPlanDraft(Object.assign({}, planDraft, { clusterId: event.target.value }))
                            setPlanError('')
                          },
                        },
                        h('option', { value: '' }, questionObjects.length ? '选择绑定的科学问题（cluster_id）…' : '没有可绑定的 question 对象（先发散问题）'),
                        questionObjects.map((q) => h('option', { key: q.id, value: q.id }, short(String((q.payload && q.payload.statement) || q.id || ''), 48))),
                      ),
                      h('input', {
                        value: planDraft.title,
                        placeholder: '计划标题（≥8 字）',
                        onChange: (event) => {
                          setPlanDraft(Object.assign({}, planDraft, { title: event.target.value }))
                          setPlanError('')
                        },
                      }),
                    ),
                    planDraft.tasks.map((task, index) =>
                      h(
                        'div',
                        { key: index, className: 'ddj-dash-plan-task' },
                        h('input', { value: task.title, placeholder: `任务 ${index + 1} 标题（≥3 字）`, onChange: (event) => updatePlanTask(index, { title: event.target.value }) }),
                        h(
                          'select',
                          { value: task.executor, onChange: (event) => updatePlanTask(index, { executor: event.target.value }) },
                          ['stats_report', 'figure_audit', 'citation_audit', 'codex_agent', 'conclusion_extract'].map((name) => h('option', { key: name, value: name }, name)),
                        ),
                        h(Btn, { variant: 'ghost', disabled: planDraft.tasks.length <= 1, title: '删除这个任务行', onClick: () => removePlanTask(index) }, '删'),
                      ),
                    ),
                    h(
                      'div',
                      { className: 'ddj-dash-q-actions' },
                      h(Btn, { variant: 'ghost', onClick: addPlanTask }, '+ 任务'),
                      h(Btn, { variant: 'primary', disabled: planBusy === 'create', onClick: () => void createPlan() }, planBusy === 'create' ? '创建中…' : '创建计划'),
                    ),
                    planError ? h('p', { className: 'ddj-dash-foot ddj-dash-warn' }, '失败：' + planError) : null,
                    planNote ? h('p', { className: 'ddj-dash-foot' }, planNote) : null,
                    h('p', { className: 'ddj-dash-foot' }, 'POST /api/v1/research/plans/create · GET /api/v1/research/schedule/preview?plan_id= ；调度启动（schedule/start）仍由 agent 执行。'),
                  ),
                  note ? h('p', { className: note.includes('失败') ? 'ddj-dash-foot ddj-dash-warn' : 'ddj-dash-foot' }, note) : null,
                  h('p', { className: 'ddj-dash-foot' }, '推进/回退只改变管线状态，不替代产物复核与科学验收；计划创建与调度由智能体在对话中执行。'),
                )
              : null,
          ),
          h(
            'div',
            { className: 'ddj-dash-card', 'data-card': 'results' },
            h(
              'div',
              { className: 'ddj-dash-card-head' },
              h('div', { className: 'ddj-dash-card-title' }, h('span', { className: 'ddj-dash-card-icon', 'aria-hidden': 'true' }, '🎯'), h('b', null, '结论成果')),
              h(
                'div',
                { className: 'ddj-row' },
                h('button', { type: 'button', className: 'ddj-pulse-icon', title: '打开结论库', onClick: () => runtime.openTab('ddj-conclusions') }, '→'),
                h('button', { type: 'button', className: 'ddj-pulse-section-toggle', 'data-toggle': 'results', 'aria-expanded': String(openResults), title: openResults ? '收起结论成果' : '展开结论成果', onClick: () => setOpenResults((value) => !value) }, openResults ? '收起 ▴' : '展开 ▾'),
              ),
            ),
            openResults
              ? h(
                  React.Fragment,
                  null,
                  h(
                    'div',
                    { className: 'ddj-dash-metrics' },
                    h('span', null, h('b', null, String(claims.length)), ' 条结论'),
                    h('span', null, h('b', null, String(supported)), ' 已支持'),
                    h('span', { className: unresolved ? 'ddj-dash-warn' : undefined }, h('b', null, String(unresolved)), ' 待复核'),
                  ),
                  claims.length
                    ? h(
                        'ul',
                        { className: 'ddj-dash-mini' },
                        claims.slice(0, 3).map((claim) =>
                          h('li', { key: claim.id }, h(Chip, { tone: claim.status === 'supported' ? 'ok' : 'warn' }, claim.status || 'candidate'), h('span', null, String(claim.statement || ''))),
                        ),
                      )
                    : h('p', { className: 'ddj-dash-foot' }, '还没有结论成果；运行与证据由智能体整理后登记。'),
                )
              : h('p', { className: 'ddj-dash-foot' }, `${claims.length} 条结论 · ${unresolved} 条待复核`),
          ),
          h(
            'div',
            { className: 'ddj-dash-card', 'data-card': 'continuation' },
            h(
              'div',
              { className: 'ddj-dash-card-head' },
              h('div', { className: 'ddj-dash-card-title' }, h('span', { className: 'ddj-dash-card-icon', 'aria-hidden': 'true' }, '🧭'), h('b', null, '后续再研究')),
              h(
                'div',
                { className: 'ddj-row' },

                h('button', { type: 'button', className: 'ddj-pulse-section-toggle', 'data-toggle': 'continuation', 'aria-expanded': String(openContinuation), title: openContinuation ? '收起后续再研究' : '展开后续再研究', onClick: () => setOpenContinuation((value) => !value) }, openContinuation ? '收起 ▴' : '展开 ▾'),
              ),
            ),
            openContinuation ? (continuations.length
              ? h(
                  'ul',
                  { className: 'ddj-dash-mini' },
                  continuations.slice(0, 3).map((item) =>
                    h('li', { key: item.id }, h(Chip, null, item.payload?.kind === 'manuscript' ? '写作' : '再研究'), h('span', null, String(item.payload?.title || item.id || ''))),
                  ),
                )
              : h('p', { className: 'ddj-dash-foot' }, '尚无后续草稿。由结论成果发起下一轮研究或写作，由智能体保存来源结论快照。')) : h('p', { className: 'ddj-dash-foot' }, `${continuations.length} 条后续草稿`),
          ),
          h(
            'div',
            { className: 'ddj-dash-card' + (intakeCritical > 0 ? ' ddj-dash-card-critical' : ''), 'data-card': 'intake' },
            h(
              'div',
              { className: 'ddj-dash-card-head' },
              h(
                'div',
                { className: 'ddj-row' },
                h('span', { className: 'ddj-dash-card-icon', 'aria-hidden': 'true' }, '🩻'),
                h('b', null, '项目体检'),
                h('i', { className: 'ddj-dash-dot', 'data-tone': intakeCritical || intakeWarn ? 'warn' : 'ok' }),
                intakeCritical ? h(Chip, { tone: 'warn' }, '需处理 ' + intakeCritical) : null,
              ),
              h(
                'div',
                { className: 'ddj-row' },
                h(Btn, { variant: 'ghost', disabled: intake.loading || syncBusy, title: '重新读取 GET /api/project/audit（只读）', onClick: refreshIntake }, intake.loading ? '体检中…' : '重新体检'),
                h(Btn, { variant: intakeCritical || intakeWarn ? undefined : 'ghost', disabled: syncBusy || intake.loading, title: 'POST /api/project/sync：只写元数据', onClick: () => void runProjectSync() }, syncBusy ? '补登记中…' : '补登记'),
              ),
            ),
            intake.error ? h(Note, { tone: 'warn' }, '体检失败：' + intake.error) : null,
            intake.loading && !intakeData ? h(Spinner) : null,
            intakeData
              ? h(
                  'p',
                  { className: 'ddj-dash-foot' },
                  String(intakeSummary.headline || ('发现 ' + intakeCritical + ' 项严重、' + intakeWarn + ' 项提醒')),
                )
              : null,
            intakeData
              ? h(
                  'div',
                  { className: 'ddj-dash-tags' },
                  h(Chip, { tone: intakeCritical ? 'warn' : 'idle' }, '严重 ' + intakeCritical),
                  h(Chip, { tone: intakeWarn ? 'warn' : 'idle' }, '提醒 ' + intakeWarn),
                  h(Chip, { tone: 'ok' }, '通过 ' + intakeOk),
                  intakeInfo ? h(Chip, null, '提示 ' + intakeInfo) : null,
                )
              : null,
            intakePipeline
              ? h(
                  'p',
                  { className: 'ddj-dash-foot' },
                  '管线：第 ' + Number(intakePipeline.steps_done || 0) + '/' + Number(intakePipeline.steps_total || 0) + ' 步「' +
                    String(intakePipeline.current_label || intakePipeline.current_step || '—') + '」 · ' +
                    String(intakePipeline.mode || 'soft') + ' 约束 · 场景 ' + String(intakePipeline.scenario || '—'),
                )
              : null,
            intakeData
              ? intakeCritical === 0 && intakeWarn === 0
                ? h('p', { className: 'ddj-dash-foot' }, '体检通过：管线、文献入库、产物指纹、结论与手稿登记一致。')
                : h(
                    'ul',
                    { className: 'ddj-intake-list' },
                    intakeChecks.slice(0, 6).map((item) => {
                      const meta = INTAKE_LEVEL_META[item.level] || INTAKE_LEVEL_META.info
                      const detailFull = String(item.detail || '')
                      const expanded = !!openChecks[item.key]
                      return h(
                        'li',
                        { key: item.key, 'data-level': item.level },
                        h('span', { className: 'ddj-intake-icon', 'aria-hidden': 'true', title: meta.label }, meta.icon),
                        h(
                          'div',
                          { className: 'ddj-intake-copy' },
                          h('b', null, String(item.title || item.key || '')),
                          detailFull
                            ? h(
                                'small',
                                { className: 'ddj-intake-detail', onClick: () => setOpenChecks((prev) => Object.assign({}, prev, { [item.key]: !prev[item.key] })) },
                                expanded ? detailFull : short(detailFull, 72),
                                detailFull.length > 72 ? (expanded ? '（点收）' : '（点展）') : '',
                              )
                            : null,
                          item.action ? h('em', { className: 'ddj-intake-action' }, String(item.action)) : null,
                        ),
                      )
                    }),
                  )
              : null,
            syncError ? h(Note, { tone: 'warn' }, '补登记失败：' + syncError) : null,
            syncResult
              ? h(
                  'ul',
                  { className: 'ddj-dash-mini' },
                  h('li', null, 'RIS：新增 ' + Number((syncResult.ris && syncResult.ris.added) || 0) + ' 条（扫描 ' + Number((syncResult.ris && syncResult.ris.files) || 0) + ' 个文件）'),
                  h('li', null, '产物指纹：新增 ' + Number((syncResult.manifest && syncResult.manifest.added) || 0) + ' · 更新 ' + Number((syncResult.manifest && syncResult.manifest.updated) || 0) + ' · 已跟踪 ' + Number((syncResult.manifest && syncResult.manifest.tracked) || 0)),
                  h('li', null, '摘要：' + (syncResult.digest ? '已重算' : '未变更')),
                  (syncResult.errors || []).length ? h('li', { className: 'ddj-dash-warn' }, '部分失败：' + (syncResult.errors || []).join('；')) : null,
                )
              : null,
            intakeData && intakeData.generated_at
              ? h('p', { className: 'ddj-dash-foot' }, '体检时间：' + String(intakeData.generated_at) + ' · 体检不进 20 秒轮询，点「重新体检」才更新')
              : null,
          ),
          h(
            'div',
            { className: 'ddj-dash-card' },
            h(
              'div',
              { className: 'ddj-dash-card-head' },
              h(
                'div',
                { className: 'ddj-row' },
                h('span', { className: 'ddj-dash-card-icon', 'aria-hidden': 'true' }, '🛡️'),
                h('b', null, '审计系统'),
                h('i', { className: 'ddj-dash-dot', 'data-tone': citationPassed && !conclusionProblemCount && !figureProblemCount ? 'ok' : 'warn' }),
              ),
              h(
                'div',
                { className: 'ddj-row' },
                h('button', { type: 'button', className: 'ddj-pulse-section-toggle', 'data-toggle': 'audit', 'aria-expanded': String(openAudit), title: openAudit ? '收起审计详情' : '展开审计详情', onClick: () => setOpenAudit((value) => !value) }, openAudit ? '收起 ▴' : '展开 ▾'),
              ),
            ),
            h(
              'div',
              { className: 'ddj-dash-metrics' },
              h('span', null, '引用核验 ', h('b', { className: citationPassed ? undefined : citationTotal ? 'ddj-dash-warn' : undefined }, citationPassed ? '通过' : citations && citations.status === 'needs_references' && !citationTotal ? '无参考文献' : citationTotal ? '待处理' : '未运行')),
              h('span', null, '结论问题 ', h('b', { className: conclusionProblemCount ? 'ddj-dash-warn' : undefined }, String(conclusionProblemCount))),
              h('span', null, '图表问题 ', h('b', { className: figureProblemCount ? 'ddj-dash-warn' : undefined }, String(figureProblemCount))),
            ),
            openAudit
              ? h(
                  'div',
                  { className: 'ddj-dash-detail' },
                  h(
                    'div',
                    { className: 'ddj-dash-audit-block' },
                    h('div', { className: 'ddj-dash-audit-head' }, h('b', null, '引用核验（文献库 / 结论库 / 图表库 / 手稿库）'), h('i', { className: 'ddj-dash-dot', 'data-tone': citationPassed ? 'ok' : citationTotal ? 'warn' : 'idle' })),
                    Object.keys(citationCounts).length
                      ? h('div', { className: 'ddj-dash-tags' }, Object.entries(citationCounts).map(([key, value]) => h(Chip, { key }, `${key}: ${value}`)))
                      : h('p', { className: 'ddj-dash-foot' }, '尚未运行引用核验；点标题旁 ⟳ 重新核验。'),
                    citations && (citations.coverage_issues || []).length
                      ? h('p', { className: 'ddj-dash-foot ddj-dash-warn' }, '覆盖问题：' + citations.coverage_issues.slice(0, 3).map((item) => {
                          if (item && typeof item === 'object') {
                            const issue = String(item.issue || item.error || '')
                            const file = String(item.path || '')
                            return file ? issue + '（' + file.split('/').slice(-1)[0] + '）' : issue
                          }
                          return String(item)
                        }).join('；'))
                      : null,
                    citations && citations.report_path ? h('p', { className: 'ddj-dash-foot' }, '报告：' + String(citations.report_path)) : null,
                  ),
                  h(
                    'div',
                    { className: 'ddj-dash-audit-block' },
                    h('div', { className: 'ddj-dash-audit-head' }, h('b', null, '结论审计'), h('i', { className: 'ddj-dash-dot', 'data-tone': conclusionProblemCount ? 'warn' : 'ok' })),
                    conclusionIssueRows.length
                      ? h('ul', { className: 'ddj-dash-mini' }, conclusionIssueRows.slice(0, 4).map((item) => h('li', { key: item.id || item.statement }, h('span', null, `${item.statement || ''}${(item.issues || []).length ? ' · ' + item.issues.join('、') : ''}`))))
                      : h('p', { className: 'ddj-dash-foot' }, '暂无结论审计问题。'),
                  ),
                  h(
                    'div',
                    { className: 'ddj-dash-audit-block' },
                    h('div', { className: 'ddj-dash-audit-head' }, h('b', null, '图表审计'), h('i', { className: 'ddj-dash-dot', 'data-tone': figureProblemCount ? 'warn' : 'ok' })),
                    figureRows.length
                      ? h('ul', { className: 'ddj-dash-mini' }, figureRows
                          .filter((item) => ((item.visual && item.visual.issues) || []).length || (item.data && item.data.status && item.data.status !== 'ok'))
                          .slice(0, 4)
                          .map((item) => h('li', { key: item.name || item.path }, h('span', null, `${item.name || item.path || ''}${((item.visual && item.visual.issues) || []).length ? ' · 视觉：' + item.visual.issues.join('、') : ''}${item.data && item.data.detail ? ' · 数据：' + item.data.detail : ''}`))))
                      : h('p', { className: 'ddj-dash-foot' }, '暂无图表审计问题。'),
                  ),
                  h(
                    'div',
                    { className: 'ddj-dash-audit-block' },
                    h('div', { className: 'ddj-dash-audit-head' }, h('b', null, '远程访问（DSH Remote）'), h('i', { className: 'ddj-dash-dot', 'data-tone': remote ? (remoteOnline ? 'ok' : 'warn') : 'idle' })),
                    h('p', { className: 'ddj-dash-foot' }, remote ? (remote.installed ? `v${remote.version} · 控制面${remoteOnline ? '在线' : '未连接'} · 已信任设备 ${remotePeers.length} 台${remote.lastTransport ? ' · 最近通道 ' + remote.lastTransport : ''}` : '未安装 ds-harness-remote；仅本机可用') : '正在读取远程状态…'),
                    h('p', { className: 'ddj-dash-foot' }, '远程会话与桌面端使用同一工作区、同一套叮咚鸡插件；旧的自建移动门户已停用。'),
                  ),
                  h('p', { className: 'ddj-dash-foot' }, '审计覆盖四个库的引用与证据一致性；审计通过不等于科学正确。'),
                  h('p', { className: 'ddj-dash-foot' }, '引用核验的发起入口在「文献库 · 引用核验」；本卡只显示只读摘要。'),
                )
              : null,
          ),
          h(
            'div',
            { className: 'ddj-dash-card' },
            h(
              'div',
              { className: 'ddj-dash-card-head' },
              h(
                'div',
                { className: 'ddj-row' },
                h('span', { className: 'ddj-dash-card-icon', 'aria-hidden': 'true' }, '🌐'),
                h('b', null, '远程访问 · DSH Remote'),
                h('i', { className: 'ddj-dash-dot', 'data-tone': remote ? (remoteOnline ? 'ok' : 'warn') : 'idle' }),
              ),
              h('button', { type: 'button', className: 'ddj-pulse-section-toggle', 'data-toggle': 'remote', 'aria-expanded': String(openRemote), title: openRemote ? '收起远程访问说明' : '展开远程访问说明', onClick: () => { setOpenRemote((value) => !value); setRemoteNote('') } }, openRemote ? '收起 ▴' : '展开 ▾'),
            ),
            h(
              'div',
              { className: 'ddj-dash-metrics' },
              h('span', null, '插件 ', h('b', null, remote && remote.installed ? 'v' + remote.version : remote ? '未安装' : '读取中')),
              h('span', null, '控制面 ', h('b', null, remote ? (remoteOnline ? '在线' : '未连接') : '—')),
              h('span', null, '已信任设备 ', h('b', null, String(remotePeers.length))),
              h('span', null, '模式 ', h('b', null, remote && remote.inboundOnly ? '仅受控' : '双向')),
            ),
            remotePeers.length
              ? h('div', { className: 'ddj-dash-tags' }, remotePeers.slice(0, 4).map((peer) => h(Chip, { key: peer.name || peer.platform, tone: 'ok' }, peer.name || peer.platform)))
              : null,
            openRemote
              ? h(
                  'div',
                  { className: 'ddj-dash-detail' },
                  h('p', { className: 'ddj-dash-foot' }, '任意网络可用：主机只主动建立加密外连，无需公网 IP、端口映射或 ddns；手机与浏览器都通过 DSH Remote 账号配对访问。'),
                  h(
                    'ul',
                    { className: 'ddj-dash-mini' },
                    h('li', null, h('span', null, '手机 dsh-Go'), h('span', null, '远程主机 → DSH Remote → 同账号登录 → 选择本机')),
                    h('li', null, h('span', null, '浏览器'), h('span', null, 'https://dsh.r2049.cn → 同账号登录 → 选择本机')),
                    remote.lastPeerAt ? h('li', null, h('span', null, '最近连接'), h('span', null, formatRemoteTime(remote.lastPeerAt) + (remote.lastTransport ? ' · ' + remote.lastTransport : ''))) : null,
                    remote.lastEventAt ? h('li', null, h('span', null, '状态更新'), h('span', null, formatRemoteTime(remote.lastEventAt))) : null,
                  ),
                  h(
                    'div',
                    { className: 'ddj-dash-controls' },
                    h(Btn, { variant: 'primary', onClick: openRemotePanel }, '打开 Remote 面板'),
                    h(Btn, { variant: 'ghost', onClick: () => { void copyText(remoteSteps(), '远程连接步骤') } }, '复制连接步骤'),
                    h(Btn, { variant: 'ghost', onClick: () => { void copyText('https://dsh.r2049.cn', 'Remote Web 地址') } }, '复制网页地址'),
                    h(Btn, { variant: 'ghost', onClick: refreshRemote }, '刷新状态'),
                  ),
                  remoteNote ? h('p', { className: remoteNote.includes('未找到') || remoteNote.includes('失败') ? 'ddj-dash-foot ddj-dash-warn' : 'ddj-dash-foot' }, remoteNote) : null,
                  h('p', { className: 'ddj-dash-foot' }, remote && remote.error ? '状态读取失败：' + remote.error : '状态每 20 秒刷新；远程会话与桌面端共用同一工作区与叮咚鸡插件。'),
                )
              : null,
          ),
          h('p', { className: 'ddj-dash-foot' }, '影像组学作为计划管线的一个研究模板（radiomics_mri），不再单独显示；审计结论只说明元数据或产物一致性，不替代科学判断。'),
          h(
            'div',
            { className: 'ddj-dash-actions' },

            h(Btn, { variant: 'ghost', onClick: () => runtime.openTab('ddj-conclusions') }, '结论库'),
            h(Btn, { variant: 'ghost', onClick: () => runtime.openTab('ddj-figures') }, '图表库'),
            h(Btn, { variant: 'ghost', onClick: () => runtime.openTab('ddj-manuscript') }, '手稿库'),
          ),
        ),
      )
    }

    const LIBRARY_ICONS = { results: '🎯', literature: '🔎', plots: '🎨', manuscript: '📝', kb: '🌐' }

    function LibraryBody({ moduleId, label, initialScope, sessionId }) {
      const [revision, setRevision] = useState(0)
      const [refreshing, setRefreshing] = useState(false)
      const refresh = async () => {
        if (refreshing) return
        setRefreshing(true)
        try {
          await syncWorkspaceFromSession(readActiveSessionId() || sessionId, true, 'library-refresh')
          setRevision((value) => value + 1)
        } finally {
          setRefreshing(false)
        }
      }
      const module = moduleById(moduleId)
      return h(
        'div',
        { className: 'ddj-root' },
        h(StyleSheet),
        h(
          'div',
          { className: 'ddj-rb' },
          h(
            'div',
            { className: 'ddj-rb-bar' },
            h('span', { className: 'ddj-rb-icon', 'aria-hidden': 'true' }, LIBRARY_ICONS[moduleId] || '📚'),
            h('strong', null, label),
            h('span', { style: { marginLeft: 'auto' } }, h(Btn, { variant: 'ghost', onClick: refresh, disabled: refreshing }, refreshing ? '刷新中…' : '刷新'), h(Btn, { variant: 'ghost', onClick: () => runtime.openTab('ddj-dashboard') }, '仪表盘')),
          ),
          module ? h(module.View, { key: moduleId + ':' + revision, onChat: runtime.openChat, onNavigate: rightbarNavigate(null), initialScope }) : h(Empty, null, '模块未加载'),
        ),
      )
    }

    function WorkbenchIcon({ size, active }) {
      const edge = typeof size === 'number' ? size : 20
      return h(
        'svg',
        {
          viewBox: '0 0 24 24',
          width: edge,
          height: edge,
          'aria-hidden': true,
          style: { display: 'block', color: active ? 'var(--dsw-alias-brand-primary)' : 'inherit' },
        },
        h('rect', { x: 3, y: 3, width: 18, height: 18, rx: 5, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6 }),
        h('path', {
          d: 'M7 14h2.5l1.3-3.5 1.9 6 1.6-4.2 1 1.7H17',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.6,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
      )
    }

    return {
      inject: ['slots', 'layout'],
      __modules: MODULES,
      __projectTabs: PROJECT_TABS,
      apply(ctx) {
        runtime.openChat = () => {
          try {
            ctx.layout.selectPanel('conversation')
          } catch {
            /* layout unavailable */
          }
        }
        runtime.openMain = () => {
          try {
            ctx.layout.selectPanel('dingdongji')
          } catch {
            /* ignore */
          }
        }
        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register({ name: 'sidebar.panellist', id: 'dingdongji', order: 20, label: '叮咚鸡' }, WorkbenchIcon),
        )
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'dingdongji' }, GlobalWorkbenchPage))
        ctx.slots.inject('conversation.session.header.utilities', () =>
          ctx.slots.register({ name: 'conversation.session.header.utilities', id: 'dingdongji-pulse', order: 5, label: '叮咚鸡' }, ConversationPulseStrip),
        )
        ctx.slots.inject('conversation.input.dock', () =>
          ctx.slots.register({ name: 'conversation.input.dock', id: 'dingdongji-pulse', order: 5, label: '叮咚鸡研究闭环' }, ConversationPulseDock),
        )

        // 右侧栏：仪表盘 + 5 个项目库，各自独立 tab 类型。
        ctx.inject(['sidebarRightTabs', 'sidebarRight'], (child) => {
          runtime.openFilePreview = (relativePath) => {
            const bareSessionId = readActiveSessionId()
            if (!bareSessionId) throw new Error('无法确定当前会话，无法在右侧栏打开文件')
            // DSH 的 SessionId 形如 session-<uuid>；workspaceFileScope 查找按完整 id 解析，不能只传 uuid。
            const sessionId = /^session-/.test(bareSessionId) ? bareSessionId : 'session-' + bareSessionId
            const relative = String(relativePath || '').replace(/\\/g, '/').replace(/^(?:\.\/)+/, '')
            if (!relative) throw new Error('文件路径为空')
            const address = 'dsh-resource://file/session/' + encodeURIComponent(sessionId) + '/' + relative.split('/').map((segment) => encodeURIComponent(segment).replace(/%3A/gi, ':')).join('/')
            child.sidebarRight.openResource(address, { destination: 'sidebar' })
            return address
          }
          runtime.openTab = (kind) => {
            try {
              child.sidebarRight.openTab(kind)
            } catch (error) {
              console.error('ddj-workbench: 右侧栏打开失败（可能当前没有会话）', error)
            }
          }
          const bodies = {
            'ddj-dashboard': DashboardBody,
            'ddj-conclusions': (props) => h(LibraryBody, { moduleId: 'results', label: '结论库', sessionId: props && props.sessionId }),
            'ddj-literature': (props) => h(LibraryBody, { moduleId: 'literature', label: '文献库', sessionId: props && props.sessionId }),
            'ddj-figures': (props) => h(LibraryBody, { moduleId: 'plots', label: '图表库', sessionId: props && props.sessionId }),
            'ddj-manuscript': (props) => h(LibraryBody, { moduleId: 'manuscript', label: '手稿库', sessionId: props && props.sessionId }),
            'ddj-project-kb': (props) => h(LibraryBody, { moduleId: 'kb', label: '项目知识库', initialScope: 'project', sessionId: props && props.sessionId }),
          }
          PROJECT_TABS.forEach((tab, index) => {
            const id = RB_ID_PREFIX + tab.key
            child.effect(() => {
              try {
                return child.sidebarRightTabs.register({
                  id,
                  kind: tab.kind,
                  title: () => tab.label,
                  keepMounted: true,
                  guide: [
                    {
                      id: 'ddj-' + tab.key,
                      title: () => '叮咚鸡 · ' + tab.label,
                      description: () => tab.description,
                      order: 40 + index,
                    },
                  ],
                })
              } catch (error) {
                console.error('ddj-workbench: 右侧栏 tab 注册失败', tab.kind, error)
                return () => {}
              }
            }, 'ddj-workbench.rightbar-' + tab.key)
            const body = bodies[tab.kind]
            if (body) {
              child.slots.inject('sidebar.right.pane.tab', () =>
                child.slots.register({ name: 'sidebar.right.pane.tab', key: id }, body),
              )
            }
          })
        })
        if (typeof window !== 'undefined' && typeof document !== 'undefined') startWorkspaceWatcher()
      },
    }

  },
})
