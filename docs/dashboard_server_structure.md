# 叮咚鸡后端 `dashboard_server.py` 结构解析与改进潜力

> 生成：2026-10-16 ｜ 依据：对 `~/ddj/biomed_bus/dashboard_server.py`（5711 行）的静态通读 + 本会话实测。
> 行号区间以本次审阅时的文件为准，随版本漂移属正常。

## 0. 总体概览

- 单文件 Python 控制面（本地 HTTP 服务，默认 `127.0.0.1:19999`），承载叮咚鸡的：管线状态机、知识库（两级）、审计链、交接班、科研对象（想法/结论/计划/日程）、文献/RIS、绘图体检、多模态图片审计、运行任务与自检。
- 通过 `importlib` 动态装载同目录三个模块：`security_policy.py`（脱敏/来源校验/密钥读取）、`agent_execution.py`（agent 运行适配）、`citation_verification.py`（引用跨库核验）。
- 入口 `main()`（5621）：校验会话令牌 → 恢复中断任务 → `ThreadingHTTPServer` 先绑端口、自检/余额/监视器后台化（冷启动秒级可用）→ 6 小时维护循环只刷新派生摘要。
- 多窗口工作区解析：请求 Cookie `ddj_context` → 模块级 `_CONTEXT_PATH`（`/api/set-context` 设置）→ `/tmp/ddj_session.json`（`validate_session`，4 小时窗口 + 30s 监视线程）。

## 1. 结构总览（按职责分区）

| 区间（约） | 模块 | 作用 |
|---|---|---|
| 45–73 | Config / 全局状态 | 端口、密钥库路径、`STATE`、活动日志、持久化锁、请求上下文、线程池 |
| 74–164 | 原子写 + 事件溯源 | `_atomic_write_json/text`；`append_project_event` 逐行哈希链事件 |
| 165–347 | 运行任务（runs） | 提交/列表/取消/重试/恢复中断，`_run_executor` 并发 2 |
| 348–487 | 会话与文件头 | `validate_session`、`public_state_snapshot`、`_read_file_head`/`_extract_key_info` |
| 488–560 | 自检引擎·命令/密钥 | `run_cmd`、`check_system`、`check_keys` |
| 561–658 | 余额/会话监视器 + 活动日志 | `fetch_deepseek_balance`、`start_balance_monitor`、`start_session_monitor`、`record_activity` |
| 659–818 | 扩展工具注册 | `ext_tools_*`、`_kb_record_tool`、`capability_snapshot`、`evaluation_suite` |
| 818–1086 | 科研对象（R1 SQLite） | 对象/关系版本化存储、outbox 幂等、问题簇/研究计划 |
| 1087–1259 | 计划日程（scheduler） | `schedule_*`：预览/启动/tick/取消 |
| 1260–1334 | 想法（ideas） | 想法树、分支、选择 |
| 1335–1609 | 结论库 | `conclusions_*`：审计/归档快照/对账/溯源/upsert |
| 1610–1798 | 环境体检 | `check_mcp_server`、R 包/NHANES/IPUMS/Python 统计/绘图栈 |
| 1799–2253 | 项目扫描 | `_deep_scan_project`、`check_project_progress`、`item_row`、`pct_class` |
| 2256–2520 | 自检编排 + HTML | `run_self_check`、`_health_warnings`、`_activity_log_rows`、`render_html` |
| 2594–2610 | API 辅助 | `api_status`、`api_modules` |
| 2610–3545 | 管线控制面 | `_pipeline_workspace`、`pipeline_load/save`、场景模板/匹配、`_pipeline_advance_locked`（验收门）、reopen/rollback/reset/clear、step 增删改排、`pipeline_set_scenario` |
| 3546–3605 | 知识库常量与指纹 | KB 路径、`_file_hash`、`read_artifact_manifest`、`_manifest_chain_hash` |
| 3606–3853 | 图片审计·基础 | `_img_sha256`/`_csv_shape`/`_audit_visual`、`stats_report`、引用状态、RIS、`literature_list`、`api_inventory` |
| 3855–4107 | 多模态视觉审计 | 本地 Ollama qwen2.5-vl + 线上 zhipu GLM + 智能体能力判定，`audit_figures` |
| 4108–4258 | 审计链·可复现 | `verify_manifest_chain`、`fingerprint_artifact`、`generate_prisma_data`、`validate_reproducibility` |
| 4259–4557 | 知识库写入 | `kb_*`：两级分界、索引、摘要、RIS 摄取、项目资料库 |
| 4570–4776 | 交接班 + 偏好 | `handoff_*`、`prefs_*` |
| 4795–5620 | HTTP 处理器 | `BusHandler`：来源校验、脱敏、Cookie 上下文、GET/POST 路由 |
| 5621–5711 | 入口 | `main()` |

