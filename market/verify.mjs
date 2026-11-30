#!/usr/bin/env node
/**
 * 打包守卫（task-21）—— 任何一条不过就 exit 1。
 *
 *   node ~/ddj/market/verify.mjs                     # 校验 market/packages/*.tgz + market.json 一致性
 *   node ~/ddj/market/verify.mjs <file.tgz> [...]    # 只校验指定包（负向测试用）
 *   node ~/ddj/market/verify.mjs --market <dir>
 *
 * 三类检查：
 *   1) 归档清单：禁止出现密钥/凭据/虚拟环境/归档/审计/私有数据等路径；
 *   2) 内容扫描：解包后对文本文件扫常见密钥形态（sk-… / JWT / PRIVATE KEY / AIza…），
 *      **只打印命中文件名，绝不打印命中的值**；
 *   3) 基本健康：文件数、字节数、sha256（与 market.json 比对）。
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'

const argv = process.argv.slice(2)
const marketIdx = argv.indexOf('--market')
const MARKET = marketIdx >= 0 && argv[marketIdx + 1] ? path.resolve(argv[marketIdx + 1]) : path.resolve(homedir(), 'ddj', 'market')
const explicit = argv.filter((a, i) => !a.startsWith('--') && !(marketIdx >= 0 && i === marketIdx + 1))

const FORBIDDEN = [
  { label: 'api_keys.json', test: (p) => /(^|\/)api_keys\.json$/.test(p) },
  { label: '.env', test: (p) => /(^|\/)\.env(\.|$)/.test(p) },
  { label: '*.pem', test: (p) => /\.pem$/.test(p) },
  { label: 'id_rsa', test: (p) => /(^|\/)id_rsa/.test(p) },
  { label: 'venvs/', test: (p) => /(^|\/)venvs\//.test(p) },
  { label: 'archive/', test: (p) => /(^|\/)archive\//.test(p) },
  { label: '_audit/', test: (p) => /(^|\/)_audit\//.test(p) },
  { label: 'node_modules/', test: (p) => /(^|\/)node_modules\//.test(p) },
  { label: '.git/', test: (p) => /(^|\/)\.git\//.test(p) || /\.git\//.test(p) },
  { label: '工程文件/', test: (p) => p.includes('工程文件/') },
  { label: '原始数据/', test: (p) => p.includes('原始数据/') },
  { label: '.mcp.json', test: (p) => /(^|\/)\.mcp\.json$/.test(p) },
  { label: 'kb/index.json', test: (p) => /(^|\/)kb\/index\.json$/.test(p) },
]

// 密钥形态（只用于判定，绝不回显匹配文本）
const SECRET_PATTERNS = [
  { label: 'sk-…', re: /sk-[A-Za-z0-9]{20,}/ },
  { label: 'JWT eyJhbGciOi', re: /eyJhbGciOi/ },
  { label: 'PRIVATE KEY', re: /BEGIN [A-Z ]*PRIVATE KEY/ },
  { label: 'AIza…', re: /AIza[0-9A-Za-z_-]{30,}/ },
]

const TEXT_EXT = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.json', '.yml', '.yaml', '.md', '.txt', '.py', '.sh', '.ps1', '.cmd', '.bat',
  '.toml', '.ini', '.cfg', '.conf', '.css', '.html', '.template', '.example', '.tsx', '.jsx',
])
const MAX_SCAN_BYTES = 3 * 1024 * 1024

const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
const sh = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

function listArchive(tgz) {
  return sh('tar', ['-tzf', tgz]).split('\n').filter((l) => l.trim())
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    const st = statSync(full)
    if (st.isDirectory()) walk(full, out)
    else out.push(full)
  }
  return out
}

function verifyOne(tgz, failures) {
  const name = path.basename(tgz)
  console.log(`\n── ${name}  (${statSync(tgz).size} B, sha256 ${sha256(tgz).slice(0, 16)}…)`)

  const entries = listArchive(tgz)
  const files = entries.filter((p) => !p.endsWith('/'))
  console.log(`   文件数 ${files.length}`)

  // 1) 归档清单
  const hits = []
  for (const entry of entries) {
    const rel = entry.replace(/^\.\//, '')
    for (const rule of FORBIDDEN) {
      if (rule.test(rel)) hits.push({ rule: rule.label, path: rel })
    }
  }
  if (hits.length) {
    failures.push(`${name}: 归档内含禁止路径`)
    for (const hit of hits.slice(0, 12)) console.log(`   ❌ 禁止 [${hit.rule}] ${hit.path}`)
  } else {
    console.log('   ✅ 归档清单无禁止路径')
  }

  // 2) 解包扫密钥
  const tmp = mkdtempSync(path.join(tmpdir(), 'ddjverify-'))
  try {
    sh('tar', ['-xzf', tgz, '-C', tmp])
    const all = walk(tmp)
    let scanned = 0
    const secretHits = []
    for (const file of all) {
      const ext = path.extname(file).toLowerCase()
      if (!TEXT_EXT.has(ext) && !/\.(gitignore|npmignore)$/.test(path.basename(file))) continue
      const st = statSync(file)
      if (st.size > MAX_SCAN_BYTES) continue
      const text = readFileSync(file, 'utf8')
      scanned += 1
      for (const rule of SECRET_PATTERNS) {
        if (rule.re.test(text)) secretHits.push({ file: path.relative(tmp, file), rule: rule.label })
      }
    }
    // 可移植性：包内文本不得含当前用户家目录（会把用户名带出去）
    const home = homedir()
    const homeHits = []
    for (const file of all) {
      const ext = path.extname(file).toLowerCase()
      if (!TEXT_EXT.has(ext)) continue
      const st = statSync(file)
      if (st.size > MAX_SCAN_BYTES) continue
      const text = readFileSync(file, 'utf8')
      if (text.includes(home)) homeHits.push(path.relative(tmp, file))
    }
    if (homeHits.length) {
      failures.push(`${name}: ${homeHits.length} 个文本文件含本机家目录路径`)
      for (const f of homeHits.slice(0, 12)) console.log(`   ❌ 含本机路径 → ${f}`)
    } else {
      console.log('   ✅ 无本机家目录路径（可移植）')
    }

    if (secretHits.length) {
      failures.push(`${name}: 文件内容疑似含密钥`)
      for (const hit of secretHits.slice(0, 12)) console.log(`   ❌ 疑似 ${hit.rule} → ${hit.file}（值不打印）`)
    } else {
      console.log(`   ✅ 文本扫描通过（${scanned} 个文本文件，0 命中）`)
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

function main() {
  const failures = []
  let targets = explicit
  if (!targets.length) {
    const manifestPath = path.join(MARKET, 'market.json')
    if (!existsSync(manifestPath)) {
      console.error(`❌ 找不到 ${manifestPath}；先跑 pack.mjs`)
      process.exit(1)
    }
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    targets = manifest.packages.map((p) => path.join(MARKET, 'packages', p.tarball))
    // market.json 一致性
    console.log('== market.json 一致性 ==')
    for (const item of manifest.packages) {
      const file = path.join(MARKET, 'packages', item.tarball)
      if (!existsSync(file)) { failures.push(`manifest 列的 ${item.tarball} 不存在`); console.log(`   ❌ 缺失 ${item.tarball}`); continue }
      const digest = sha256(file)
      const size = statSync(file).size
      const ok = digest === item.sha256 && size === item.bytes
      if (!ok) failures.push(`${item.tarball}: sha256/bytes 与 market.json 不一致`)
      console.log(`   ${ok ? '✅' : '❌'} ${item.tarball} sha256/bytes ${ok ? '一致' : '不一致'}`)
    }
  } else {
    console.log(`== 指定包校验（${targets.length} 个）==`)
  }

  for (const tgz of targets) {
    if (!existsSync(tgz)) { failures.push(`${tgz} 不存在`); console.log(`\n── ${tgz}: ❌ 不存在`); continue }
    verifyOne(tgz, failures)
  }

  console.log('\n== 结论 ==')
  if (failures.length) {
    for (const f of failures) console.log(`   ❌ ${f}`)
    console.log(`\nVERIFY FAILED（${failures.length} 项）`)
    process.exit(1)
  }
  console.log(`   ✅ 全部通过（${targets.length} 个包）`)
  console.log('VERIFY OK')
}

main()
