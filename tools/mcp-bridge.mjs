#!/usr/bin/env node
// mcp-bridge.mjs — 跨平台 MCP 启动器（Windows / macOS / Linux）
//
// 取代 `bash -c 'source load_keys.sh && exec <python> …'` 这种 POSIX-only 写法：
// 不依赖 shell、不依赖 source、不写死 /opt/homebrew，只用 Node 内置模块。
//
// 同时负责**占位符展开**：打包后的配置（cordis.patch.yml）会保留
// `${DDJ_ROOT}` / `${HOME}` 而不是本机绝对路径，bridge 在 spawn 前把它们解析成本机路径。
//
// 用法：
//   node mcp-bridge.mjs --venv <venv名> --module <python模块>      # venv 内解释器跑 -m
//   node mcp-bridge.mjs --venv <venv名> --script <x.py>            # venv 内解释器跑脚本
//   node mcp-bridge.mjs --module <python模块>                      # 默认 python 跑 -m
//   node mcp-bridge.mjs --script <x.py>                            # 默认 python 跑脚本
//   node mcp-bridge.mjs --exec <venv名>:<可执行名>                 # 跑 venv 内可执行文件
//   node mcp-bridge.mjs --exec <可执行名>                          # 走 PATH
//   node mcp-bridge.mjs --exec <绝对路径>                          # 直接跑该文件
//
// 占位符（args / env 值 / 各路径选项里都可以写）：
//   ${DDJ_ROOT}  ${HOME}  ${USERPROFILE}  以及 process.env 中任意存在的变量
//   ~ / ~/… / ~\…  前缀
//   无法解析的 ${NAME} 默认**报错退出**（绝不把未展开的 ${...} 传给子进程）；
//   确实需要传字面量时用 --no-expand。
//
// 选项：
//   --python <path>  显式指定 Python 解释器（最高优先级）
//   --root <dir>     叮咚鸡根目录（默认 $DDJ_ROOT，否则 ~/ddj）
//   --keys <file>    key 库（默认 <root>/api_keys.json）
//   --env K=V        额外注入环境变量（可重复，值支持占位符）
//   --no-expand      关闭占位符展开（原样传递）
//   --verbose        把解析结果与注入的变量**名**打到 stderr
//   --dry-run        只解析并打印，不启动子进程
//   --version / --help
//
// Python 解析优先级：
//   --python  >  --venv 的 venv 解释器  >  $DDJ_PYTHON  >  Windows: py -3 → python
//                                                          POSIX:   python3 → python
//
// 安全：api_keys.json 里的 key 只写入子进程环境，绝不回显、不落日志，也不做占位符展开。
// 退出码：子进程退出码原样透传；解析/启动失败 127；用法错误 2。

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

const VERSION = "1.2.0";
const IS_WIN = process.platform === "win32";

class BridgeError extends Error {}

// ---------------------------------------------------------------------------
// 占位符展开
// ---------------------------------------------------------------------------

const PLACEHOLDER = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

function makeExpander(root, mode = "strict") {
  const strict = mode === "strict";
  const enabled = mode !== "off";
  const home = os.homedir();
  const builtins = {
    DDJ_ROOT: root,
    HOME: home,
    // Windows 上通常没有 HOME，映射到用户目录，让 ${HOME} 在两平台同义
    USERPROFILE: home,
    HOMEDRIVE: IS_WIN ? path.parse(home).root.replace(/[\\/]$/, "") : "",
    HOMEPATH: IS_WIN ? home.slice(path.parse(home).root.length - 1) : "",
  };

  const lookup = (name) => {
    if (Object.prototype.hasOwnProperty.call(builtins, name) && builtins[name]) return builtins[name];
    const v = process.env[name];
    return v === undefined ? undefined : v;
  };

  const expand = (value) => {
    if (!enabled) return value;                 // --no-expand：完全字面量
    if (typeof value !== "string" || value === "") return value;
    let s = value;
    // ~ 前缀（只在开头，且后面是分隔符或结束）
    if (s === "~" || s.startsWith("~/") || s.startsWith("~\\")) {
      s = path.join(home, s.slice(1).replace(/^[\\/]+/, ""));
    }
    const unresolved = new Set();
    s = s.replace(PLACEHOLDER, (whole, name) => {
      const v = lookup(name);
      if (v === undefined) {
        unresolved.add(name);
        return whole;
      }
      return v;
    });
    if (unresolved.size && strict) {
      throw new BridgeError(
        `占位符无法解析：${[...unresolved].map((n) => "${" + n + "}").join(", ")}\n` +
        `  可解析的：\${DDJ_ROOT}=${root}、\${HOME}=${home}，以及 process.env 中已存在的变量\n` +
        `  若确实要传字面量，加 --no-expand`,
      );
    }
    return s;
  };

  return expand;
}