## 2. HTTP API 端点清单（分组）

- 健康/状态：`/api/status` `/api/modules` `/api/module/<id>` `/api/state` `/api/capabilities` `/api/keys` `/api/activity-log` `/api/session-check` `/api/rerun-check` `/api/evaluations/suite` `/api/mcp/check` `/api/plot/check`
- 管线：`/api/pipeline/status|create|advance|rollback|reopen|reset|clear|set-mode|set-scenario|scenarios|template|completion|add-step|remove-step|move-step|update-step`
- 审计：`/api/audit/figures|citations|conclusions`、`/api/stats/report`
- 结论：`/api/conclusions|upsert|reconcile|trace`
- 想法/计划/日程：`/api/ideas|create|select`、`/api/v1/research/question-clusters|plans|objects|schedule`（含 create/upsert）
- 知识库：`/api/kb|search|add|project|regenerate|backup`
- 交接班：`/api/handoff|write|clear`
- 运行任务：`/api/runs|submit|cancel|retry|events`
- 文献/绘图/文件：`/api/literature/list` `/api/scan` `/api/export/ris` `/api/plot/*` `/api/file/read` `/api/open-finder`
- 扩展工具/设置/备份/工作区：`/api/ext-tools|register|remove` `/api/preferences` `/api/backup/all` `/api/set-context` `/api/scan-workspace` `/api/deepseek/balance` `/api/search` `/dashboard`

## 3. 关键数据文件（读写面）

- 项目内：`工程文件/00_pipeline_state.json`（含 `state_version` + `.ddj_backups/pipeline_state_v*.json` 回滚点）、`工程文件/00_bus_manifest.json`、`工程文件/artifact_manifest.json`（指纹链）、`工程文件/.ddj_events.jsonl`（事件溯源）、`工程文件/.ddj_runs.json`、`工程文件/.ddj/sessions/`（会话，由扩展写）、`工程文件/kb/**`、`工程文件/交接班.md`、`结果文件/figures/audit_manifest.json`、`结果文件/literature/prisma_flow_data.csv`、`工程文件/.ddj_schedule.json`、`工程文件/.ddj/research.sqlite`（科研对象）。
- 全局：`~/ddj/kb/`（index.json + _digest.md + 子目录）、`~/ddj/api_keys.json`（密钥）、`~/ddj/preferences.json`、`~/ddj/ext_tools.json`、`/tmp/ddj_session.json`（会话令牌）。
- 只读/外呼：`~/.codex/config.toml`（主模型提供方）、Ollama `127.0.0.1:11434`、zhipu `open.bigmodel.cn`、DeepSeek 余额 API。

## 4. 改进潜力（静态审阅发现，均为 candidate，未擅自重构）

