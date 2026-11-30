/**
 * 交互式 UI 冒烟：在 jsdom 里渲染工作台，逐个点开 5 个全局控制模块（设置/知识库/技能/API/后端），
 * fetch 直接代理到真实后端（127.0.0.1:19999），捕获渲染/运行期错误。
 * 依赖 /tmp/ddj-smoke 的 react/react-dom/jsdom。
 * 用法：node smoke-ui.mjs
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import http from 'node:http'
import { JSDOM } from '/tmp/ddj-smoke/node_modules/jsdom/lib/api.js'

const requireSmoke = createRequire('/tmp/ddj-smoke/package.json')
const React = requireSmoke('react')
const ReactDOMClient = requireSmoke('react-dom/client')
const { act } = requireSmoke('react-dom/test-utils')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/' })
const { window } = dom
globalThis.window = window
globalThis.document = window.document
try {
  Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true })
} catch {
  /* Node 24 exposes a read-only global navigator; jsdom's is reachable through window */
}
globalThis.HTMLElement = window.HTMLElement
globalThis.Element = window.Element
globalThis.Node = window.Node
globalThis.MutationObserver = window.MutationObserver
globalThis.getComputedStyle = window.getComputedStyle
globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0)
globalThis.cancelAnimationFrame = (id) => clearTimeout(id)
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.window.IS_REACT_ACT_ENVIRONMENT = true
window.confirm = () => false
window.prompt = () => null

const pending = new Set()
const slow = []
function backendFetch(url, init) {
  return new Promise((resolve) => {
    const target = new URL(url, 'http://local')
    if (!target.pathname.startsWith('/ddj-api')) {
      if (target.pathname === '/ddj-host/health') {
        return resolve(new Response(JSON.stringify({ ok: true, workspace: '/tmp', features: ['fs/list'] }), { status: 200, headers: { 'content-type': 'application/json' } }))
      }
      return resolve(new Response(JSON.stringify({ ok: false, error: 'host_not_ready' }), { status: 503, headers: { 'content-type': 'application/json' } }))
    }
    const path = target.pathname.replace('/ddj-api', '') + target.search
    const startedAt = Date.now()
    pending.add(path)
    const done = () => {
      pending.delete(path)
      slow.push([path, Date.now() - startedAt])
    }
    const request = http.request(
      { host: '127.0.0.1', port: 19999, path, method: (init && init.method) || 'GET', headers: { accept: 'application/json', ...((init && init.headers) || {}) }, timeout: 20000 },
      (response) => {
        const chunks = []
        response.on('data', (chunk) => chunks.push(chunk))
        response.on('end', () => {
          done()
          resolve(new Response(Buffer.concat(chunks), { status: response.statusCode || 500, headers: { 'content-type': response.headers['content-type'] || 'application/json' } }))
        })
      },
    )
    request.on('timeout', () => request.destroy(new Error('backend timeout')))
    request.on('error', (error) => {
      done()
      resolve(new Response(JSON.stringify({ ok: false, error: String(error.message || error) }), { status: 502, headers: { 'content-type': 'application/json' } }))
    })
    if (init && init.body) request.write(init.body)
    request.end()
  })
}
globalThis.fetch = backendFetch
window.fetch = backendFetch

const errors = []
const originalError = console.error
console.error = (...args) => {
  const text = args.map((value) => (value instanceof Error ? value.stack || value.message : String(value))).join(' ')
  if (!/not wrapped in act|ReactDOMTestUtils.act/.test(text)) errors.push(text)
}
window.addEventListener('error', (event) => errors.push('window.error: ' + (event.error && event.error.stack ? event.error.stack : event.message)))
window.addEventListener('unhandledrejection', (event) => errors.push('unhandledrejection: ' + String(event.reason && event.reason.stack ? event.reason.stack : event.reason)))

const code = readFileSync(new URL('client.js', import.meta.url), 'utf8')
let captured
const fakeWindow = window
fakeWindow.__ModuleLoader__ = { load(spec) { captured = spec } }
const requireFn = (name) => {
  if (name === 'react') return React
  throw new Error(`unexpected require('${name}')`)
}
new Function('window', 'require', code)(fakeWindow, requireFn)
const plugin = captured.factory(requireFn)

const root = ReactDOMClient.createRoot(document.getElementById('root'))
const registrations = []
const rightbarDefinitions = []
const makeSlots = () => ({
  inject(_name, callback) { callback() },
  register(options, component) { registrations.push({ options, component }); return () => {} },
})
plugin.apply({
  layout: { selectPanel() {} },
  slots: makeSlots(),
  inject(_deps, callback) {
    callback({
      slots: makeSlots(),
      effect(callback2) { return callback2() },
      sidebarRightTabs: { register(definition) { rightbarDefinitions.push(definition); return () => {} } },
      sidebarRight: { openTab() {} },
    })
  },
})
console.log(`rightbar tab type: ${rightbarDefinitions.map((item) => item.kind).join(',') || 'none'}`)
const main = registrations.find((item) => item.options.name === 'main')
if (!main) {
  console.error('FAIL: main slot not registered')
  process.exit(1)
}

await act(async () => {
  root.render(React.createElement(main.component))
  await sleep(800)
})

if (!document.querySelector('.ddj-workbench')) errors.push('workbench shell missing')
if (!document.querySelector('.ddj-rail')) errors.push('sidebar rail missing')
const tabs = Array.from(document.querySelectorAll('button[data-module]'))
console.log(`sidebar modules: ${tabs.length} (${tabs.map((tab) => tab.textContent).join(' / ')})`)
const report = []
for (const tab of tabs) {
  errors.length = 0
  const label = tab.textContent || '?'
  tab.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
  await sleep(120)
  await act(async () => {
    await sleep(1200)
  })
  await sleep(400)
  const text = document.body.textContent || ''
  const failed = text.includes('请求失败')
  const empty = text.length < 200
  report.push({ label, errors: errors.slice(0, 3), failed, empty, length: text.length, pending: [...pending], slow: slow.slice(-3) })
  slow.length = 0
}
console.log('\nper-tab:')
for (const item of report) {
  const state = item.errors.length ? 'ERROR' : item.failed ? 'ERRORBOX' : item.empty ? 'EMPTY' : 'OK'
  console.log(`- ${item.label.padEnd(6)} ${state} (len=${item.length}${item.failed ? ', shows 请求失败' : ''}) pending=${JSON.stringify(item.pending)} slow=${JSON.stringify(item.slow)}`)
  for (const error of item.errors) console.log('    ' + error.split('\n').slice(0, 2).join(' | ').slice(0, 240))
}
const broken = report.filter((item) => item.errors.length || item.empty)
console.log(`\nmodules: ${tabs.length}; broken: ${broken.length + errors.length}`)
try { window.close() } catch {}
process.exit(broken.length || errors.length ? 1 : 0)
