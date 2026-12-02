/**
 * 叮咚鸡研究工作台 Host half.
 *
 * Two same-origin route families, both loopback-only because the DSH webserver
 * binds loopback:
 *
 *  - `/ddj-api/*`  proxies the local biomed control plane (127.0.0.1:19999).
 *                  The backend rejects browser Origins, so the proxy owns one
 *                  backend context cookie and forwards only `/api/` paths.
 *  - `/ddj-host/*` local capabilities the VS Code extension used to provide
 *                  through the extension host: workspace-scoped file listing
 *                  and reading, DOCX→HTML rendering, and the global author
 *                  library. Every path is resolved inside the project root
 *                  reported by the backend; `..` and symlink escapes are
 *                  rejected.
 */
import { execFile } from 'node:child_process'
import { mkdir, open, readdir, readFile, realpath, rename, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

export const name = 'ddj-workbench'
export const inject = ['webServer']

const DDJ_ROOT = path.resolve(process.env.DDJ_ROOT || path.join(homedir(), 'ddj'))
const BACKEND = process.env.DDJ_BACKEND || 'http://127.0.0.1:19999'
const API_PREFIX = '/ddj-api'
const HOST_PREFIX = '/ddj-host'
const MAX_BODY = 2 * 1024 * 1024
const MAX_READ = 2 * 1024 * 1024
const MAX_LIST = 500
// 后端有长任务（影像组学提取 3600s、绘图体检 300s、图片审计 180s、统计报告 120s），
// 代理不能比后端先放弃；超时后前端提示“任务可能仍在后端继续”。
const PROXY_TIMEOUT_MS = 15 * 60 * 1000
const AUTHORS_FILE = path.join(DDJ_ROOT, 'submissions', '工程文件', 'authors.json')

const run = promisify(execFile)

let workspaceCache = { at: 0, value: '' }

async function backendWorkspace() {
  if (workspaceCache.value && Date.now() - workspaceCache.at < 10000) return workspaceCache.value
  const headers = { accept: 'application/json' }
  applyContextCookie(headers)
  const response = await fetch(`${BACKEND}/api/pipeline/status`, { headers, signal: AbortSignal.timeout(5000) })
  if (!response.ok) fail(503, '后端工作区状态不可用（HTTP ' + response.status + '）')
  const body = await response.json()
  workspaceCache = { at: Date.now(), value: body.workspace || '' }
  return workspaceCache.value
}

function trustedRequest(req) {
  const method = String(req.method || 'GET').toUpperCase()
  const site = String(req.headers['sec-fetch-site'] || '').toLowerCase()
  if (site === 'cross-site') return false
  const origin = String(req.headers['origin'] || '')
  if (origin && origin !== 'null') {
    let parsed
    try {
      parsed = new URL(origin)
    } catch {
      return false
    }
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      const host = String(parsed.host || '').toLowerCase()
      const requestHost = String(req.headers['host'] || '').toLowerCase()
      if (host !== requestHost) return false
    }
  }
  // 写操作要求自定义头：跨站表单/简单请求无法伪造，浏览器会先发 CORS 预检
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    if (String(req.headers['x-ddj-workbench'] || '') !== '1') return false
  }
  return true
}

function fail(status, message) {
  const error = new Error(message)
  error.status = status
  throw error
}

function inside(root, target) {
  return target === root || target.startsWith(root + path.sep)
}

async function resolveInside(root, relative) {
  const candidate = path.resolve(root, relative || '.')
  if (!inside(root, candidate)) fail(403, '路径越出项目目录')
  let real
  try {
    real = await realpath(candidate)
  } catch {
    fail(404, '路径不存在')
  }
  const realRoot = await realpath(root)
  if (!inside(realRoot, real)) fail(403, '路径越出项目目录')
  return real
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY) {
        const error = new Error('请求体过大')
        error.status = 413
        reject(error)
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(data))
}

