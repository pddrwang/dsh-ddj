#!/usr/bin/env node
// serve.mjs — 本地静态主机：把 market/index.json 与 icons/ 暴露给 DSH「插件 → 发现 → 添加索引源」。
// 用法：node market/serve.mjs [port]    默认 http://127.0.0.1:19998/index.json
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(fileURLToPath(import.meta.url))
const port = Number(process.argv[2] || process.env.DDJ_MARKET_PORT || 19998)
const types = { '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' }

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://127.0.0.1:${port}`)
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.json'
    const file = path.join(root, rel)
    if (!file.startsWith(root + path.sep)) { res.writeHead(403).end('forbidden'); return }
    const body = await readFile(file)
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' })
    res.end(body)
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('not found')
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`叮咚鸡插件索引: http://127.0.0.1:${port}/index.json`)
  console.log('在 DSH：插件 → 实验性插件 → 自定义插件索引（开启）→ 发现 → 添加索引源 → 粘贴上面的 URL')
})
