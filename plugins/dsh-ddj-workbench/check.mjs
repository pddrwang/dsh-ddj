/**
 * 集成前检查：构建 client.js 并做契约/安全静态检查。
 * 用法：node check.mjs
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = new URL('.', import.meta.url)
// 2026-11-25 去冗余：左栏合并为 4 个（settings / kb / skills / backend「运行环境」），
// 06-api.js 已并入 07-backend.js 后删除，故这里只剩 8 个模块。
const expected = [
  ['settings', '设置'],
  ['kb', '知识库'],
  ['skills', '技能 / MCP'],
  ['backend', '运行环境'],
  ['results', '结果'],
  ['literature', '文献'],
  ['plots', '绘图'],
  ['manuscript', '手稿'],
]

execFileSync(process.execPath, [fileURLToPath(new URL('build.mjs', root))], { stdio: 'inherit' })
execFileSync(process.execPath, ['--check', fileURLToPath(new URL('client.js', root))], { stdio: 'inherit' })

const source = readFileSync(new URL('client.js', root), 'utf8')
const files = readdirSync(new URL('src/modules/', root)).filter((name) => name.endsWith('.js')).sort()

let failed = 0
for (const [id, label] of expected) {
  const present = new RegExp(`id: '${id}'[\\s\\S]{0,80}label: '${label}'`).test(source)
  if (!present) {
    console.log(`MISSING module ${id} (${label})`)
    failed += 1
  }
}

const forbidden = [
  ['直接访问 19999', /127\.0\.0\.1:19999/],
  ['iframe', /<iframe/i],
  ['document.body 写入', /document\.body/],
  ['硬编码颜色', /#[0-9a-fA-F]{6}\b/],
]
for (const [name, pattern] of forbidden) {
  const match = pattern.exec(source)
  if (match) {
    console.log(`FORBIDDEN ${name}: …${source.slice(Math.max(0, match.index - 40), match.index + 60).replace(/\n/g, ' ')}…`)
    failed += 1
  }
}

if (!source.includes("className: 'ddj-workbench'")) {
  console.log('MISSING workbench sidebar shell')
  failed += 1
}
if (!source.includes('data-module')) {
  console.log('MISSING sidebar module selector contract')
  failed += 1
}

console.log(`modules: ${files.length}/${expected.length}; failures: ${failed}`)
process.exitCode = failed ? 1 : 0
