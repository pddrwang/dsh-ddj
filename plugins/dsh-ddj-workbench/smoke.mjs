/**
 * 无头渲染冒烟测试：加载 client.js 的工厂，逐个模块 renderToString。
 * 依赖 /tmp/ddj-smoke 里的 react + react-dom（一次性安装，仅本机测试用）。
 * 用法：node smoke.mjs
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const requireSmoke = createRequire('/tmp/ddj-smoke/package.json')
const React = requireSmoke('react')
const { renderToString } = requireSmoke('react-dom/server')

const code = readFileSync(new URL('client.js', import.meta.url), 'utf8')
let captured
const fakeWindow = { __ModuleLoader__: { load(spec) { captured = spec } } }
const requireFn = (name) => {
  if (name === 'react') return React
  throw new Error(`unexpected require('${name}')`)
}
globalThis.window = fakeWindow
globalThis.fetch = () => Promise.reject(new Error('smoke: network disabled'))

new Function('window', 'require', code)(fakeWindow, requireFn)
if (!captured || typeof captured.factory !== 'function') {
  console.error('FAIL: module loader captured nothing')
  process.exit(1)
}
if (captured.id !== '@local/dsh-ddj-workbench') console.error(`WARN: unexpected module id ${captured.id}`)

const plugin = captured.factory(requireFn)
const modules = plugin.__modules || []
// 2026-11-25：api 模块并入运行环境后删除；左栏剩 4 个，总模块 8 个
const expected = ['settings', 'kb', 'skills', 'backend', 'results', 'literature', 'plots', 'manuscript']
const ids = modules.map((module) => module.id)
const problems = []
for (const id of expected) if (!ids.includes(id)) problems.push(`missing module: ${id}`)
const seen = new Set()
for (const module of modules) {
  if (seen.has(module.id)) problems.push(`duplicate module id: ${module.id}`)
  seen.add(module.id)
  if (!module.label) problems.push(`${module.id}: missing label`)
  if (typeof module.order !== 'number') problems.push(`${module.id}: missing order`)
  if (typeof module.View !== 'function') problems.push(`${module.id}: View is not a function`)
}
modules.sort((a, b) => (a.order || 0) - (b.order || 0))
let rendered = 0
for (const module of modules) {
  try {
    const html = renderToString(React.createElement(module.View, { onNavigate() {}, onChat() {} }))
    if (!html || html.length < 20) problems.push(`${module.id}: rendered empty output`)
    else rendered += 1
  } catch (error) {
    problems.push(`${module.id}: render threw ${error.message}`)
  }
}
try {
  const registrations = []
  const rightbarDefinitions = []
  const makeSlots = () => ({
    inject(_name, callback) {
      callback()
    },
    register(options, component) {
      registrations.push({ options, component })
      return () => {}
    },
  })
  const childCtx = {
    slots: makeSlots(),
    effect(callback) {
      return callback()
    },
    sidebarRightTabs: { register(definition) { rightbarDefinitions.push(definition); return () => {} } },
    sidebarRight: { openTab() {} },
  }
  plugin.apply({
    layout: { selectPanel() {} },
    slots: makeSlots(),
    inject(_deps, callback) {
      callback(childCtx)
    },
  })
  const rightbarBodies = registrations.filter((item) => item.options.name === 'sidebar.right.pane.tab')
  if (rightbarBodies.length !== 6) problems.push(`sidebar.right.pane.tab bodies: expected 6, got ${rightbarBodies.length}`)
  const kinds = rightbarDefinitions.map((item) => item.kind)
  for (const expectedKind of ['ddj-dashboard', 'ddj-conclusions', 'ddj-literature', 'ddj-figures', 'ddj-manuscript', 'ddj-project-kb']) {
    if (!kinds.includes(expectedKind)) problems.push(`rightbar kind missing: ${expectedKind}`)
  }
  const pulse = registrations.find((item) => item.options.name === 'conversation.session.header.utilities')
  if (!pulse || pulse.options.id !== 'dingdongji-pulse') problems.push('conversation pulse strip not registered')
  if (pulse) renderToString(React.createElement(pulse.component))
  const pulseDock = registrations.find((item) => item.options.name === 'conversation.input.dock')
  if (!pulseDock || pulseDock.options.id !== 'dingdongji-pulse') problems.push('conversation pulse dock not registered')
  if (pulseDock) renderToString(React.createElement(pulseDock.component))
  for (const body of rightbarBodies) renderToString(React.createElement(body.component))
  const main = registrations.find((item) => item.options.name === 'main')
  const sidebar = registrations.find((item) => item.options.name === 'sidebar.panellist')
  if (!main || main.options.key !== 'dingdongji') problems.push('main slot key dingdongji not registered')
  if (!sidebar || sidebar.options.id !== 'dingdongji') problems.push('sidebar.panellist id dingdongji not registered')
  if (main) renderToString(React.createElement(main.component))
  console.log(`registrations: main=${!!main} sidebar=${!!sidebar} order=${sidebar ? sidebar.options.order : '-'}`)
} catch (error) {
  problems.push(`apply threw: ${error.message}`)
}

console.log(`modules: ${modules.length}; rendered: ${rendered}`)
if (problems.length) {
  console.log('PROBLEMS:')
  for (const problem of problems) console.log(' - ' + problem)
  process.exitCode = 1
} else {
  console.log('SMOKE OK')
}
