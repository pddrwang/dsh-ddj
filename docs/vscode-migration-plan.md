# 🧬 叮咚鸡-DSH 改进方案：VSCode 扩展移植指南

> 生成：2026-08-16 ｜ 来源：dsh 深度定制中已验证的全部改进（功能/安全/审计）
> 目标：将已验证的改进按"机制映射"移植到 VSCode 扩展端（extension.ts / webview / pipeline.ts / knowledgeBase.ts / hooks）

---

## 〇、移植总原则

1. **机制映射而非代码搬运**：dsh 的插件机制（systemPrompt/tools.guard/approval/事件）在 VSCode 端对应 hook/工具拦截/webview 消息——下表给出映射。
2. **可移植性分级**：
   - ✅ **直接移植**（纯逻辑/后端）：审计链、约束、知识库、检索、多模态、安全
   - 🔶 **等价移植**（UI/机制换皮）：面板、进度条、命令、通知、溯源
   - ⛔ **dsh 专属**（无需移植）：Cordis 插件、上下文注入器（VSCode 用 prompt_inject.sh 替代）、会话检索（VSCode 无 sessionQuery）
3. **验证闭环**：每项移植后跑扩展自检（dashboard 体检）+ 真实场景回归。

---

## 一、管线约束强制化（最高优先级，dsh 已实测）

### 1.1 硬约束 gate 阻断（✅ 后端直接移植）
| dsh 实现 | VSCode 移植点 |
|---|---|
| `pipeline_advance`：hard 模式 + gate.missing → 返回 `gate_blocked` 不推进 | `dashboard_server.py` 的 pipeline_advance 逻辑整段复用（扩展与 dsh 共享此后端？**是**——后端 19999 由扩展与 dsh 共用，此修复已全局生效，扩展侧无需再改） |

> ⚠️ 重要：扩展与 dsh **共享 dashboard_server.py**——dsh 侧已修复的 gate_blocked / hard_locked / backup / 图片审计 / 检索同义词 / RIS 双键去重 **已对扩展生效**。本节以下仅列"扩展侧独有需要补"的。

### 1.2 步骤在线修改锁定（✅ 后端已全局生效）
`update-step / remove-step / move-step` 在 hard 模式返回 hard_locked——后端共享，已生效。

### 1.3 工具层强制拦截（🔶 扩展侧需要补）
dsh 用 `tools.guard`（工具调用前黑名单拦截 blocked_paths）。VSCode 侧等价物：
- 扩展的 **hook/preToolUse 或 enforcement.ts**（扩展已有 enforcement 模块——检查其是否已拦 blocked_paths）
- 若未拦：在 enforcement 中按当前步骤 blocked_paths 前缀匹配，命中 → 拒绝工具调用并返回 ⛔ 提示
- **校准要求**：软/硬约束都拦（blocked_paths 语义是"禁碰"）；解析不出路径的保守放行，防误拦

---

## 二、上下文注入增强（扩展侧 prompt_inject.sh / systemPrompt 对应）

| 改进 | dsh 实现 | VSCode 移植 |
|---|---|---|
| **增量注入三态**（首轮全量→变化轮增量块→稳定轮单行锚点） | signature 指纹（project/scenario/mode/step/allowed/blocked/next/req/miss/handoff/chain） | prompt_inject.sh 维护指纹缓存：仅步骤/项目/审计/交接变化时注入 delta；稳定轮注入单行锚点（省 token） |
| **项目名进签名**（跨项目上下文漂移防护） | signature 含 projectName + 增量块「📁 项目切换」 | 扩展 hook 注入时先比对 workspace 变化 |
| **步骤感知知识库检索**（当前步骤 label → top-5 相关条目） | 注入器调 /api/kb/search | prompt_inject.sh 调 /api/kb/search?q=<当前步骤label>，注入 title+tags（不注入正文） |
| **产物缺口注入**（glob 检查 required_artifacts → "⚠️ 本步产物缺口"） | 后端 current_missing + 注入器渲染 | 扩展调用同一后端字段（已全局生效），hook 里格式化 |
| **MCP 工具清单注入** | 每 60s 采集 mcp__ 工具名 | prompt_inject.sh 可调 /api/apis 或本地维护清单 |
| **溯源强制句**（[未核实] 标注） | persona | prompt_inject.sh 追加同一句 |
| **workflow 并行编排建议**（重步骤扇出） | WORKFLOW_HINTS 映射 | hook 按步骤 id 注入建议文案（8 个重步骤同表） |

---

## 三、审计链加固（✅ 后端已全局生效 + 🔶 扩展侧补展示）

### 3.1 已全局生效（扩展自动受益）
- 产物指纹 sha256 + chain_hash（每次推进）——原有
- **图自身 img_sha256**：出图清单记录图 hash，图被替换 → img_mismatch 告警
- **AI 审计纳入 advance 门槛**：bad 过滤含 AI 结果（fail-open 修正）
- **verify 返回 chainHash**（供外部锚点比对）

### 3.2 扩展侧需补（对应 dsh 锚点机制）
dsh：注入器每 5s 比对"锚点文件 chainHash vs 当前 chainHash" → 断裂注入告警。
VSCode：扩展 **onDidChangeTextDocument / 推进后** 校验 `/api/state` 的 chain 与本地锚点文件（如 `.ddj_audit_anchor.json`）——不一致 → webview 状态栏红点 + 状态提示"审计锚点断裂"。
实现建议：复用 dsh 的锚点文件路径（同一文件，双端共享锚点状态）——推进时扩展写锚点，dsh 注入器也读同一文件（双端一致）。

