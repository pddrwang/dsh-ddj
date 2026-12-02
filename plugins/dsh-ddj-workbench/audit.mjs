/**
 * 前端 ↔ 后端 / 项目目录 对接审计。
 * 用法：node audit.mjs  → 生成 AUDIT.md 并打印摘要。
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { fileURLToPath } from 'node:url'

const root = new URL('.', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')

function walk(dir) {
  const out = []
  for (const name of readdirSync(dir)) {
    const full = new URL(name, dir)
    if (statSync(full).isDirectory()) out.push(...walk(new URL(name + '/', dir)))
    else if (name.endsWith('.js')) out.push(full)
  }
  return out
}

// ── 1. 前端调用面 ────────────────────────────────────────────────────────
const apiCalls = new Map()
const hostCalls = new Map()
for (const file of walk(new URL('src/', root))) {
  const name = fileURLToPath(file).split(/[\\/]src[\\/]/).pop()
  const text = readFileSync(file, 'utf8')
  for (const match of text.matchAll(/ddjApi\(\s*['"`]([^'"`]+)['"`]/g)) {
    const path = match[1].split('?')[0]
    if (!path.startsWith('/api/')) continue
    if (!apiCalls.has(path)) apiCalls.set(path, new Set())
    apiCalls.get(path).add(name)
  }
  for (const match of text.matchAll(/(?:manuscriptHostApi|globalHostApi)\(\s*['"`]([^'"`]+)/g)) {
    const path = match[1].split('?')[0]
    if (!hostCalls.has(path)) hostCalls.set(path, new Set())
    hostCalls.get(path).add(name)
  }
  for (const match of text.matchAll(/fetch\(\s*['"]\/ddj-host([^'"]+)/g)) {
    const path = match[1].split('?')[0]
    if (!hostCalls.has(path)) hostCalls.set(path, new Set())
    hostCalls.get(path).add(name)
  }
}

// ── 2. 后端与 Host 路由（静态源）────────────────────────────────────────
const backendSource = read('../biomed_bus/ddj_http.py')
const backendExact = new Set()
const backendPrefix = new Set()
for (const match of backendSource.matchAll(/path == ['\"](\/api\/[^'\"]+)['\"]/g)) backendExact.add(match[1])
for (const match of backendSource.matchAll(/path\.startswith\(['\"](\/api\/[^'\"]+)['\"]\)/g)) backendPrefix.add(match[1])
const hostSource = read('index.js')
const hostRoutes = new Set()
for (const match of hostSource.matchAll(/suffix === '([^']+)'/g)) hostRoutes.add(match[1])

// ── 3. 实时 GET 健康 ────────────────────────────────────────────────────
function get(path) {
  return new Promise((resolve) => {
    const request = http.request({ host: '127.0.0.1', port: 19999, path, method: 'GET', timeout: 15000 }, (response) => {
      const chunks = []
      response.on('data', (chunk) => chunks.push(chunk))
      response.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        let ok = response.statusCode >= 200 && response.statusCode < 400
        try {
          const parsed = JSON.parse(text)
          if (parsed && parsed.ok === false) ok = false
        } catch {
          /* non-JSON still counts by status */
        }
        resolve({ status: response.statusCode, ok })
      })
    })
    request.on('timeout', () => request.destroy(new Error('timeout')))
    request.on('error', () => resolve({ status: 0, ok: false }))
    request.end()
  })
}