1. **单文件 5711 行**：管线、知识库、视觉、科研对象、自检、HTTP 路由耦合在一个文件，跨模块改动易踩踏、行号频繁漂移。建议按 §1 分区拆成 `pipeline.py / knowledge_base.py / vision.py / research_objects.py / selfcheck.py / http_router.py`，`dashboard_server.py` 只保留入口与路由装配。
2. **全局摘要被任意工作区覆盖**：`kb_regenerate_digest(ws)` 始终写 `~/ddj/kb/_digest.md`，且「项目」计数按传入 ws 计算；多项目并存时摘要会随最近一次触发互相覆盖（本会话已两次踩到项目计数被刷 0/临时目录）。建议：全局摘要聚合所有项目，或按工作区生成独立摘要文件。
3. **工作区解析链可指向失效目录**：`validate_session` 只在令牌工作区 `isdir` 时才更新 `_CONTEXT_PATH`，令牌 4 小时过期/被覆盖后会长期解析到旧目录（本会话测试曾把令牌写成临时目录导致后端 workspace 漂移）。建议：解析到不存在目录时自动清空 `_CONTEXT_PATH` 并回退，日志告警。
4. **图片审计默认云端**：`GET /api/audit/figures` 默认 `ai=1`，会触发 zhipu 云端调用（有费用）；而 run 任务路径已要求 `cloud_authorized` 显式授权。建议默认 `ai=0`，显式 `ai=1` 才调用云端，并把「智能体自行审查」也接到该开关。
5. **视觉代码重复**：`_vision_zhipu` 与 `_vision_audit` 各自实现一遍图片缩放/base64/prompt，且 `_parse_vision_text` 与 `_vision_audit` 的 JSON 解析逻辑重复。建议抽 `_encode_figure(fp)` 与统一的 `_parse_vision_text`。
6. **`audit_figures` 的 ai 层未持久化结果**：AI 语义结论只回内存（`_ai_cache` 单次请求内复用），不写 `audit_manifest.json`；同一张图跨次审计会重复付费。建议把 ai 摘要与时间戳写入 manifest 做缓存。
7. **自检/余额/扫描的 `urlopen` 均为同步阻塞**：虽有 `ThreadingHTTPServer` 兜底，但单个慢请求会长期占用线程（`_vision_zhipu` 60s、`_vision_audit` 240s、余额、`_deep_scan_project`）。建议统一超时/重试/退避与并发上限。
8. **`pipeline_save` 的回滚点按版本号去重**：`if not os.path.exists(backup_path)` 意味着同一 `state_version` 被覆盖后不再新增回滚点，快照粒度有限。建议按时间戳保留最近 N 次。
9. **密钥清单过滤硬编码**：`api_keys` 接口用 `("deepseek","openai","gpt","glm","zhipu","vision")` 判定「模型 API 不在本地管理范围」，新增提供方时要改代码。建议改为按 `env_var`/元数据标记，而非名称子串。
10. **`SECURITY.redact` 依赖同目录 `security_policy.py`**：动态 importlib 装载，文件缺失时模块级直接抛错（后端起不来）。建议对三个动态装载模块做显式加载失败兜底与自检提示。
11. **测试隔离仍脆弱**：单元测试直接 import 本模块并调用会写全局状态（`kb_regenerate_digest`、`/tmp/ddj_session.json`、`~/ddj/kb`）的函数；`test_reliability.py` 已局部 patch，但新测试若忘记 patch 会再次污染真实状态。建议提供 `BUS_DIR/KEY_STORE/KB_ROOT/SESSION_TOKEN` 的环境变量可注入点，测试用临时目录重定向。
12. **HTTP 路由为巨型 if/elif 链**：`do_GET`/`do_POST` 各数百行，新增端点易遗漏请求体校验/工作区解析。建议改为「路径→handler」表 + 统一 `data` 解析与鉴权装饰器。

## 5. 结论

后端职责清晰、防御性较好（原子写、事件溯源、指纹链、脱敏、origin 校验、验收先于状态变更、幂等/版本并发控制均已在）。主要风险集中在**单文件规模 + 全局摘要/工作区解析的跨项目耦合 + 云端审计的默认开关与重复付费**三处；拆分模块与「路径表化路由」是性价比最高的两项重构。

## 6. 模块化进展（2026-10-16 更新）

已落地（截至 2026-10-16 第四轮，全部完成）：

**最终结构：主文件 400 行 + 19 个域模块（原 5711 行单文件）**