### 3.3 模型调用审计（可选增强）
dsh 计划用 llm waterfall 记录每次调用；VSCode 侧可在 hook 层记录（prompt 指纹 + 输出摘要 → 会话 trace 文件）——幻觉回溯用。

---

## 四、知识库两级制与检索（✅ 后端共享，扩展 webview 需对齐）

### 4.1 后端已生效（扩展共享）
- **两级库语义**：全局仅 lesson/工具注册（kb_is_global_writable）；项目库隔离
- **RIS 全项目扫描**（_find_ris_files：结果文件+工程文件递归）
- **RIS 双键去重**（标题 + DOI）
- **检索同义词扩展**（meta/荟萃/偏倚/生存/单细胞 中英映射）
- **digest 定时重建**（每 6h + 备份循环）

### 4.2 扩展 webview 需对齐（对照 dsh 面板修复）
1. 知识库页**按 scope 过滤**：全局视图只看 global 条目（dsh 曾犯"混排"错误——扩展若同样混排需修）
2. 新增 **lesson 类型入口**（全局教训，唯一合法写全局的类型）
3. 文献库**逐条查看窗口**：调 /api/literature/list（全项目 RIS + 知识库 paper 合并，结构化：标题/作者/年份/期刊/DOI/摘要），搜索 + 展开详情
4. 保存去向明示：普通笔记 → 项目库（写后按返回 scope 提示实际位置）

---

## 五、多模态图片审计（✅ 后端已全局生效——扩展可直接调用）

- **三级降级**：PIL（快）→ 智谱 GLM 云端（免费 flash，语义级）→ ollama（本地兜底）
- **费用护栏**：同图缓存 + 单次上限 30 张；advance 门槛含 AI 结果
- **隐私**：首次上传需用户确认（dsh 计划；扩展侧应在 webview 弹窗确认后调用）
- 扩展侧接入：webview 图片审计面板调 `/api/audit/figures?ai=1` 渲染 ai 字段（issues/summary）即可复用全部能力

---

## 六、UI 与体验（🔶 等价移植到 webview）

| dsh 功能 | webview 等价实现 |
|---|---|
| 六页签 + 工作区绑定（recentWorkspaceId→set-context） | webview 顶部/设置选择 workspace → 调 /api/set-context |
| 左 30% 常驻面板 + 拖动比例 | webview 布局持久化（localStorage 存 ratio）——webview 无常驻分屏，建议"管线视图钉住" |
| 管线进度条 + 会话头 ◀▶ | webview 概览页顶部进度条（数据已全在后端 /api/state） |
| 刷新按钮 + 更新时间戳 | webview 数据加载后显示"更新于 HH:MM:SS" |
| 桌面通知 | 扩展 `window.showInformationMessage` 步骤切换通知（VSCode 原生） |
| 系统健康卡 + API 清单（脱敏） | webview 设置页调 /api/apis |
| 统计报告按钮 | 调 /api/stats/report（后端共享） |
| 品牌命名 🧬 DeepSeek Harness ✕ 叮咚鸡 | webview 标题/图标 |

---

## 七、安全修复清单（✅ 后端共享，扩展侧补 hook/配置）

| 修复 | 状态 |
|---|---|
| /api/status 剥离 deepseek_key | ✅ 后端已修（共享生效） |
| CORS 仅本机面板源 + preflight | ✅ 后端已修——⚠️ **扩展 webview 若跨源调用需加 vscode-webview:// 源到白名单**（核对扩展 Origin） |
| 密钥 600 权限 / 不落日志 | ✅ api_keys.json 已 600；扩展 load_keys.sh 改 0700 |
| 数据双备份 + 6h 自动 | ✅ 后端定时线程（共享）——扩展侧提示"最后一次备份时间" |
| 溯源强制 + safari 白名单 | ✅ safari server.py 已加学术域名白名单（共享） |
| /tmp 清理 + 日志缓冲 | ✅ 后端 plist 已改 |

---

## 八、移植路线图

| 阶段 | 内容 | 工作量 |
|---|---|---|
| P0（立即） | 核对扩展 Origin 进 CORS 白名单；webview 知识库按 scope 过滤 + lesson 入口 | 0.5 天 |
| P1 | 扩展侧 enforcement 补 blocked_paths 工具拦截（对齐 dsh guard） | 1 天 |
| P2 | prompt_inject.sh 增量注入三态 + 步骤检索 + 产物缺口 + 溯源句 | 1 天 |
| P3 | 文献逐条查看窗口 + 统计报告按钮（调共享后端） | 1 天 |
| P4 | 锚点文件双端共享 + 扩展侧断裂告警 | 0.5 天 |
| P5 | 云端图片审计接入 + 首次上传确认弹窗 | 1 天 |
| P6 | webview 视觉统一（青绿生物医学主题） + 命名 | 0.5 天 |

---

## 九、关键文件对照

| dsh 端 | VSCode 端对应 |
|---|---|
| packages/client/ddj-dashboard/src/index.ts（注入器） | src/hooks/prompt_inject.sh |
| dashboard_server.py（后端，共享） | 直接共享，无需移植 |
| ddj.tsx 六页面板 | src/webview/main.js |
| SidebarRoot 六按钮 | src/dashboard.ts 面板入口 |
| enforcement（dsh 无，guard 替代） | src/enforcement.ts |

**结论**：约 80% 改进已在共享后端全局生效（扩展自动受益）；剩余 20% 为扩展侧 UI/机制对齐（P0-P6，约 5.5 天工作量）。