async function handleApi(req, res, url) {
  if (!trustedRequest(req)) {
    sendJson(res, 403, { ok: false, error: '跨来源请求被拒绝' })
    return
  }
  const suffix = url.pathname.slice(API_PREFIX.length) || '/'
  if (!suffix.startsWith('/api/')) {
    sendJson(res, 403, { ok: false, error: '仅允许 /api/ 路径' })
    return
  }
  const headers = { accept: 'application/json' }
  applyContextCookie(headers)
  const contentType = req.headers['content-type']
  if (contentType) headers['content-type'] = contentType
  const method = req.method || 'GET'
  const body = method === 'GET' || method === 'HEAD' ? undefined : await readBody(req)
  const response = await fetch(`${BACKEND}${suffix}${url.search}`, {
    method,
    headers,
    body,
    signal: AbortSignal.timeout(PROXY_TIMEOUT_MS),
  })
  captureContextCookie(response)
  const buffer = Buffer.from(await response.arrayBuffer())
  res.writeHead(response.status, {
    'content-type': response.headers.get('content-type') || 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(buffer)
}

let contextCookie = ''
function applyContextCookie(headers) {
  if (contextCookie) headers.cookie = contextCookie
}
function captureContextCookie(response) {
  for (const raw of response.headers.getSetCookie?.() ?? []) {
    const pair = raw.split(';')[0] || ''
    if (pair.startsWith('ddj_context=')) contextCookie = pair
  }
}

async function listDirectory(root, relative) {
  const target = await resolveInside(root, relative)
  const info = await stat(target)
  if (!info.isDirectory()) fail(400, '不是目录')
  const dirents = await readdir(target, { withFileTypes: true })
  const entries = await Promise.all(
    dirents.slice(0, MAX_LIST).map(async (dirent) => {
      const absolute = path.join(target, dirent.name)
      let size = 0
      let mtime = 0
      try {
        const entryInfo = await stat(absolute)
        size = entryInfo.size
        mtime = entryInfo.mtimeMs
      } catch {
        /* broken symlink */
      }
      return {
        name: dirent.name,
        path: path.relative(root, absolute),
        dir: dirent.isDirectory(),
        size,
        mtime,
      }
    }),
  )
  entries.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name, 'zh') : a.dir ? -1 : 1))
  return { ok: true, workspace: root, path: path.relative(root, target) || '.', entries, truncated: dirents.length > MAX_LIST }
}

async function readTextFile(root, relative) {
  const target = await resolveInside(root, relative)
  const info = await stat(target)
  if (info.isDirectory()) fail(400, '目标是目录')
  const handle = await open(target, 'r')
  try {
    const truncated = info.size > MAX_READ
    const limit = truncated ? 200 * 1024 : Math.min(info.size, MAX_READ)
    const buffer = Buffer.alloc(limit)
    const { bytesRead } = await handle.read(buffer, 0, limit, 0)
    return {
      ok: true,
      path: path.relative(root, target),
      text: buffer.subarray(0, bytesRead).toString('utf8'),
      truncated,
      size: info.size,
    }
  } finally {
    await handle.close()
  }
}

async function readAuthors() {
  try {
    const text = await readFile(AUTHORS_FILE, 'utf8')
    const parsed = JSON.parse(text)
    return Array.isArray(parsed) ? parsed : Array.isArray(parsed.authors) ? parsed.authors : []
  } catch {
    return []
  }
}

async function writeAuthors(authors) {
  if (!Array.isArray(authors)) fail(400, 'authors 必须是数组')
  await mkdir(path.dirname(AUTHORS_FILE), { recursive: true })
  const temporary = AUTHORS_FILE + '.tmp-' + process.pid
  await writeFile(temporary, JSON.stringify({ authors }, null, 2) + '\n', 'utf8')
  await rename(temporary, AUTHORS_FILE)
}