| 模块 | 行数 | 职责 |
|---|---|---|
| `dashboard_server.py` | 400 | 入口：配置装配、后台守护线程（余额/会话重验）、`main()` |
| `ddj_http.py` | 977 | HTTP 处理器：按域子处理器 + 派发循环（GET 45 / POST 41 分支） |
| `ddj_selfcheck.py` | 1243 | 自检引擎、环境体检（MCP/R/Python/绘图栈）、项目深扫与进度、item 渲染、HTML/API 视图、余额读取 |
| `ddj_pipeline.py` | 856 | 管线控制面：场景模板/匹配、创建/推进（验收门）/回退/重开/重置/清除、步骤增删改排、计划修正 |
| `ddj_kb.py` | 362 | 两级知识库：条目/索引/摘要、项目资料库、RIS 查找/解析/摄取 |
| `ddj_vision.py` | 319 | 图片与多模态审计（PIL 启发式 + 本地 Ollama + 线上 zhipu + 智能体能力路由） |
| `ddj_conclusions.py` | 292 | 结论库：证据解析/时效、归档快照、对账、溯源审计 |
| `ddj_research.py` | 284 | 科研对象（SQLite + outbox 幂等）、问题簇、研究计划 |
| `ddj_handoff.py` | 239 | 交接班（读/写/刷新/标记已处理）+ 偏好设置 |
| `ddj_schedule.py` | 206 | 计划日程：预览/启动/tick/取消 |
| `ddj_audit.py` | 200 | 审计链：指纹/哈希链校验、产物门槛、PRISMA、可复现性 |
| `ddj_store.py` | 195 | 项目持久化：事件哈希链、runs、项目 JSON、管线状态存取 |
| `ddj_runs.py` | 159 | 运行任务：提交/列表/取消/重试 + 后台执行 |
| `ddj_exttools.py` | 155 | 扩展工具注册、能力快照、评测套件 |
| `ddj_state.py` | 123 | 运行时状态中心 + 请求上下文 + `validate_session`/`_pipeline_workspace` |
| `ddj_ideas.py` | 87 | 想法（Idea）树/分支、创建与选择 |
| `ddj_stats.py` | 83 | 统计报告（CSV → ds-stats venv） |
| `ddj_content.py` | 75 | 文献列表聚合、API 清单 |
| `ddj_common.py` | 69 | 可注入路径、持久化锁、原子写 |
| `ddj_citations.py` | 39 | 引用跨库核验视图 |
| `ddj_agent.py` | 14 | agent_execution 适配器加载 |
| `ddj_security.py` | 13 | security_policy 加载 |

依赖方向（无环，自底向上）：`ddj_common` → `ddj_security`/`ddj_agent` → `ddj_state` → `ddj_store` → `ddj_audit` → {`ddj_vision`,`ddj_kb`,`ddj_stats`,`ddj_content`} → `ddj_research` → {`ddj_conclusions`,`ddj_ideas`,`ddj_runs`,`ddj_citations`,`ddj_schedule`} → `ddj_handoff` → `ddj_pipeline` → `ddj_exttools`/`ddj_selfcheck` → `ddj_http` → `dashboard_server`。

- `ddj_common.py`（新增）：可注入路径（`DDJ_BUS_DIR` / `DDJ_KEY_STORE` / `DDJ_SESSION_TOKEN` / `DDJ_KB_ROOT`）、`_PERSISTENCE_LOCK`、`atomic_write_json/text`。被主文件与各域模块复用，**供单元测试用环境变量重定向到临时目录**。
- `ddj_vision.py`（新增）：图片哈希/形状、PIL 启发式视觉审计、本地 Ollama 与线上 zhipu 视觉、智能体多模态能力判定与 `audit_figures` 路由。
- `dashboard_server.py`：由 5711 行降至 ~5377 行，视觉域整段移出，改为从 `ddj_common`/`ddj_vision` 导入；入口处 `sys.path` 兜底，保证脚本 / `-m` / importlib 三种加载方式均可导入同目录 `ddj_*` 模块。
- 验证：`python3 -m unittest discover -s tests`（73 项）与 `python3 tests/test_reliability.py`（直接运行，30 项）双通道通过；后端重启后 `/api/status`、`/api/audit/figures` 正常。

已完成的改进项：