// ---------------------------------------------------------------------------
// 参数
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const opts = { env: [], verbose: false, dryRun: false, noExpand: false };
  const passthrough = [];
  let i = 0;
  while (i < argv.length) {
    const a = argv[i];
    if (a === "--") { passthrough.push(...argv.slice(i + 1)); break; }
    const need = () => {
      const v = argv[i + 1];
      if (v === undefined) throw new BridgeError(`${a} 需要一个值`);
      i += 2;
      return v;
    };
    switch (a) {
      case "--venv": opts.venv = need(); break;
      case "--module": opts.module = need(); break;
      case "--script": opts.script = need(); break;
      case "--exec": opts.exec = need(); break;
      case "--python": opts.python = need(); break;
      case "--root": opts.root = need(); break;
      case "--keys": opts.keys = need(); break;
      case "--env": opts.env.push(need()); break;
      case "--verbose": opts.verbose = true; i += 1; break;
      case "--dry-run": opts.dryRun = true; i += 1; break;
      case "--no-expand": opts.noExpand = true; i += 1; break;
      case "--version": opts.version = true; i += 1; break;
      case "--help": case "-h": opts.help = true; i += 1; break;
      default:
        if (a.startsWith("-")) throw new BridgeError(`未知选项：${a}`);
        passthrough.push(a);
        i += 1;
    }
  }
  opts.passthrough = passthrough;
  return opts;
}

const USAGE = `mcp-bridge.mjs ${VERSION} — 跨平台 MCP 启动器

用法：
  node mcp-bridge.mjs --venv <venv名> --module <python模块>
  node mcp-bridge.mjs --venv <venv名> --script <x.py>
  node mcp-bridge.mjs --module <python模块>
  node mcp-bridge.mjs --script <x.py>
  node mcp-bridge.mjs --exec <venv名>:<可执行名>
  node mcp-bridge.mjs --exec <可执行名|绝对路径>

选项：
  --python <path> 显式解释器（最高优先级）
  --root <dir>    叮咚鸡根目录（默认 $DDJ_ROOT 或 ~/ddj）
  --keys <file>   key 库路径（默认 <root>/api_keys.json）
  --env K=V       额外环境变量（可重复，值支持占位符）
  --no-expand     关闭占位符展开
  --verbose       解析细节打到 stderr（不含 key 值）
  --dry-run       只解析并打印，不启动
  --version / --help

占位符：\${DDJ_ROOT} \${HOME} \${USERPROFILE} 及 process.env 变量；支持 ~ 前缀
Python 优先级：--python > --venv 内解释器 > $DDJ_PYTHON > 平台默认
`;

// ---------------------------------------------------------------------------
// 路径工具
// ---------------------------------------------------------------------------

function findOnPath(names) {
  const exts = IS_WIN ? (process.env.PATHEXT || ".EXE;.CMD;.BAT").split(";").filter(Boolean) : [""];
  const dirs = (process.env.PATH || "").split(IS_WIN ? ";" : ":").filter(Boolean);
  for (const name of names) {
    const hasExt = path.extname(name) !== "";
    for (const dir of dirs) {
      const tries = hasExt ? [name] : IS_WIN ? exts.map((e) => name + e.toLowerCase()).concat([name]) : [name];
      for (const t of tries) {
        const full = path.join(dir, t);
        try {
          if (fs.existsSync(full) && fs.statSync(full).isFile()) return full;
        } catch { /* 跳过不可访问目录 */ }
      }
    }
  }
  return null;
}