async function docxToHtml(root, relative) {
  const target = await resolveInside(root, relative)
  if (path.extname(target).toLowerCase() !== '.docx') fail(400, '仅支持 DOCX')
  if (process.platform === 'darwin') {
    try {
      const { stdout } = await run('textutil', ['-convert', 'html', '-stdout', target], { maxBuffer: 16 * 1024 * 1024 })
      return { ok: true, html: stdout }
    } catch {
      /* textutil missing or conversion failed; use the portable fallback. */
    }
  }
  try {
    const script = path.join(DDJ_ROOT, 'tools', 'docx_to_html.py')
    const candidates = process.env.DDJ_PYTHON
      ? [{ cmd: process.env.DDJ_PYTHON, prefix: [] }]
      : process.platform === 'win32'
        ? [{ cmd: 'py', prefix: ['-3'] }, { cmd: 'python', prefix: [] }]
        : [{ cmd: 'python3', prefix: [] }, { cmd: 'python', prefix: [] }]
    let lastError = null
    for (const candidate of candidates) {
      try {
        const { stdout } = await run(candidate.cmd, [...candidate.prefix, script, target], { maxBuffer: 16 * 1024 * 1024 })
        return { ok: true, html: stdout }
      } catch (error) {
        lastError = error
      }
    }
    throw lastError || new Error('Python 不可用')
  } catch (error) {
    fail(501, `本机 DOCX 渲染不可用：${error.message}`)
  }
}

// 与扩展 manuscripts.ts 的 authorBlock 格式一致。
function authorBlock(authors) {
  const clean = (value) => String(value || '').replace(/[\r\n<>]/g, ' ').trim()
  const lines = authors.map(
    (author, index) =>
      `${index + 1}. ${clean(author.name)}${author.corresponding ? '（通讯作者）' : ''} — ${clean(author.affiliation)}\n   ORCID：${clean(author.orcid) || '未提供'}；贡献：${clean(author.contribution) || '待确认'}`,
  )
  return '<!-- DDJ AUTHORS START -->\n## 作者信息（待全体作者确认）\n\n' + lines.join('\n\n') + '\n<!-- DDJ AUTHORS END -->\n'
}

const AUTHORS_BLOCK = /<!-- DDJ AUTHORS START -->[\s\S]*?<!-- DDJ AUTHORS END -->\n?/

async function applyAuthorsToManuscript(root, relative, authors) {
  if (!Array.isArray(authors) || !authors.length) fail(400, '请至少选择一位作者')
  const target = await resolveInside(root, relative)
  if (!/\.(md|txt)$/i.test(target)) fail(400, '只能写入手稿文书/结果文件/manuscript 下的 Markdown 或 TXT')
  const info = await stat(target)
  if (info.size > 2 * 1024 * 1024) fail(413, '手稿超过 2MB，请用编辑器处理')
  const cleaned = authors
    .map((author) => ({
      name: String((author && author.name) || '').trim(),
      affiliation: String((author && author.affiliation) || '').trim(),
      orcid: String((author && author.orcid) || '').trim(),
      contribution: String((author && author.contribution) || '').trim(),
      corresponding: !!(author && author.corresponding),
    }))
    .filter((author) => author.name && author.affiliation)
  if (!cleaned.length) fail(400, '所选作者缺少姓名或单位')
  const text = await readFile(target, 'utf8')
  const block = authorBlock(cleaned)
  const next = AUTHORS_BLOCK.test(text) ? text.replace(AUTHORS_BLOCK, () => block) : text + '\n\n' + block
  const backup = `${target}.${Date.now()}.bak`
  await writeFile(backup, text, { flag: 'wx' })
  await writeFile(target, next, 'utf8')
  return { ok: true, path: path.relative(root, target), backup: path.relative(root, backup), authors: cleaned.length }
}

const GLOBAL_SKILLS_DIR = path.join(DDJ_ROOT, 'skills')
const SESSIONS_ROOT = path.join(process.env.DSH_HOME || path.join(homedir(), '.dsh'), 'sessions')