| 编号 | 改进 | 状态 |
|---|---|---|
| 2 | 全局摘要防覆盖：`/api/kb/regenerate` 无工作区时拒绝重写（返回 `no_workspace`） | ✅ |
| 4 | `/api/audit/figures` 默认 `ai=0`（云端有费用/延迟，显式 `ai=1` 才开启） | ✅ |
| 5 | 视觉代码去重：抽 `_encode_figure()`；`_vision_audit` 复用 `_parse_vision_text` | ✅ |
| 6 | AI 审计结果写入 `audit_manifest.json`（`ai`/`ai_key`/`ai_at`），跨请求复用、避免重复付费 | ✅ |
| 11 | 路径可注入（`DDJ_*` 环境变量），测试可完全隔离真实状态 | ✅ |
| 3 | 工作区解析：`_pipeline_workspace()` 已用 `os.path.isdir` 兜底（失效目录自动回退） | ✅ 已有 |
| 12 | HTTP 路由表化：已完成（按域子处理器 + 派发循环，见 §8） | ✅ |
| 1 | 单文件拆分：已完成 common + vision + kb + HTTP 路由域；pipeline/research/selfcheck 待续（需先抽共享状态） | ⏳ 进行中 |
| 7 / 8 / 9 / 10 | 同步 urlopen / 快照去重 / 密钥名硬编码 / 动态 import 兜底：评估为低价值或非缺陷，暂不改 | ➖ 已评估 |

## 7. 前端「内置模式」审计结论（2026-10-16）

范围：`src/webview/fusion.js`（内置融合工作台前端）、`src/extension.ts` 的内置会话与交互卡片路径、`src/agentSession.ts`。

- **模型输出渲染安全**：`renderMessage` 一律用 `textContent` 建 DOM，模型文本与 docx 预览都走白名单清洗，无 `innerHTML` 注入路径（`innerHTML` 仅用于静态模板）。
- **交互卡片状态机完整**：`requestInChatInteraction` 有 10 分钟超时、ack 确认、`cardRendered` 2.5s 竞速回退原生弹窗；`settleInteraction` 统一清理定时器与 pending；面板关闭/停止时 `cancelPendingInteractions` 兜底，不会把智能体挂住。
- **会话/草稿/忙闲状态**：切换会话、草稿按 `ws:sessionId` 隔离、`controls()` 统一禁用矩阵、失败轮次「重新填入指令」等均已实现且有组件回归覆盖（8 项 Chromium 测试全过）。
- **本轮加固**：① `fusionAttach` 的 `fs.statSync` 改为逐个文件 try/catch（文件被移动/删除时只跳过，不中断）；② `onDidReceiveMessage` 增加统一 `catch`（内置面板与侧栏），异常浮到通知区，不再产生静默的未处理拒绝。
- **待观察（未改）**：草稿逐键落盘未做防抖（本地优先存储下每键一次原子写，量小但可优化）；`event.origin`/source 未校验（VS Code webview 仅宿主可发，风险低）。

## 8. HTTP 路由表化（2026-10-16 完成）

`do_GET` / `do_POST` 曾是各约 300/440 行的巨型 `if/elif path == ...` 链。现改为按域拆分的子处理器 + 派发循环：

```python
def do_GET(self):
    ...
    for handler in (self._get_core, self._get_pipeline, self._get_runs, self._get_status,
                    self._get_admin, self._get_research, self._get_content, self._get_kb,
                    self._get_handoff, self._get_audit, self._get_notfound):
        if handler(path, params):
            return
```

- GET 域：`core / pipeline / runs / status / admin / research / content / kb / handoff / audit / notfound`（45 条分支）。
- POST 域：`runs / admin / audit / status / research / content / pipeline / kb / handoff / notfound`（41 条分支）。
- 每个子处理器签名 `(self, path, params[, data])`，返回 `True`=已处理、`False`=未匹配；分支体原样搬移，**裸 `return` 统一改写为 `return True`**（否则子处理器返回 `None` 会被派发循环当作“未处理”继续后送，实测会漏出 404）。
- 意义：新增端点 = 新增一个域分支或一个子处理器，不再改一整个巨型方法；`available_endpoints` 的 404 兜底仍保留。

本轮由该改造暴露并修复的真实缺陷：`kb_list_project_library` 依赖的 `_find_ris_files` 在拆 kb 域时漏迁，导致 `/api/state` 抛 `NameError`（73 项单测未覆盖该路径，靠上线端点冒烟发现）——已把 `_find_ris_files` 一并移入 `ddj_kb.py` 并回导主文件。