function bootstrapRoot(explicitRaw) {
  // 解析 --root 本身时还没确定 DDJ_ROOT，用环境变量/用户目录做引导
  const seed = explicitRaw || process.env.DDJ_ROOT || path.join(os.homedir(), "ddj");
  const pre = makeExpander(
    process.env.DDJ_ROOT ? path.resolve(process.env.DDJ_ROOT) : path.join(os.homedir(), "ddj"),
    "strict",
  );
  return path.resolve(pre(seed));
}

function ddjRoot(explicitRaw) {
  const root = bootstrapRoot(explicitRaw);
  if (!fs.existsSync(root)) {
    throw new BridgeError(`叮咚鸡根目录不存在：${root}（用 --root 或 $DDJ_ROOT 指定）`);
  }
  return root;
}

function venvDir(root, name) {
  const venvs = path.join(root, "venvs");
  // --venv 也可能直接给路径（含占位符展开后的绝对路径）
  const candidates = [name, path.join(venvs, name)].filter(Boolean);
  for (const c of candidates) {
    if (path.isAbsolute(c) && fs.existsSync(c) && fs.statSync(c).isDirectory()) return c;
  }
  const dir = path.join(venvs, name);
  if (!fs.existsSync(dir)) {
    let have = "（无 venvs 目录）";
    if (fs.existsSync(venvs)) {
      have = fs.readdirSync(venvs, { withFileTypes: true })
        .filter((d) => d.isDirectory()).map((d) => d.name).join(", ") || "（空）";
    }
    throw new BridgeError(`找不到 venv：${dir}\n已安装的 venv：${have}`);
  }
  return dir;
}

function venvPython(dir) {
  const cands = [
    // 两套布局都试：Windows 的 Scripts\python.exe 与 POSIX 的 bin/python
    path.join(dir, "Scripts", "python.exe"),
    path.join(dir, "Scripts", "python3.exe"),
    path.join(dir, "bin", "python"),
    path.join(dir, "bin", "python3"),
    path.join(dir, "bin", "python3.12"),
    path.join(dir, "bin", "python3.13"),
    path.join(dir, "python.exe"),
  ];
  for (const c of cands) if (fs.existsSync(c)) return c;
  throw new BridgeError(
    `venv 内找不到 python 解释器：${dir}\n期望 Scripts\\python.exe（Windows）或 bin/python（POSIX）`,
  );
}

function venvExecutable(root, venvName, exeName) {
  const dir = venvName ? venvDir(root, venvName) : null;
  const cands = [];
  if (dir) {
    // 双布局：Windows 的 Scripts/*.exe 与 POSIX 的 bin/*，两边都试，跨平台打包才不会断
    cands.push(
      path.join(dir, "Scripts", `${exeName}.exe`),
      path.join(dir, "Scripts", `${exeName}.cmd`),
      path.join(dir, "Scripts", `${exeName}.bat`),
      path.join(dir, "Scripts", exeName),
      path.join(dir, "bin", `${exeName}.exe`),
      path.join(dir, "bin", exeName),
      path.join(dir, `${exeName}.exe`),
      path.join(dir, exeName),
    );
  }
  for (const c of cands) if (fs.existsSync(c)) return c;
  return null;
}

// ---------------------------------------------------------------------------
// 命令解析
// ---------------------------------------------------------------------------