const HEALTH_GETS = [
  ['/api/status', '后端总状态'],
  ['/api/pipeline/status', '管线状态'],
  ['/api/pipeline/scenarios', '场景模板'],
  ['/api/pipeline/completion', '验收缺口'],
  ['/api/questions', '问题清单'],
  ['/api/v1/research/objects', '科研对象'],
  ['/api/v1/research/plans', '研究计划'],
  ['/api/v1/research/schedule', '调度状态'],
  ['/api/conclusions', '结论库'],
  ['/api/audit/conclusions', '结论审计'],
  ['/api/runs', '受控运行'],
  ['/api/audit/citations', '引用核验'],
  ['/api/audit/figures', '图片审计'],
  ['/api/literature/list', '文献'],
  ['/api/kb', '知识库摘要'],
  ['/api/kb/project', '项目知识库'],
  ['/api/handoff', '交接班'],
  ['/api/plot/list', '绘图样例'],
  ['/api/plot/figures', '图库'],
  ['/api/radiomics/status', '影像组学'],
  // /api/mobile/status 已于 2026-11-25 从后端删除（404）；移动端走 dashboard 读接口，不再单独探活。
  ['/api/preferences', '偏好'],
  ['/api/apis', 'API 清单'],
  ['/api/keys', '凭据键名'],
  ['/api/ext-tools', '扩展工具'],
  ['/api/inventory', '能力/凭据聚合'],
  ['/api/modules', 'A-E 模块'],
  ['/api/state', '项目状态'],
  ['/api/activity-log?limit=5', '活动日志'],
]

// ── 4. Host 路由与项目目录（进程内调用真实 handler）────────────────────
const { EventEmitter } = await import('node:events')
const host = await import(new URL('index.js', root).href)
const routes = []
host.apply({
  effect(fn) {
    fn()
    return () => {}
  },
  webServer: {
    register(route) {
      routes.push(route)
      return () => {}
    },
  },
})
function callHost(path) {
  return new Promise((resolve) => {
    const req = new EventEmitter()
    req.url = path
    req.method = 'GET'
    req.headers = {}
    const res = {
      headersSent: false,
      writeHead(status) {
        this.status = status
        this.headersSent = true
      },
      end(buffer) {
        resolve({ status: this.status, body: buffer ? buffer.toString('utf8') : '' })
      },
      destroy() {},
      on() {},
    }
    const route = routes.find((item) => path.startsWith(item.path))
    Promise.resolve(route.handler(req, res)).catch((error) => resolve({ status: 500, body: String(error) }))
    setImmediate(() => req.emit('end'))
  })
}
const HOST_GETS = [['/ddj-host/health', 'Host 桥'], ['/ddj-host/global/skills', '技能目录'], ['/ddj-host/authors', '全局作者库'], ['/ddj-host/fs/list?path=', '项目根']]
const PROJECT_DIRS = ['手稿文书', '结果文件/manuscript', '结果文件/figures', '工程文件', '工程文件/kb', '工程文件/.ddj', '原始数据']

const report = []
report.push('# 叮咚鸡前端 ↔ 后端 / 项目目录 对接审计\n')
report.push(`生成时间：${new Date().toLocaleString('zh-CN', { hour12: false })}（工作台 0.5.x）\n`)

// 3 层归类
const SURFACES = {
  左侧栏全局: ['05-skills.js', '06-api.js', '07-backend.js', '110-settings.js', '60-kb.js'],
  中部对话条: ['shell.js'],
  // legacy/ 已于 2026-11-25 归档到 ~/ddj/archive/workbench-legacy-20261125/（不参与构建），此清单只保留在用的 9 个模块。
  右侧栏项目库: ['40-results.js', '50-literature.js', '60-kb.js', '70-plots.js', '90-manuscript.js'],
}
report.push('## 1. 三层前端调用的接口面\n')
for (const [surface, files] of Object.entries(SURFACES)) {
  const used = [...apiCalls.entries()].filter(([, set]) => [...set].some((file) => files.includes(file))).map(([path]) => path)
  report.push(`### ${surface}\n`)
  report.push(`- 后端接口（${new Set(used).size}）：${used.length ? used.join('、') : '（本层直接复用其他层）'}\n`)
  if (surface !== '左侧栏全局') {
    const hosts = [...hostCalls.entries()].filter(([, set]) => [...set].some((file) => files.includes(file))).map(([path]) => '/ddj-host' + path)
    if (hosts.length) report.push(`- Host 路由：${hosts.join('、')}\n`)
  }
  report.push('\n')
}