function decodeWorkspaceDir(name) {
  let text = String(name || '')
  if (text.startsWith('--')) text = text.slice(2)
  if (text.endsWith('--')) text = text.slice(0, -2)
  text = text.replace(/~([0-9A-Fa-f]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  text = text.replace(/-/g, '/')
  if (!text.startsWith('/')) text = '/' + text
  return text
}

/** 将会话 ID 映射到 DSH 会话目录所属工作区（只读）；不传 sessionId 时取最近活跃会话。 */

const DSH_HOME = process.env.DSH_HOME || path.join(homedir(), '.dsh')
const REMOTE_STATE_ROOT = path.join(DSH_HOME, 'ds-harness-remote', 'servers')
const REMOTE_LOG = path.join(DSH_HOME, 'logs', 'ds-harness-remote', 'host.log')

async function readJsonIfExists(file, fallback = null) {
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch {
    return fallback
  }
}

/** Read installed DSH Remote plugin + host state for the dashboard. Never returns secrets. */
async function readRemoteStatus() {
  const status = {
    ok: true,
    installed: false,
    version: '',
    serverUrl: '',
    deviceName: '',
    accountKind: '',
    authorizationMethod: '',
    inboundOnly: false,
    hostOnly: false,
    peers: [],
    controlOnline: false,
    lastPeerAt: '',
    lastTransport: '',
    lastEventAt: '',
    recentErrors: 0,
  }
  const profileDir = path.join(DSH_HOME, 'profiles', 'desktop')
  const pluginDir = path.join(profileDir, 'node_modules', 'ds-harness-remote')
  try {
    const pkg = JSON.parse(await readFile(path.join(pluginDir, 'package.json'), 'utf8'))
    status.installed = true
    status.version = String(pkg.version || '')
  } catch {
    /* plugin not installed */
  }
  let serverDirs = []
  try {
    serverDirs = (await readdir(REMOTE_STATE_ROOT, { withFileTypes: true })).filter((entry) => entry.isDirectory())
  } catch {
    return status
  }
  let newest = null
  for (const entry of serverDirs) {
    const hostDir = path.join(REMOTE_STATE_ROOT, entry.name, 'host')
    try {
      const info = await stat(hostDir)
      if (!newest || info.mtimeMs > newest.mtimeMs) newest = { dir: hostDir, mtimeMs: info.mtimeMs }
    } catch {
      /* ignore */
    }
  }
  if (newest) {
    const credentials = (await readJsonIfExists(path.join(newest.dir, 'server-credentials.json'), {})) || {}
    const device = (await readJsonIfExists(path.join(newest.dir, 'device.json'), {})) || {}
    const pairingOnly = (await readJsonIfExists(path.join(newest.dir, 'pairing-host-only.json'), {})) || {}
    const trusted = (await readJsonIfExists(path.join(newest.dir, 'trusted-peers.json'), {})) || {}
    status.serverUrl = String(credentials.serverUrl || '')
    status.deviceName = String(device.name || '')
    status.accountKind = String(credentials.accountKind || '')
    status.authorizationMethod = String(credentials.authorizationMethod || '')
    status.inboundOnly = credentials.inboundOnly === true
    status.hostOnly = pairingOnly.hostOnly === true
    status.peers = Array.isArray(trusted.peers)
      ? trusted.peers.slice(0, 20).map((peer) => ({ name: String(peer.name || ''), platform: String(peer.platform || '') }))
      : []
  }
  try {
    const info = await stat(REMOTE_LOG)
    status.lastEventAt = new Date(info.mtimeMs).toISOString()
    const text = (await readFile(REMOTE_LOG, 'utf8')).slice(-200_000)
    const lines = text.split('\n').filter(Boolean).slice(-400)
    const active = new Set()
    for (const line of lines) {
      const time = (line.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)/) || [])[1] || ''
      if (line.includes('server control connection online')) status.controlOnline = true
      if (line.includes('server control connection failed')) status.controlOnline = false
      const ready = line.match(/authenticated peer channel ready .*"connectionId":"([^"]+)".*"transport":"([^"]+)"/)
      if (ready) {
        active.add(ready[1])
        status.lastPeerAt = time
        status.lastTransport = ready[2]
      }
      const disconnected = line.match(/peer connection disconnected .*"connectionId":"([^"]+)"/)
      if (disconnected) active.delete(disconnected[1])
    }
    status.activePeers = active.size
    if (status.lastPeerAt) {
      const seen = Date.parse(status.lastPeerAt)
      if (Number.isFinite(seen) && Date.now() - seen > 30 * 60 * 1000) status.activePeers = 0
    }
    status.recentErrors = lines.filter((line) => line.includes('[WARN]') || line.includes('failed')).length
  } catch {
    /* no remote log yet */
  }
  return status
}