function resolvePython(opts, root, ex) {
  if (opts.python) {
    const p = path.resolve(ex(opts.python));
    if (!fs.existsSync(p)) throw new BridgeError(`--python 指定的解释器不存在：${p}`);
    return { cmd: p, prefix: [], note: `--python ${p}`, overrodeDdjPython: false };
  }
  if (opts.venv) {
    const overrode = Boolean(process.env.DDJ_PYTHON);
    return {
      cmd: venvPython(venvDir(root, ex(opts.venv))),
      prefix: [],
      note: `venv ${opts.venv} 内解释器`,
      overrodeDdjPython: overrode,
    };
  }
  if (process.env.DDJ_PYTHON) {
    const p = path.resolve(ex(process.env.DDJ_PYTHON));
    if (!fs.existsSync(p)) throw new BridgeError(`$DDJ_PYTHON 指向的解释器不存在：${p}`);
    return { cmd: p, prefix: [], note: `$DDJ_PYTHON → ${p}`, overrodeDdjPython: false };
  }
  if (IS_WIN) {
    const py = findOnPath(["py"]);
    if (py) return { cmd: py, prefix: ["-3"], note: "Windows py -3", overrodeDdjPython: false };
    const python = findOnPath(["python", "python3"]);
    if (python) return { cmd: python, prefix: [], note: "Windows python", overrodeDdjPython: false };
    return { cmd: "py", prefix: ["-3"], note: "Windows py -3（PATH 未检出，运行时解析）", overrodeDdjPython: false };
  }
  const posix = findOnPath(["python3", "python"]);
  if (posix) return { cmd: posix, prefix: [], note: `POSIX ${path.basename(posix)}`, overrodeDdjPython: false };
  return { cmd: "python3", prefix: [], note: "POSIX python3（PATH 未检出，运行时解析）", overrodeDdjPython: false };
}

/** --exec 规格：<venv>:<exe> / PATH 名字 / 绝对路径（含 Windows 盘符） */
function parseExecSpec(raw) {
  const isDrivePath = /^[A-Za-z]:[\\/]/.test(raw);
  const hasSep = raw.includes("/") || raw.includes("\\");
  if (isDrivePath || hasSep) return { path: raw };
  const i = raw.indexOf(":");
  if (i > 0 && i < raw.length - 1) return { venv: raw.slice(0, i), exe: raw.slice(i + 1) };
  return { path: raw };
}

function resolveCommand(opts) {
  const root = ddjRoot(opts.root);
  const ex = makeExpander(root, opts.noExpand ? "off" : "strict");

  const modes = ["module", "script", "exec"].filter((k) => opts[k]);
  if (modes.length === 0) throw new BridgeError("必须指定 --module / --script / --exec 之一（--help 看用法）");
  if (modes.length > 1) throw new BridgeError(`--module / --script / --exec 只能选一个，收到：${modes.join(" + ")}`);

  const pass = opts.passthrough.map(ex);    // 透传参数同样展开占位符

  if (opts.exec) {
    const spec = parseExecSpec(ex(opts.exec));
    if (spec.path) {
      const isName = !path.isAbsolute(spec.path) && !spec.path.includes("/") && !spec.path.includes("\\");
      if (isName) {
        const found = findOnPath([spec.path]);
        return {
          root,
          cmd: found || spec.path,
          args: pass,
          note: found ? `PATH 可执行文件 ${found}` : "PATH 可执行文件（运行时再解析）",
          python: null,
          expander: ex,
        };
      }
      const p = path.resolve(spec.path);
      if (!fs.existsSync(p)) throw new BridgeError(`--exec 指定的文件不存在：${p}`);
      return { root, cmd: p, args: pass, note: `绝对路径可执行文件 ${p}`, python: null, expander: ex };
    }
    const cmd = venvExecutable(root, spec.venv, spec.exe);
    if (!cmd) {
      throw new BridgeError(
        `venv "${spec.venv}" 里找不到可执行文件 "${spec.exe}"\n` +
        `查找位置（双布局）：${path.join(root, "venvs", spec.venv, "Scripts")} 与 ` +
        `${path.join(root, "venvs", spec.venv, "bin")}\n` +
        `提示：Windows 上 pip 生成 ${spec.exe}.exe；POSIX 是 bin/${spec.exe}`,
      );
    }
    return { root, cmd, args: pass, note: `venv 可执行文件 ${spec.venv}:${spec.exe}`, python: null, expander: ex };
  }

  const python = resolvePython(opts, root, ex);

  if (opts.script) {
    const scriptPath = path.resolve(ex(opts.script));
    if (!fs.existsSync(scriptPath)) throw new BridgeError(`脚本不存在：${scriptPath}`);
    return {
      root,
      cmd: python.cmd,
      args: [...python.prefix, scriptPath, ...pass],
      note: `${python.note} + 脚本 ${path.basename(scriptPath)}`,
      python,
      expander: ex,
    };
  }

  const mod = ex(opts.module);
  if (!mod || !/^[A-Za-z_][\w.]*$/.test(mod)) {
    throw new BridgeError(`--module 名称不合法：${JSON.stringify(mod)}（应为点分模块名，如 cnki_mcp）`);
  }
  return {
    root,
    cmd: python.cmd,
    args: [...python.prefix, "-m", mod, ...pass],
    note: `${python.note} + -m ${mod}`,
    python,
    expander: ex,
  };
}

