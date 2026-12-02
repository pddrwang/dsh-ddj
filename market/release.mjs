#!/usr/bin/env node
// release.mjs — 叮咚鸡一键发布：构建 → 打包 → 校验 → 同步 GitHub Pages → (可选) npm 发布 → (可选) git 推送
//
// 用法：
//   node market/release.mjs                    # 只构建+打包+校验+同步 docs/（不发布、不推送）
//   node market/release.mjs --publish          # 额外发布到 npm（需要 NPM_TOKEN 环境变量）
//   node market/release.mjs --push             # 额外 git add/commit/push（保持 GitHub 与 Pages 同步）
//   node market/release.mjs --publish --push "chore: release 0.7.2/1.2.2"
//
// 说明：
// - 版本号在 plugins/*/package.json 里改；本脚本不擅自 bump。
// - npm 发布用临时 .npmrc（0600，用完删除），token 只进环境变量，不落盘、不打印。
// - docs/ 是 GitHub Pages 源（main /docs）；每次都把 market/index.json 与 icons/ 同步过去。
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const MARKET = path.join(ROOT, 'market')
const DOCS = path.join(ROOT, 'docs')
const argv = process.argv.slice(2)
const PUBLISH = argv.includes('--publish')
const PUSH = argv.includes('--push')
const messageArg = argv.find((a, i) => argv[i - 1] === '--push' && !a.startsWith('--'))

const run = (cmd, args, opts = {}) => {
  process.stdout.write(`▶ ${cmd} ${args.join(' ')}\n`)
  return execFileSync(cmd, args, { cwd: opts.cwd || ROOT, stdio: 'inherit', env: { ...process.env, ...(opts.env || {}) } })
}
const readJSON = (p) => JSON.parse(readFileSync(p, 'utf8'))
const writeJSON = (p, v) => writeFileSync(p, JSON.stringify(v, null, 2) + '\n')

// 1) 构建
run('node', [path.join(MARKET, 'verify-windows.mjs')])
run('node', ['build.mjs'], { cwd: path.join(ROOT, 'plugins/dsh-ddj-workbench') })
run('node', ['build-presets.mjs'], { cwd: path.join(ROOT, 'plugins/dsh-ddj-biomed') })

// 2) 打包 + 守卫校验
run('node', [path.join(MARKET, 'pack.mjs')])

// 3) 同步 docs/（GitHub Pages）
mkdirSync(path.join(DOCS, 'icons'), { recursive: true })
cpSync(path.join(MARKET, 'index.json'), path.join(DOCS, 'index.json'))
for (const f of ['dsh-ddj-workbench.svg', 'dsh-ddj-biomed.svg']) {
  if (existsSync(path.join(MARKET, 'icons', f))) cpSync(path.join(MARKET, 'icons', f), path.join(DOCS, 'icons', f))
}
writeFileSync(path.join(DOCS, '.nojekyll'), '')
console.log('▶ docs/ 已同步（GitHub Pages 源）')

// 4) published.json：记录本地包 + Pages 索引
const catalog = readJSON(path.join(MARKET, 'market.json'))
const publishedPath = path.join(MARKET, 'published.json')
const published = existsSync(publishedPath) ? readJSON(publishedPath) : { registry: 'https://registry.npmjs.org', publisher: 'drwdz', packages: [] }
published.generatedAt = new Date().toISOString()
published.index = {
  local: 'http://127.0.0.1:19998/index.json',
  pages: 'https://pddrwang.github.io/dsh-ddj/index.json',
  serve: 'node market/serve.mjs 19998',
  note: 'DSH：插件 → 实验性插件 → 自定义插件索引（开启）→ 发现 → 添加索引源 → 粘贴上面的 Pages URL',
}
published.packages = catalog.packages.map((p) => ({
  name: p.name.startsWith('@local/') ? `@drwdz/${p.id}` : p.name,
  version: p.version,
  kind: p.kind,
  tarball: p.tarball,
  sha256: p.sha256,
  bytes: p.bytes,
}))
writeJSON(publishedPath, published)
console.log('▶ market/published.json 已更新')

// 5) npm 发布（可选）
if (PUBLISH) {
  const token = process.env.NPM_TOKEN
  if (!token) {
    console.error('✗ --publish 需要 NPM_TOKEN 环境变量（npm granular token，勿写入仓库）')
    process.exit(1)
  }
  const npmrc = path.join(mkdtempSync(path.join(tmpdir(), 'ddj-npmrc-')), '.npmrc')
  writeFileSync(npmrc, `//registry.npmjs.org/:_authToken=${token}\nregistry=https://registry.npmjs.org/\n`, { mode: 0o600 })
  try {
    for (const p of catalog.packages.filter((x) => x.kind === 'dsh-plugin')) {
      const stage = mkdtempSync(path.join(tmpdir(), 'ddj-pub-'))
      run('tar', ['-xzf', path.join(MARKET, 'packages', p.tarball), '-C', stage, '--strip-components=1'])
      const pkgPath = path.join(stage, 'package.json')
      const pkg = readJSON(pkgPath)
      pkg.name = `@drwdz/${p.id}`
      pkg.version = p.version
      pkg.publishConfig = { access: 'public', registry: 'https://registry.npmjs.org/' }
      delete pkg.private
      pkg.license = pkg.license || 'UNLICENSED'
      writeJSON(pkgPath, pkg)
      run('npm', ['publish', '--registry', 'https://registry.npmjs.org', '--access', 'public'], {
        cwd: stage, env: { NPM_CONFIG_USERCONFIG: npmrc },
      })
      rmSync(stage, { recursive: true, force: true })
    }
  } finally {
    rmSync(path.dirname(npmrc), { recursive: true, force: true })
  }
  console.log('▶ npm 发布完成（新版本约 1–2 分钟后在 registry 生效）')
}

// 6) git 推送（可选）
if (PUSH) {
  run('git', ['add', '-A'])
  try {
    run('git', ['diff', '--cached', '--quiet'])
    console.log('▶ 没有需要提交的改动')
  } catch {
    run('git', ['commit', '-m', messageArg || 'chore: release'])
  }
  run('git', ['push', 'origin', 'main'])
  console.log('▶ 已推送到 GitHub（Pages 会自动重新构建，约 1 分钟）')
}

console.log('\n✅ 完成。DSH 市场索引：')
console.log('   本地：http://127.0.0.1:19998/index.json （node market/serve.mjs 19998）')
console.log('   公网：https://pddrwang.github.io/dsh-ddj/index.json')