async function resolveSessionWorkspace(sessionId) {
  const clean = String(sessionId || '').trim()
  const target = /^[0-9a-fA-F-]{8,80}$/.test(clean) ? 'session-' + clean : ''
  let entries = []
  try {
    entries = await readdir(SESSIONS_ROOT, { withFileTypes: true })
  } catch (error) {
    fail(503, 'DSH 会话目录不可读：' + error.message)
  }
  let found = null
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith('--')) continue
    const workspaceDir = path.join(SESSIONS_ROOT, entry.name)
    if (target) {
      try {
        const info = await stat(path.join(workspaceDir, target))
        if (info.isDirectory()) found = { encoded: entry.name, at: info.mtimeMs, sessionId: clean }
      } catch {
        /* 不在该工作区 */
      }
    } else {
      try {
        const children = await readdir(workspaceDir, { withFileTypes: true })
        for (const child of children) {
          if (!child.isDirectory() || !child.name.startsWith('session-')) continue
          const info = await stat(path.join(workspaceDir, child.name))
          if (!found || info.mtimeMs > found.at) {
            found = { encoded: entry.name, at: info.mtimeMs, sessionId: child.name.slice('session-'.length) }
          }
        }
      } catch {
        /* 跳过不可读目录 */
      }
    }
    if (found && target) break
  }
  if (!found) fail(404, '找不到该会话对应的工作区')
  const workspace = decodeWorkspaceDir(found.encoded)
  try {
    const info = await stat(workspace)
    if (!info.isDirectory()) fail(404, '工作区目录不存在：' + workspace)
  } catch {
    fail(404, '工作区目录不存在：' + workspace)
  }
  return { ok: true, sessionId: found.sessionId, workspace, encoded: found.encoded }
}