// ---------------------------------------------------------------------------
// api_keys.json → 环境变量（注入而不回显）
// ---------------------------------------------------------------------------

function loadKeyEnv(root, keysPathRaw, ex, verbose) {
  // 打包配置里可能写 ${DDJ_ROOT}/api_keys.json
  const file = keysPathRaw ? path.resolve(ex(keysPathRaw)) : path.join(root, "api_keys.json");
  const out = {};
  const names = [];
  if (!fs.existsSync(file)) {
    process.stderr.write(`[mcp-bridge] 警告：key 库不存在，跳过注入：${file}\n`);
    return { env: out, names, file, problem: "missing" };
  }
  let store;
  try {
    store = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    process.stderr.write(`[mcp-bridge] 警告：key 库不是合法 JSON，跳过注入：${file}（${e.message}）\n`);
    return { env: out, names, file, problem: "invalid-json" };
  }
  if (!store || typeof store !== "object" || Array.isArray(store)) {
    process.stderr.write(`[mcp-bridge] 警告：key 库结构不是对象，跳过注入：${file}\n`);
    return { env: out, names, file, problem: "bad-shape" };
  }
  for (const [entryName, entry] of Object.entries(store)) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    if (typeof entry.env_var !== "string" || !entry.env_var) continue;
    if (typeof entry.key !== "string" || !entry.key) continue;
    out[entry.env_var] = entry.key;    // key 值不做占位符展开，避免意外改写密钥
    names.push(`${entry.env_var}(${entryName})`);
  }
  if (verbose) {
    process.stderr.write(`[mcp-bridge] 已注入 ${names.length} 个环境变量（只列名）：${names.join(", ") || "无"}\n`);
  }
  return { env: out, names, file, problem: null };
}

function parseEnvFlags(pairs, ex) {
  const out = {};
  for (const p of pairs) {
    const i = p.indexOf("=");
    if (i <= 0) throw new BridgeError(`--env 需要 K=V 形式，收到：${p}`);
    out[p.slice(0, i)] = ex(p.slice(i + 1));   // 值支持 ${DDJ_ROOT} 等占位符
  }
  return out;
}

// ---------------------------------------------------------------------------
// 启动
// ---------------------------------------------------------------------------

function quoteCmdArg(value) {
  const text = String(value);
  if (text === "") return '""';
  return `"${text.replace(/(["^&|<>()%!])/g, "^$1")}"`;
}

