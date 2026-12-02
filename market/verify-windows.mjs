#!/usr/bin/env node
/**
 * Static/runtime guard for Windows compatibility.
 *
 * It does not claim native Windows execution. It verifies the portable config,
 * Windows venv layout resolution, batch-entry wrapping, and removal of known
 * macOS-only runtime assumptions before a package can ship.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(fileURLToPath(new URL('.', import.meta.url)))
const failures = []
const tmp = mkdtempSync(path.join(tmpdir(), 'ddj-win-audit-'))

const run = (cmd, args, opts = {}) =>
  execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts })

try {
  const portable = path.join(tmp, 'portable.yml')
  run(process.execPath, [
    path.join(root, 'plugins/dsh-ddj-biomed/build-presets.mjs'),
    '--portable',
    '--out',
    portable,
  ], { cwd: path.join(root, 'plugins/dsh-ddj-biomed'), env: { ...process.env, DDJ_ROOT: 'C:/ddj' } })
  const yml = readFileSync(portable, 'utf8')
  if (!yml.includes('!!js') || yml.includes("'${DDJ_ROOT}/skills'")) {
    failures.push('portable skill directory is not runtime-resolved')
  }
  if (/command:\s*bash\b|source\s+.*load_keys\.sh|bash\s+-c/.test(yml)) {
    failures.push('portable preset still contains a bash/source launch path')
  }
  if (/EGO_BROWSER_BIN:.*\/Users\/|EGO_BROWSER_BIN:.*\/\.local\/bin/.test(yml)) {
    failures.push('portable preset still pins ego-browser to a POSIX path')
  }

  const fakeRoot = path.join(tmp, 'ddj')
  const fakePython = path.join(fakeRoot, 'venvs', 'winlayout', 'Scripts', 'python.exe')
  mkdirSync(path.dirname(fakePython), { recursive: true })
  writeFileSync(fakePython, '')
  const dry = spawnSync(process.execPath, [
    path.join(root, 'tools/mcp-bridge.mjs'),
    '--root', fakeRoot,
    '--venv', 'winlayout',
    '--module', 'example_server',
    '--dry-run',
  ], { encoding: 'utf8' })
  const dryText = `${dry.stdout || ''}\n${dry.stderr || ''}`
  if (dry.status !== 0 || !dryText.includes('python.exe')) {
    failures.push(`mcp bridge did not resolve Windows Scripts/python.exe: ${dryText.trim()}`)
  }

  const bridge = readFileSync(path.join(root, 'tools/mcp-bridge.mjs'), 'utf8')
  for (const fragment of ['findOnPath([spec.path])', 'quoteCmdArg', 'process.env.ComSpec']) {
    if (!bridge.includes(fragment)) failures.push(`mcp bridge missing Windows fragment: ${fragment}`)
  }

  const checks = [
    ['tools/ddj.py', ['/opt/homebrew/bin/python3.12', 'source ~/ddj/load_keys.sh']],
    ['biomed_bus/ddj_common.py', ['"/tmp/ddj_session.json"']],
    ['biomed_bus/ddj_http.py', ['subprocess.run(["open"', 'venvs", "ds-stats", "bin", "python"']],
    ['biomed_bus/ddj_selfcheck.py', ['os.uname()', '~/ddj/venvs/ds-stats/bin/python']],
    ['tools/ddj_plot_check.py', ['"/tmp/ddj_plot_samples"']],
  ]
  for (const [relative, forbidden] of checks) {
    const text = readFileSync(path.join(root, relative), 'utf8')
    for (const needle of forbidden) {
      if (text.includes(needle)) failures.push(`${relative} still contains ${needle}`)
    }
  }

  for (const script of [
    'plugins/dsh-ddj-biomed/build-presets.mjs',
    'plugins/dsh-ddj-biomed/scripts/sync-mcp.mjs',
    'plugins/dsh-ddj-workbench/check.mjs',
    'plugins/dsh-ddj-workbench/index.js',
    'skills/ego-browser/scripts/ego-mcp-server.mjs',
    'tools/mcp-bridge.mjs',
  ]) {
    run(process.execPath, ['--check', path.join(root, script)])
  }
} catch (error) {
  failures.push(String(error.stderr || error.message || error).trim())
} finally {
  rmSync(tmp, { recursive: true, force: true })
}

if (failures.length) {
  console.error('WINDOWS VERIFY FAILED')
  for (const failure of failures) console.error(` - ${failure}`)
  process.exit(1)
}
console.log('WINDOWS VERIFY OK（静态契约；原生 Windows 执行仍需在 Windows 复核）')