async function listGlobalSkills() {
  const root = GLOBAL_SKILLS_DIR
  let dirents
  try {
    dirents = await readdir(root, { withFileTypes: true })
  } catch (error) {
    fail(503, `技能目录不可读：${error.message}`)
  }
  const skills = []
  for (const dirent of dirents.slice(0, 400)) {
    const absolute = path.join(root, dirent.name)
    let hasSkillMd = false
    let description = ''
    let mtime = 0
    try {
      const info = await stat(absolute)
      mtime = info.mtimeMs
    } catch {
      /* broken symlink */
    }
    try {
      const skillFile = dirent.isDirectory() ? path.join(absolute, 'SKILL.md') : dirent.name.endsWith('.md') ? absolute : ''
      if (skillFile) {
        const text = await readFile(skillFile, 'utf8')
        hasSkillMd = true
        const match = /^---[\s\S]*?description:\s*["']?([^"'\n]+)/m.exec(text.slice(0, 4000))
        if (match) description = match[1].trim().slice(0, 200)
      }
    } catch {
      /* no SKILL.md */
    }
    skills.push({ name: dirent.name, dir: dirent.isDirectory(), hasSkillMd, description, mtime })
  }
  skills.sort((a, b) => Number(b.hasSkillMd) - Number(a.hasSkillMd) || a.name.localeCompare(b.name, 'zh'))
  return { ok: true, root, count: skills.length, skills }
}

const OPENABLE_EXTENSIONS = new Set(['.docx', '.doc', '.docm', '.pdf', '.md', '.txt', '.tex', '.png', '.jpg', '.jpeg', '.webp', '.gif'])

async function openWithSystemApp(root, relative) {
  const target = await resolveInside(root, relative)
  const extension = path.extname(target).toLowerCase()
  if (!OPENABLE_EXTENSIONS.has(extension)) fail(403, '该文件类型不允许从工作台打开')
  await run('open', [target])
  return { ok: true, path: path.relative(root, target) }
}

async function handleHost(req, res, url) {
  try {
    if (!trustedRequest(req)) {
      sendJson(res, 403, { ok: false, error: '跨来源请求被拒绝' })
      return
    }
    const root = await backendWorkspace()
    if (!root) fail(503, '后端未报告项目工作区')
    const suffix = url.pathname.slice(HOST_PREFIX.length) || '/'
    if (suffix === '/health') {
      sendJson(res, 200, { ok: true, workspace: root, features: ['fs/list', 'fs/read', 'docx', 'authors', 'authors/apply', 'open', 'global/skills', 'workspace-resolve', 'remote/status'] })
      return
    }
    if (suffix === '/fs/list') {
      sendJson(res, 200, await listDirectory(root, url.searchParams.get('path') || ''))
      return
    }
    if (suffix === '/fs/read') {
      sendJson(res, 200, await readTextFile(root, url.searchParams.get('path') || ''))
      return
    }
    if (suffix === '/docx') {
      sendJson(res, 200, await docxToHtml(root, url.searchParams.get('path') || ''))
      return
    }
    if (suffix === '/global/skills') {
      sendJson(res, 200, await listGlobalSkills())
      return
    }
    if (suffix === '/workspace-resolve') {
      sendJson(res, 200, await resolveSessionWorkspace(url.searchParams.get('sessionId') || ''))
      return
    }
    if (suffix === '/remote/status') {
      sendJson(res, 200, await readRemoteStatus())
      return
    }
    if (suffix === '/authors') {
      if (req.method === 'POST') {
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}')
        await writeAuthors(body.authors)
        sendJson(res, 200, { ok: true })
        return
      }
      sendJson(res, 200, { ok: true, authors: await readAuthors() })
      return
    }
    if (suffix === '/authors/apply') {
      if (req.method !== 'POST') fail(405, '仅支持 POST')
      const body = JSON.parse((await readBody(req)).toString('utf8') || '{}')
      sendJson(res, 200, await applyAuthorsToManuscript(root, body.path || '', body.authors))
      return
    }
    if (suffix === '/open') {
      if (req.method !== 'POST') fail(405, '仅支持 POST')
      const body = JSON.parse((await readBody(req)).toString('utf8') || '{}')
      sendJson(res, 200, await openWithSystemApp(root, body.path || ''))
      return
    }
    sendJson(res, 404, { ok: false, error: '未知的 /ddj-host 路由' })
  } catch (error) {
    sendJson(res, error.status || 500, { ok: false, error: error.message })
  }
}

export function apply(ctx) {
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'prefix',
        path: API_PREFIX,
        handler: (req, res) => handleApi(req, res, new URL(req.url ?? '/', 'http://localhost')).catch((error) => {
          if (!res.headersSent) sendJson(res, error.status || 500, { ok: false, error: error.message })
          else res.destroy()
        }),
      }),
    'ddj-workbench.api',
  )
  ctx.effect(
    () => ctx.webServer.register({ kind: 'prefix', path: HOST_PREFIX, handler: (req, res) => handleHost(req, res, new URL(req.url ?? '/', 'http://localhost')) }),
    'ddj-workbench.host',
  )
}
