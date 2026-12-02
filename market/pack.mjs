#!/usr/bin/env node
/**
 * 叮咚鸡市场打包器（task-21）
 *
 *   node ~/ddj/market/pack.mjs            # 打包全部 + 生成 market.json + 跑 verify.mjs
 *   node ~/ddj/market/pack.mjs --skip-verify
 *
 * 产出：
 *   market/packages/dsh-ddj-workbench-<v>.tgz      npm pack（直接打插件目录）
 *   market/packages/dsh-ddj-biomed-<v>.tgz         npm pack（**staging**：先把 cordis.patch.yml 换成 portable 版）
 *   market/packages/ddj-skills-<v>.tgz             tar -C ~/ddj skills
 *   market/packages/ddj-tools-<v>.tgz              tools/ biomed_bus/ load_keys.* windows/ ext_tools.template.json
 *   market/packages/ddj-mcp-<v>.tgz                mcp-servers/ + portable MCP catalog + mcp-bridge
 *   market/market.json                             清单（sha256/bytes/install 提示）
 *
 * 关键约束（别改）：
 *   - biomed 必须走 staging 再 pack：源目录里的 cordis.patch.yml 是本机绝对路径版，直接 pack 会把用户名带出去。
 *   - ext_tools.template.json 是把 ext_tools.json 里的 /Users/<user> 换成本机 home 后的 `~/...`（不带用户名）。
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

const DDJ = path.resolve(homedir(), 'ddj')
const MARKET = path.join(DDJ, 'market')
const PKG_DIR = path.join(MARKET, 'packages')
const BUILD = path.join(MARKET, 'build')
const PLUGINS = path.join(DDJ, 'plugins')

const argv = process.argv.slice(2)
const SKIP_VERIFY = argv.includes('--skip-verify')

const log = (...a) => console.log(...a)
const sh = (cmd, args, opts = {}) =>
  execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts })
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
const bytes = (file) => statSync(file).size
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))

function countFilesInTgz(tgz) {
  const out = sh('tar', ['-tzf', tgz])
  return out.split('\n').filter((line) => line.trim() && !line.endsWith('/')).length
}

/** npm pack 到 packages/ 并改成期望的文件名 */
function npmPack(cwd, outName) {
  mkdirSync(PKG_DIR, { recursive: true })
  const raw = sh('npm', ['pack', '--pack-destination', PKG_DIR, '--silent'], { cwd }).trim().split('\n').pop()
  const produced = path.join(PKG_DIR, raw)
  const target = path.join(PKG_DIR, outName)
  if (produced !== target) {
    if (existsSync(target)) rmSync(target)
    renameSync(produced, target)
  }
  return target
}

/** biomedical preset 的 staging 目录（排除 node_modules/.git/备份） */
function stageBiomed(version) {
  const stageRoot = path.join(BUILD, `biomed-${version}`)
  rmSync(stageRoot, { recursive: true, force: true })
  mkdirSync(stageRoot, { recursive: true })
  const src = path.join(PLUGINS, 'dsh-ddj-biomed')
  for (const name of readdirSync(src)) {
    if (name === 'node_modules' || name === '.git') continue
    if (/\.bak(-|$)/.test(name)) continue
    cpSync(path.join(src, name), path.join(stageRoot, name), { recursive: true })
  }
  // 递归剔除备份文件（src/*.bak-* 这类不该进包）
  const prune = (dir) => {
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, name.name)
      if (name.isDirectory()) prune(full)
      else if (/\.bak(-|$)/.test(name.name)) rmSync(full)
    }
  }
  prune(stageRoot)
  // ★ 覆盖成 portable 版：保留 ${DDJ_ROOT}/${HOME} 占位符，运行期由 tools/mcp-bridge.mjs 展开
  sh(process.execPath, ['build-presets.mjs', '--portable', '--out', 'cordis.patch.yml'], { cwd: stageRoot })
  const patch = path.join(stageRoot, 'cordis.patch.yml')
  const text = readFileSync(patch, 'utf8')
  const leaked = (text.match(new RegExp(homedir(), 'g')) || []).length
  if (leaked > 0) throw new Error(`staging 的 cordis.patch.yml 仍含 ${leaked} 处本机家目录路径`)
  log(`  staging cordis.patch.yml → portable（0 处本机路径，${(text.match(/\$\{DDJ_ROOT\}/g) || []).length} 处 \${DDJ_ROOT}）`)
  return stageRoot
}

