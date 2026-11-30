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
