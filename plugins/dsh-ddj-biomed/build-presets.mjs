#!/usr/bin/env node
/**
 * 由单一事实源生成 cordis.patch.yml：
 *   src/standard-plugins.yml  DSH standard 预设的 plugins 基线（原样文本，保留 !!js）
 *   src/presets.json          预设元数据 + llm 覆盖 + 技能目录
 *   src/personas/*.md         persona 文本（每个预设一份）
 *   src/mcp-servers.json      MCP 服务器定义（命令/args/env/启用状态，单一事实源）
 *
 * 用法：
 *   node build-presets.mjs          # 生成/覆盖 cordis.patch.yml
 *   node build-presets.mjs --check  # 只检查是否与生成结果一致（CI）
 *
 * 升级 DSH 后：scripts/sync-baseline.mjs 提取新基线 → 本脚本重建 → 重启应用验证。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(fileURLToPath(import.meta.url))
const read = (rel) => readFileSync(path.join(root, rel), 'utf8')
const DDJ_ROOT = (process.env.DDJ_ROOT || path.join(homedir(), 'ddj')).replace(/\/+$/, '')
const OUT = path.join(root, 'cordis.patch.yml')

// 打包/分发模式（2026-11-30）：
//   默认把 ${DDJ_ROOT}/${HOME} 展开成本机绝对路径（可直接运行，但**入包会把用户名带出去**）。
//   --portable 保留占位符（配合 tools/mcp-bridge.mjs 的运行期展开），产物不含个人路径。
//   用法：
//     node build-presets.mjs                      # 本机运行版（默认）
//     node build-presets.mjs --portable --out cordis.patch.portable.yml
//     node build-presets.mjs --resolve            # 安装后把占位符解析成本机路径
const argv = process.argv.slice(2)
const PORTABLE = argv.includes('--portable')
const outIndex = argv.indexOf('--out')
const OUT_PATH = outIndex >= 0 && argv[outIndex + 1] ? argv[outIndex + 1] : OUT

const meta = JSON.parse(read('src/presets.json'))
const mcpIndex = JSON.parse(read('src/mcp-servers.json'))
const baseline = read('src/standard-plugins.yml')


const rows = (text) => {
  const lines = text.split('\n')
  const indexes = []
  lines.forEach((line, index) => {
    if (/^          - id: \S+/.test(line)) indexes.push(index)
  })
  const map = new Map()
  indexes.forEach((start, n) => {
    const end = n + 1 < indexes.length ? indexes[n + 1] : lines.length
    const id = lines[start].match(/^          - id: (\S+)/)[1]
    let block = lines.slice(start, end)
    while (block.length && block[block.length - 1].trim() === '') block.pop()
    map.set(id, block.join('\n'))
  })
  return { map, order: indexes.map((i) => lines[i].match(/^          - id: (\S+)/)[1]) }
}

const base = rows(baseline)
const enabledMcp = mcpIndex.servers.filter((s) => s.enabledInPreset !== false)
const subst = (text) => (PORTABLE ? String(text) : String(text).split('${DDJ_ROOT}').join(DDJ_ROOT).split('${HOME}').join(homedir()))
const yamlString = (text) => "'" + String(text).replace(/'/g, "''") + "'"

const indent = (text, spaces) => text.split('\n').map((l) => (l.trim() ? ' '.repeat(spaces) + l.trimStart() : l)).join('\n')

function personaRow(preset) {
  const persona = read(preset.persona).replace(/\s+$/, '')
  const lines = persona.split('\n').map((l) => (l.trim() ? '                ' + l : ''))
  return ["          - id: persona", "            name: '@deepseek-ai/dsh-persona'", '            config:', '              prefix: |-', ...lines].join('\n')
}

function skillRow() {
  const portableSkillDir = "!!js ((process.env.DDJ_ROOT || ((process.env.USERPROFILE || process.env.HOME || process.cwd()) + '/ddj')).replace(/[\\\\/]+$/, '') + '/skills')"
  return [
    '          - id: skill-filesystem',
    "            name: '@deepseek-ai/dsh-skill-filesystem'",
    '            config:',
    '              customSkillDirs:',
    `                - ${PORTABLE ? portableSkillDir : yamlString(path.join(DDJ_ROOT, 'skills'))}`,
  ].join('\n')
}

function mcpRow(server) {
  const lines = [
    `          - id: mcp-${server.serverName}`,
    "            name: '@deepseek-ai/dsh-mcp-client'",
    '            config:',
    `              serverName: ${server.serverName}`,
  ]
  if (server.transport === 'streamable-http' || server.url) {
    lines.push('              transport: streamable-http')
    lines.push(`              url: ${yamlString(subst(server.url))}`)
    if (server.headers && Object.keys(server.headers).length) {
      lines.push('              headers:')
      for (const [key, value] of Object.entries(server.headers)) lines.push(`                ${key}: ${yamlString(subst(value))}`)
    }
  } else {
    lines.push('              transport: stdio')
    lines.push(`              command: ${subst(server.command)}`)
    lines.push('              args:')
    for (const arg of server.args || []) lines.push(`                - ${yamlString(subst(arg))}`)
    if (server.env && Object.keys(server.env).length) {
      lines.push('              env:')
      for (const [key, value] of Object.entries(server.env)) lines.push(`                ${key}: ${yamlString(subst(value))}`)
    }
  }
  lines.push('              failOnStartupError: false')
  return lines.join('\n')
}

function mcpSelectionFor(preset) {
  if (preset.mcp === 'all' || preset.mcp === undefined) return enabledMcp
  if (preset.mcp === false) return []
  if (Array.isArray(preset.mcp)) return enabledMcp.filter((server) => preset.mcp.includes(server.serverName))
  return enabledMcp
}

function pluginsFor(preset) {
  const selectedMcp = mcpSelectionFor(preset)
  const out = []
  for (const id of base.order) {
    if (id === 'persona') { out.push(personaRow(preset)); continue }
    if (id === 'skill-filesystem') { out.push(skillRow()); continue }
    if (id === 'tool-skill') {
      out.push(base.map.get(id))
      for (const server of selectedMcp) out.push(mcpRow(server))
      continue
    }
    out.push(base.map.get(id))
  }
  return out.join('\n')
}

function presetBlock(preset) {
  return [
    '- insert:',
    `    - id: preset-${preset.id}`,
    "      name: '@deepseek-ai/dsh-agent-preset'",
    '      config:',
    `        id: ${preset.id}`,
    `        name: ${preset.name}`,
    `        description: ${preset.description}`,
    `        order: ${preset.order}`,
    '        plugins:',
    pluginsFor(preset),
  ].join('\n')
}

const llm = meta.llm
const header = [
  '# 由 build-presets.mjs 生成，请勿手改。',
  '# 单一事实源：src/standard-plugins.yml + src/presets.json + src/personas/*.md + src/mcp-plugins.yml + src/mcp-servers.json',
  '# 升级 DSH 后：node scripts/sync-baseline.mjs && node build-presets.mjs',
  '',
].join('\n')
const llmBlock = [
  '# 只调整上下文与空闲超时，不覆盖模型目录，也不替换宿主插件实现。',
  `- id: ${llm.id}`,
  `  name: '${llm.name}'`,
  '  config:',
  ...Object.entries(llm.config).map(([k, v]) => `    ${k}: ${v}`),
].join('\n')
const blocks = meta.presets.map(presetBlock).join('\n\n')
const output = `${header}${llmBlock}\n\n${blocks}\n`

if (process.argv.includes('--check') && !PORTABLE) {
  const current = readFileSync(OUT, 'utf8')
  if (current !== output) {
    console.error('cordis.patch.yml 与生成结果不一致：运行 node build-presets.mjs')
    process.exit(1)
  }
  console.log('cordis.patch.yml 与单一事实源一致')
  process.exit(0)
}
writeFileSync(OUT_PATH, output, 'utf8')
console.log(`已生成 cordis.patch.yml（${meta.presets.length} presets, ${enabledMcp.length} MCP, skillDir=${path.join(DDJ_ROOT, 'skills')}）`)