/** ext_tools.json → ext_tools.template.json（去掉本机用户名） */
function writeExtToolsTemplate() {
  const srcPath = path.join(DDJ, 'ext_tools.json')
  const outPath = path.join(BUILD, 'ext_tools.template.json')
  const home = homedir()
  const raw = readFileSync(srcPath, 'utf8')
  const templated = raw
    .split(home).join('~') // /Users/<user> → ~
    .replace(/\/Users\/[A-Za-z0-9._-]+/g, '~') // 兜底：其它用户名
  writeFileSync(outPath, templated)
  const leakedUser = path.basename(home)
  const leaked = (templated.match(new RegExp(leakedUser, 'g')) || []).length
  log(`  ext_tools.template.json：${bytes(outPath)} B，含用户名 ${leaked} 处（应为 0）`)
  return outPath
}

/** skills / tools 两个 tar 包 */
function tarBundle(name, entries, { cwd = DDJ, excludes = [] } = {}) {
  const target = path.join(PKG_DIR, name)
  const args = ['-czf', target, '-C', cwd]
  for (const pattern of excludes) args.push(`--exclude=${pattern}`)
  args.push(...entries)
  sh('tar', args)
  return target
}

function main() {
  mkdirSync(PKG_DIR, { recursive: true })
  mkdirSync(BUILD, { recursive: true })

  const workbenchDir = path.join(PLUGINS, 'dsh-ddj-workbench')
  const biomedDir = path.join(PLUGINS, 'dsh-ddj-biomed')
  const wbPkg = readJson(path.join(workbenchDir, 'package.json'))
  const bmPkg = readJson(path.join(biomedDir, 'package.json'))
  const skillsPkg = readJson(path.join(MARKET, 'publish', 'skills', 'package.json'))
  const toolsPkg = readJson(path.join(MARKET, 'publish', 'tools', 'package.json'))
  const mcpPkg = readJson(path.join(MARKET, 'publish', 'mcp', 'package.json'))

  log('== 1/6 workbench（npm pack 源目录）')
  const wbTgz = npmPack(workbenchDir, `dsh-ddj-workbench-${wbPkg.version}.tgz`)
  log(`  → ${path.basename(wbTgz)} ${bytes(wbTgz)} B`)

  log('== 2/6 biomed（staging + portable preset + npm pack）')
  const stage = stageBiomed(bmPkg.version)
  const bmTgz = npmPack(stage, `dsh-ddj-biomed-${bmPkg.version}.tgz`)
  log(`  → ${path.basename(bmTgz)} ${bytes(bmTgz)} B`)

  log('== 3/6 skills')
  const skillsTgz = tarBundle(`ddj-skills-${skillsPkg.version}.tgz`, ['skills'], {
    excludes: ['__pycache__', '*.pyc', '.venv', 'node_modules', '.git', '*.bak', '*.bak-*', '.DS_Store'],
  })
  log(`  → ${path.basename(skillsTgz)} ${bytes(skillsTgz)} B`)

  log('== 4/6 tools（含 windows 包装与 ext_tools.template.json）')
  const templatePath = writeExtToolsTemplate()
  const toolsTgz = path.join(PKG_DIR, `ddj-tools-${toolsPkg.version}.tgz`)
  sh('tar', [
    '-czf', toolsTgz,
    '--exclude=__pycache__', '--exclude=*.pyc', '--exclude=node_modules',
    '--exclude=.git', '--exclude=*.git', '--exclude=*.bak', '--exclude=*.bak-*',
    '--exclude=.DS_Store', '--exclude=*.venv',
    // rewrite_paths.sh 的用法示例里写着本机家目录（/Users/<当前用户>），
    // 打包守卫按「包内不得含本机路径」拦下；它是迁移旧装用的维护脚本，不进包。

    '--exclude=tools/rewrite_paths.sh',
    '-C', DDJ, 'tools', 'biomed_bus', 'load_keys.py', 'load_keys.sh', 'windows',
    '-C', BUILD, 'ext_tools.template.json',
  ])
  log(`  → ${path.basename(toolsTgz)} ${bytes(toolsTgz)} B`)

  log('== 5/6 MCP 库（服务器源码 + portable 定义 + bridge）')
  const mcpStage = path.join(BUILD, `mcp-${mcpPkg.version}`)
  rmSync(mcpStage, { recursive: true, force: true })
  mkdirSync(path.join(mcpStage, 'tools'), { recursive: true })
  cpSync(path.join(DDJ, 'mcp-servers'), path.join(mcpStage, 'mcp-servers'), { recursive: true })
  cpSync(path.join(DDJ, 'tools', 'mcp-bridge.mjs'), path.join(mcpStage, 'tools', 'mcp-bridge.mjs'))
  cpSync(path.join(biomedDir, 'src', 'mcp-servers.json'), path.join(mcpStage, 'mcp-servers.json'))
  cpSync(path.join(MARKET, 'publish', 'mcp', 'README.md'), path.join(mcpStage, 'README.md'))
  cpSync(path.join(MARKET, 'publish', 'mcp', 'package.json'), path.join(mcpStage, 'package.json'))
  const mcpTgz = npmPack(mcpStage, `ddj-mcp-${mcpPkg.version}.tgz`)
  log(`  → ${path.basename(mcpTgz)} ${bytes(mcpTgz)} B`)

  log('== 6/6 market.json')
  const packages = [
    {
      id: 'dsh-ddj-workbench',
      name: wbPkg.name,
      version: wbPkg.version,
      kind: 'dsh-plugin',
      description: '叮咚鸡研究工作台（DSH 主面板：仪表盘、结论/文献/图表/手稿库、知识与运行环境）',
      tarball: path.basename(wbTgz),
      fileCount: countFilesInTgz(wbTgz),
      sha256: sha256(wbTgz),
      bytes: bytes(wbTgz),
    },
    {
      id: 'dsh-ddj-biomed',
      name: bmPkg.name,
      version: bmPkg.version,
      kind: 'dsh-plugin',
      description: '叮咚鸡生物医学研究 preset（persona + 技能目录 + MCP 服务器定义；portable preset 运行期展开 ${DDJ_ROOT}）',
      tarball: path.basename(bmTgz),
      fileCount: countFilesInTgz(bmTgz),
      sha256: sha256(bmTgz),
      bytes: bytes(bmTgz),
    },
    {
      id: 'ddj-skills',
      name: skillsPkg.name,
      version: skillsPkg.version,
      kind: 'skill-bundle',
      description: '叮咚鸡技能库（~/ddj/skills，DSH preset skillDir 一层扫描）',
      tarball: path.basename(skillsTgz),
      fileCount: countFilesInTgz(skillsTgz),
      sha256: sha256(skillsTgz),
      bytes: bytes(skillsTgz),
    },
    {
      id: 'ddj-tools',
      name: toolsPkg.name,
      version: toolsPkg.version,
      kind: 'tool-bundle',
      description: '叮咚鸡工具链（tools/ + 控制面 biomed_bus/ + load_keys + windows/ 包装 + ext_tools.template.json）',
      tarball: path.basename(toolsTgz),
      fileCount: countFilesInTgz(toolsTgz),
      sha256: sha256(toolsTgz),
      bytes: bytes(toolsTgz),
    },
    {
      id: 'ddj-mcp',
      name: mcpPkg.name,
      version: mcpPkg.version,
      kind: 'mcp-bundle',
      description: '叮咚鸡 MCP 库（8 台服务器定义、服务源码和无需 bash/source 的启动桥）',
      tarball: path.basename(mcpTgz),
      fileCount: countFilesInTgz(mcpTgz),
      sha256: sha256(mcpTgz),
      bytes: bytes(mcpTgz),
    },
  ].map((item) => ({
    ...item,
    install: {
      // 本地安装用绝对路径；分享 market.json 时用 portable 字段（<DDJ_ROOT> 占位）
      pluginManager: `file:${path.join(PKG_DIR, item.tarball)}`,
      pluginManagerPortable: `file:<DDJ_ROOT>/market/packages/${item.tarball}`,
      npm: `${item.name}@${item.version}`,
    },
  }))

  const manifest = {
    schema: 1,
    generatedAt: new Date().toISOString(),
    packages,
  }
  const manifestPath = path.join(MARKET, 'market.json')
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
  for (const item of packages) {
    log(`  ${item.kind.padEnd(12)} ${item.tarball.padEnd(38)} ${String(item.bytes).padStart(9)} B  files=${item.fileCount}  sha256=${item.sha256.slice(0, 16)}…`)
  }
  log(`  → ${manifestPath}`)

  if (SKIP_VERIFY) {
    log('\n(--skip-verify) 跳过守卫校验')
    return
  }
  log('\n== 校验（verify.mjs）')
  execFileSync(process.execPath, [path.join(MARKET, 'verify.mjs'), '--market', MARKET], { stdio: 'inherit' })
}

main()