function wrapForShell(cmd, args) {
  const lower = cmd.toLowerCase();
  if (lower.endsWith(".ps1")) {
    const powershell = findOnPath(["pwsh", "powershell"]) || "powershell.exe";
    return { cmd: powershell, args: ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", cmd, ...args] };
  }
  if (lower.endsWith(".cmd") || lower.endsWith(".bat")) {
    const commandLine = [cmd, ...args].map(quoteCmdArg).join(" ");
    return { cmd: process.env.ComSpec || "cmd.exe", args: ["/d", "/s", "/c", commandLine] };
  }
  return { cmd, args };
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`[mcp-bridge] ${e.message}\n`);
    return 2;
  }
  if (opts.help) { process.stdout.write(USAGE); return 0; }
  if (opts.version) { process.stdout.write(`mcp-bridge ${VERSION}\n`); return 0; }

  let resolved;
  let keyEnv;
  let extraEnv;
  try {
    resolved = resolveCommand(opts);
    keyEnv = loadKeyEnv(resolved.root, opts.keys, resolved.expander, opts.verbose);
    extraEnv = parseEnvFlags(opts.env, resolved.expander);
  } catch (e) {
    process.stderr.write(`[mcp-bridge] ${e.message}\n`);
    return 127;
  }

  if (resolved.python?.overrodeDdjPython) {
    process.stderr.write(
      "[mcp-bridge] 注意：已按 --venv 使用 venv 内解释器，忽略 $DDJ_PYTHON（要强制指定请用 --python）\n",
    );
  }

  const childEnv = { ...process.env, ...keyEnv.env, ...extraEnv };
  const { cmd, args } = wrapForShell(resolved.cmd, resolved.args);

  // 最后一道保险：绝不让未展开的 ${...} 进入子进程
  if (!opts.noExpand) {
    const suspicious = [cmd, ...args].filter((a) => typeof a === "string" && /\$\{[A-Za-z_]/.test(a));
    if (suspicious.length) {
      process.stderr.write(
        `[mcp-bridge] 内部错误：仍有未展开占位符，已中止：${suspicious.join(" | ")}\n`,
      );
      return 127;
    }
  }

  if (opts.verbose || opts.dryRun) {
    process.stderr.write(`[mcp-bridge] 模式：${resolved.note}\n`);
    process.stderr.write(`[mcp-bridge] 根目录：${resolved.root}\n`);
    process.stderr.write(`[mcp-bridge] 命令：${cmd} ${args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(" ")}\n`);
    process.stderr.write(`[mcp-bridge] 注入变量名：${keyEnv.names.join(", ") || "无"}\n`);
    const extra = Object.keys(extraEnv);
    if (extra.length) process.stderr.write(`[mcp-bridge] --env 追加：${extra.join(", ")}\n`);
    process.stderr.write(`[mcp-bridge] key 库：${keyEnv.file}${keyEnv.problem ? `（问题：${keyEnv.problem}）` : ""}\n`);
  }
  if (opts.dryRun) return 0;

  let child;
  try {
    child = spawn(cmd, args, { stdio: "inherit", env: childEnv, windowsHide: true });
  } catch (e) {
    process.stderr.write(`[mcp-bridge] 启动失败：${cmd}：${e.message}\n`);
    return 127;
  }

  child.on("error", (err) => {
    process.stderr.write(
      `[mcp-bridge] 无法启动子进程（${cmd}）：${err.code || err.message}\n` +
      "  排查：1) 命令是否在 PATH；2) venv 是否建好；3) 用 --dry-run 看解析结果；" +
      "4) Windows 上若无 py 启动器可设 $env:DDJ_PYTHON\n",
    );
    process.exitCode = 127;
  });

  for (const sig of IS_WIN ? ["SIGINT", "SIGBREAK"] : ["SIGINT", "SIGTERM", "SIGHUP"]) {
    try {
      process.on(sig, () => {
        try { if (!child.killed) child.kill(sig); } catch { /* 已退出 */ }
      });
    } catch { /* 平台不支持 */ }
  }
  process.on("exit", () => {
    try { if (!child.killed) child.kill(); } catch { /* ignore */ }
  });

  child.on("exit", (code, signal) => {
    if (code !== null && code !== undefined) {
      process.exitCode = code;
    } else if (signal) {
      const num = os.constants.signals[signal];
      process.exitCode = num ? 128 + num : 1;
    } else {
      process.exitCode = 1;
    }
  });

  return null;
}

const rc = main();
if (rc !== null && rc !== undefined) process.exitCode = rc;