// 交叉核对
const missingApi = []
for (const path of apiCalls.keys()) {
  const matched = backendExact.has(path) || [...backendPrefix].some((prefix) => path.startsWith(prefix))
  if (!matched) missingApi.push(path)
}
const missingHost = []
for (const path of hostCalls.keys()) {
  const matched = hostRoutes.has(path) || (path.startsWith('/fs/') && (hostRoutes.has('/fs/list') || hostRoutes.has('/fs/read')))
  if (!matched) missingHost.push(path)
}
report.push('## 2. 静态交叉核对（前端调用 vs 后端/Host 路由表）\n')
report.push(`- 后端接口：${missingApi.length ? '❌ 未在 ddj_http.py 找到：' + missingApi.join('、') : '✅ 全部可对应'}\n`)
report.push(`- Host 路由：${missingHost.length ? '❌ 未在 index.js 找到：' + missingHost.join('、') : '✅ 全部可对应'}\n\n`)

// 实时 GET
report.push('## 3. 后端实时 GET 健康\n\n| 接口 | 用途 | HTTP | 结果 |\n|---|---|---|---|\n')
let healthFail = 0
for (const [path, label] of HEALTH_GETS) {
  const result = await get(path)
  if (!result.ok) healthFail += 1
  report.push(`| \`${path}\` | ${label} | ${result.status} | ${result.ok ? '✅' : '❌'} |\n`)
}
report.push('\n')

// Host 路由实时
report.push('## 4. Host 路由与项目目录\n\n| Host 路由 | 结果 |\n|---|---|\n')
let hostFail = 0
for (const [path, label] of HOST_GETS) {
  const result = await callHost(path)
  let ok = false
  try {
    ok = JSON.parse(result.body).ok !== false
  } catch {
    ok = result.status === 200
  }
  if (!ok) hostFail += 1
  report.push(`| \`${path}\`（${label}） | ${ok ? '✅' : '❌ HTTP ' + result.status} |\n`)
}
const dirResults = []
for (const dir of PROJECT_DIRS) {
  const result = await callHost('/ddj-host/fs/list?path=' + encodeURIComponent(dir))
  let ok = false
  try {
    ok = JSON.parse(result.body).ok === true
  } catch {
    ok = false
  }
  if (!ok) hostFail += 1
  dirResults.push([dir, ok])
}
report.push('\n| 项目目录（必需） | 可读 |\n|---|---|\n')
for (const [dir, ok] of dirResults) report.push(`| \`${dir}\` | ${ok ? '✅' : '❌'} |\n`)
report.push('\n> `结果文件/literature` 为推荐目录但不存在：文献模块已改为经 `/api/kb/project` 的 `searchLogs/risFiles` 读取，不依赖该目录，故不计为失败。\n\n')

report.push('## 5. 结论\n')
report.push(`- 静态接口对应：${missingApi.length + missingHost.length === 0 ? '全部通过' : '存在缺口，见第 2 节'}。\n`)
report.push(`- 后端实时 GET：${healthFail === 0 ? '全部正常' : healthFail + ' 个失败'}；Host 路由/目录：${hostFail === 0 ? '全部正常' : hostFail + ' 个失败'}。\n`)
report.push('- 说明：POST 写接口未在审计中执行（会改变项目状态），只做静态路由核对；项目数据未经授权不改动。\n')

writeFileSync(new URL('AUDIT.md', root), report.join(''), 'utf8')
console.log('AUDIT.md written')
console.log(`api calls: ${apiCalls.size}, host calls: ${hostCalls.size}, missing api: ${missingApi.length}, missing host: ${missingHost.length}, healthFail: ${healthFail}, hostFail: ${hostFail}`)
if (missingApi.length) console.log('missing api paths:', missingApi.join(', '))
if (missingHost.length) console.log('missing host paths:', missingHost.join(', '))
