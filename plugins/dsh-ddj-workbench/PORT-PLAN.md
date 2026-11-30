# 叮咚鸡工作台 → DSH 全量移植计划

目标：把 `~/ddj/dingdongji-vscode/src/webview` 的整套研究工作台（HTML/CSS/JS，约 4.2k 行）移植为
DSH Desktop 的原生 React 面板，功能不减；聊天/审批/会话沿用 DSH 自身能力。

## 架构（已落地并验证）

```
DSH Desktop
├── Host 插件  ~/ddj/plugins/dsh-ddj-workbench/index.js
│   └── /ddj-api/* 同源代理 → http://127.0.0.1:19999（绕开 Origin 校验，维护 ddj_context cookie）
└── Client 插件（bundle 的 client.js）
    ├── sidebar.panellist: id=dingdongji（侧栏图标）
    ├── main: key=dingdongji（整页工作台）
    └── MODULES 注册表：每个模块一个研究工作区
```

源码结构（`client.js` 是构建产物，禁止手改）：

```
dsh-ddj-workbench/
├── src/shared.js          # ddjApi / useApi / useAction / Card / Btn / Chip / Field / Input / Textarea / Select
│                          # Note / Empty / Spinner / ErrorBox / Table / KV / Status / fmtTime / short / theStyles
├── src/modules/*.js       # 模块，按文件名排序拼接；每个文件末尾 MODULES.push({ id, label, order, View })
├── src/shell.js           # 分区侧边栏、项目状态栏、侧栏图标与槽位注册
├── build.mjs              # node build.mjs → 生成 client.js
└── index.js               # Host 代理
```

规则：

- **禁止 iframe**；页面必须是 React 组件 + DSH 主题 token（`--dsw-alias-*`），不写死颜色（图标除外）。
- 不引入新依赖；只用 `React`（factory 里的 `require('react')`）与本文档列出的原生 API。
- 所有后端请求走 `ddjApi('/api/...')`，不要直接 fetch 19999。
- 中文 UI；保留扩展里的审计/边界提示语（“运行成功 ≠ 科学验收”等），不要弱化。
- 只改自己任务范围内的 `src/modules/*.js`；`src/shared.js`、`src/shell.js`、`build.mjs` 由 Lead 维护。

## Host 本地能力（扩展宿主职责的替代）

工作区根由后端 `/api/pipeline/status.workspace` 决定；所有路径限制在项目根内（拒绝 `..` 与符号链接越界），只读。

```text
GET  /ddj-host/health                      → {ok, workspace, features:[...]}
GET  /ddj-host/fs/list?path=<相对路径>      → {ok, workspace, path, entries:[{name,path,dir,size,mtime}], truncated}
GET  /ddj-host/fs/read?path=<相对路径>      → {ok, path, text, truncated, size}   # 上限 2MB，超出只回前 200KB
GET  /ddj-host/docx?path=<相对路径.docx>    → {ok, html}                          # 本机 textutil；不可用 501
GET  /ddj-host/authors                     → {ok, authors:[...]}                  # ~/ddj/submissions/工程文件/authors.json
POST /ddj-host/authors {authors:[...]}      → {ok}
```

## 聊天与会话的融合决策

扩展的 fusion 会话（Codex/DSH 双执行器、会话索引、审批卡片、公文模式）**不复制**为工作台页面：

- 对话与审批由 DSH 原生 Chat 承担（已有 ddj-biomed 预设：人格、`~/ddj/skills`、7 个检索 MCP）。
- 扩展的四类研究角色（通用/审稿人/学术编辑/方法学审阅）后续以 DSH agent preset 形式补齐，属独立任务。
- Codex 执行器不移植：DSH 自身就是执行器；如需 Codex，作为外部工具另接。
- 这样工作台专注“研究状态与产物”，聊天专注“对话与执行”，避免两套会话系统并存导致事实源冲突。


## 模块矩阵

| 标签 | 源文件模块 | 主要后端接口 |
|---|---|---|
| 概览 | `src/modules/00-overview.js`（已交付） | `/api/pipeline/status`、`/api/questions`、`/api/conclusions`、`/api/runs`、`/api/kb`、`/api/handoff` |
| 立项 | `10-questions.js` | `/api/questions`、`/api/questions/gate`、`POST diverge/upsert/discuss/resolve/reopen` |
| 计划 | `20-plans.js` | `/api/v1/research/plans`、`/plans/create`、`/objects`、`/objects/upsert`、`/schedule`、`/schedule/preview`、`/schedule/start`、`/schedule/cancel` |
| 管线 | `30-pipeline.js` | `/api/pipeline/status|scenarios|template|completion`、`POST create/advance/rollback/reset/clear/reopen/set-mode/set-scenario/add-step/remove-step/move-step/update-step` |
| 结果 | `40-results.js` | `/api/conclusions*`、`/api/audit/conclusions`、`/api/runs*`、`/api/audit/citations`、`/api/audit/figures`、`/api/stats/report` |
| 文献 | `50-literature.js` | `/api/literature/list`、`/api/export/ris`、`/api/search`、`/api/audit/citations` |
| 知识库 | `60-kb.js` | `/api/kb*`、`/api/kb/search`、`/api/kb/add|backup|regenerate`、`/api/handoff*` |
| 绘图 | `70-plots.js` | `/api/plot/check|generate|list|figures|img`、`/api/stats/report` |
| 影像组学 | `80-radiomics.js` | `/api/radiomics/status|mode|scan|extract` |
| 后续 | `95-continuation.js` | `POST /api/v1/research/objects/upsert`（type=research_cycle/manuscript，payload.workflow_kind=continuation） |
| 手稿 | `90-manuscript.js` | Host：`/ddj-host/fs/list`、`/ddj-host/fs/read`、`/ddj-host/authors`（GET/POST）；文本预览 |
| 移动端 | `100-mobile.js` | `/api/mobile/status|config|pair|decision|desktop-send|chat/record|ingest|outbox` |
| 设置 | `110-settings.js` | `/api/preferences`、`/api/apis`、`/api/keys`、`/api/ext-tools`、`/api/backup/all`、`/api/session-check` |
| 工具 | `120-tools.js` | `/api/modules`、`/api/module/{A-E}`、`/api/ext-tools`、`/api/mcp/check`、`/api/scan-workspace` |
| 项目 | `130-project.js` | `/api/state`、`/api/activity-log`、`/api/file/read`、`/api/literature/list`、`/api/modules` |

## 与 VS Code 前端的映射原则

1. **视觉**：沿用扩展的信息架构（标签/阶段/卡片/表单/表格），换成 DSH token 与 `ddj-` 前缀样式。
2. **交互**：按钮 → `ddjApi` 调用 → 成功后 `reload()`；错误用 `ErrorBox`/`Note` 明确展示，不吞错。
3. **数据契约**：字段名以后端返回为准；扩展 `main.js` 只作为“该显示什么、哪些状态算通过”的依据。
4. **聊天**：扩展的 fusion 会话/Codex 窗口不再移植；由 DSH 会话承担（ddj-biomed 预设已含人格与技能）。
   会话角色（审稿人/编辑/方法学）后续以 DSH preset 形式补，不放进工作台页面。
5. **本地能力**：docx 预览、作者库、打开文件等 VS Code 专属能力，用 Host 新增 `/ddj-host/*` 路由实现，
   页面只消费 JSON。

## 验收清单（逐项打勾）

- [x] 侧栏入口 + 主面板 + `/ddj-api` 数据通道
- [x] 概览（项目/管线/门槛/结论计数）
- [x] 立项：列表、发散、讨论、定稿、重开、证据校验状态
- [x] 计划：创建、依赖预览、绑定管线、调度启动/取消
- [x] 管线：步骤、推进/回退/重置/清除/重开、场景、约束模式、增删改移步骤
- [x] 结果：结论增改、证据链、同步、追踪、运行队列、引用/图片审计、统计报告
- [x] 文献：列表、检索日志、RIS 导出、引用核验
- [x] 知识库：分类浏览、搜索、新增、摘要、备份、交接班读写
- [x] 绘图：环境体检、CSV 出图、图库、图片审计
- [x] 影像组学：状态、扫描、模式切换、特征提取
- [x] 手稿：目录扫描、文本预览、作者库读写、投稿信息
- [x] 移动端：开关、配对码、审批队列、共享对话、局域网门户说明
- [x] 设置：主题/语言/绑定工作区、API 状态、扩展工具
- [x] 工具：A–E 模块清单、MCP 体检、工作区扫描
- [x] 项目资料库：状态、活动日志、文件读取、文献与审计

## 构建与验证

```bash
cd ~/ddj/plugins/dsh-ddj-workbench
node build.mjs && node --check client.js
# Lead 负责：bump version → remove_bundle → install_bundle → 刷新页面逐项验收
```


## 实现状态（2026-11-04 13:40）

15 个模块源码全部落盘（`src/modules/`，合计约 6.6k 行），`node build.mjs` 产出
`client.js`（约 345KB）；`node smoke.mjs` 以 react-dom 无头渲染 **15/15 通过**；
`node check.mjs` 的 id/label/order 与禁止项检查 0 失败。

| 项 | 状态 |
|---|---|
| Host `/ddj-api` 代理 | 已验证（概览页读到真实数据） |
| Host `/ddj-host/*` | 代码已装，**需重启 DSH 应用**后生效 |
| 代理超时 | 15 分钟（覆盖影像组学/绘图体检/审计长任务） |
| Client 15 模块 | 0.4.2；分区侧边栏、折叠状态、项目状态栏、手稿署名写入/系统打开、管线本机步骤历史已纳入构建/无头回归 |
| 聊天/会话融合 | 由 DSH 原生 Chat 承担；工作台「在对话中继续」按钮切回对话面板 |

## GUI 验收步骤

1. 完全退出并重开 DSH Desktop（Host 新增路由与代理超时需重启生效）。
2. 点侧栏「叮咚鸡」图标，在“研究工作流 / 资料与产出 / 协作与系统”三组中依次切换 15 个模块。
3. 重点看：立项门槛/管线推进、结果页结论与运行、知识库分类与交接班、绘图体检+图库、
   影像组学状态、手稿双目录扫描与作者库、移动端配对码、设置/工具/项目资料。

已知未覆盖（如实记录，不伪装完成）：
- VS Code 扩展的 Codex 执行器与 fusion 会话不复刻（DSH 自身会话承担）；
- 研究角色已做成 3 个独立 agent preset（见下）
- 手稿「用系统应用打开」「作者信息写入署名」已做（受控 `/ddj-host/open` 与 `/ddj-host/authors/apply`，写入前自动备份）；
- 计划对象的版本升级/编辑 UI 未做（后端目前只支持 objects/upsert 快照）；
- 管线步骤历史为浏览器本机记录（扩展本身也是内存级历史；后端不暴露历史快照）。

## 与 VS Code 前端的逐页对照（2026-11-04 收尾）

| 扩展页面/能力 | DSH 工作台 | 状态 |
|---|---|---|
| 仪表盘 / 研究闭环（4 阶段） | 概览 | 已移植（阶段引导 + 卡片） |
| 科学问题（立项） | 立项 | 已移植（含门槛/发散/讨论/定稿/证据解决/重开） |
| 计划与执行 | 计划 | 已移植（依赖预览/绑定/调度预览与启停） |
| 管线推进/回退/场景/步骤编辑 | 管线 | 已移植（后端控制面为唯一状态源） |
| 研究结论 / 证据 / 运行 / 引用 / 图片 / 统计 | 结果 | 已移植 |
| 全局知识库 / 项目资料库 | 知识库、项目 | 已移植（分类/搜索/新增/摘要/备份/交接班） |
| 文献窗口 | 文献 | 已移植（检索日志、RIS 预览、跨库核验；RIS 导出后端为 reserved 如实提示） |
| 绘图 | 绘图 | 已移植 |
| 多模态 MRI 影像组学 | 影像组学 | 已移植 |
| 手稿文书 / 全局作者库 / 投稿管理 | 手稿 | 已移植（双目录浏览、文本/Markdown/DOCX 预览、作者库读写） |
| 移动端（LAN 门户/配对/审批/共享对话） | 移动端 | 已移植 |
| 工具 / 设置 | 工具、设置 | 已移植 |
| 后续研究与论文（结论→下一轮/写作） | 后续 | 本轮补齐 |
| fusion 会话（Codex/DSH 双执行器、会话索引、审批卡片） | DSH 原生 Chat | 有意替换：DSH 会话/模型/审批是权威通道；Codex 不再内嵌 |
| 研究角色（通用/审稿人/学术编辑/方法学审阅） | DSH agent preset | **未完成**（下一轮：新增 3 个角色预设在对话侧选择） |
| 作者信息写入手稿署名（含备份） | — | **未完成**（需要受控 Host 写入 + 备份；避免误改科研手稿） |
| 管线步骤历史（.ddj_backups 快照） | — | **未完成**（可经 /ddj-host/fs/list 读取，下一轮补） |

## 右侧栏（2026-11-04 补）

- `shell.js` 注册 tab 类型 `ddj-workbench`（`ctx.sidebarRightTabs.register`，含 guide 卡片）与
  body（`sidebar.right.pane.tab`），并用 `ctx.sidebarRight.openTab` 打开；
  服务缺失时通过 `ctx.inject` 局部降级，不影响主面板。
- 紧凑视图 `RightbarWorkbench`：模块下拉 + `主面板` 按钮，复用全部 15 个模块。
- 入口：主面板「在右侧打开」/ 右侧栏标签条 `+` → 「叮咚鸡工作台」。
- 已验证：GUI 中右侧栏可显示，与对话并排。


## 最后一轮补齐（2026-11-06）

1. **研究角色预设**（`~/ddj/plugins/dsh-ddj-biomed` 1.0.3）：
   - `ddj-reviewer` 叮咚鸡 · 审稿人（order 3）
   - `ddj-editor` 叮咚鸡 · 学术编辑（order 4）
   - `ddj-methods` 叮咚鸡 · 方法学审阅（order 5）
   与 `ddj-biomed` 共享同一套工具/技能/MCP，人格与角色边界按扩展 researchRoles.ts 移植；
   在对话侧的 Agent preset 选择器可见（`Config.listConfigs` 已确认 4 个 preset 已挂载）。
2. **手稿署名写入 + 系统打开**：
   - `POST /ddj-host/authors/apply { path, authors[] }`：仅允许 `手稿文书/`、`结果文件/manuscript/` 下
     `.md/.txt`，≤2MB，写入前 `wx` 独占备份 `<file>.<ts>.bak`，块格式与扩展 `authorBlock` 一致。
   - `POST /ddj-host/open { path }`：白名单扩展名 + 项目根内校验，交给 macOS `open`。
3. **管线步骤历史**：管线页底部“步骤历史（本机记录）”，记录本浏览器确认的推进/回退/重开/重置/清除，
   localStorage 按工作区隔离，最多 50 条；不冒充项目审计链。


## 三层信息架构重构（2026-11-06）

| 界面层 | 注册方式 | 模块 |
|---|---|---|
| 左侧栏全局面板 | `main` key `dingdongji` | 设置、全局知识库（`initialScope=global`）、技能/MCP、API 库、后端管理 |
| 对话区会话视图 | `conversation.view` id `dingdongji` | 研究闭环四阶段、管线进度条、人格预设（只读 + 快捷入口） |
| 右侧栏项目库 | 6 个 `sidebarRightTabs` 类型 + `sidebar.right.pane.tab` body | 仪表盘、结论库、文献库、图表库、手稿库、项目知识库 |

- 仪表盘用可折叠分区整合：概览、管线、立项、计划、后续、影像组学、移动端、项目资料。
- 项目库复用原有模块组件；知识库按 `initialScope` 区分全局/项目。
- 新增 Host 只读路由 `GET /ddj-host/global/skills`（列表 ~/ddj/skills，不提供写入）。
- API 库只展示脱敏配置状态；后端管理提供自检/备份/打开文件夹/活动日志。


## 三层信息架构 GUI 验收（2026-11-06 21:3x）

- 左侧栏「叮咚鸡」→ 全局控制：设置 / 全局知识库 / 技能 MCP（列出 ~/ddj/skills 90 条）/ API 库 / 后端管理。
- 对话区会话 View 标签新增「叮咚鸡」：研究闭环四阶段、管线进度、人格预设。
- 右侧栏 6 个独立 tab：仪表盘 / 结论库 / 文献库 / 图表库 / 手稿库 / 项目知识库。
- 用户 GUI 实测：三层全部正常。


## 主题对比度约束（2026-11-06 修复）

暗色主题下 `--dsw-alias-brand-primary` 解析为近白色（`--dsw-static-neutral-bluish-50`），
**不能**作为带文字的填充色（会出现白底白字）。规则：

- 主按钮（`.ddj-btn-primary`）：`background: var(--dsw-alias-label-primary)` +
  `color: var(--dsw-alias-bg-base)`，两种主题都保证对比度。
- `brand-primary` 只用于描边、进度条、图标/强调条（不承载文字）。
- 新增模块禁止写死 `#fff` / 白色文字；一律用 `label-primary` / `label-secondary` / `bg-base` 组合。


## 中部对话条（2026-11-06）

- 取消 `conversation.view` 全页视图，改为 `conversation.session.header.utilities` 里的一枚 chip：
  收起时只有「● 叮咚鸡 · 建议：立项 · 3/6」；点击展开 popover（研究闭环四阶段、管线进度、人格预设、快捷入口）。
- 点击外部或 Esc 收起；数据 5 个只读接口，展开时刷新。
- 三区视觉打磨：卡片 hover 边框、按钮/导航过渡、进度条与阶段卡淡入、rail 指示条、`prefers-reduced-motion` 降级。

## 对接审计（2026-11-06）

`node audit.mjs` 生成 [AUDIT.md](AUDIT.md)：62 个前端后端调用全部能在 ddj_http.py 路由表对应；
28 个只读 GET 实时健康；8 个 /ddj-host 调用全部有实现；4 条 Host 路由与 7 个必需项目目录可读；
结果显示 0 缺口（POST 写接口只做静态路由核对，未执行）。


## 仪表盘瘦身 + 科学问题待办（2026-11-06）

- 右侧栏仪表盘只保留：研究闭环概览、科学问题·待办清单、管线推进与验收、影像组学、移动端。
- 删除仪表盘中的问题管理、计划依赖调度、后续研究写作、项目资料四个区块；这些操作改为**智能体在对话中自行完成**：
  问题（diverge/upsert/discuss/resolve/reopen）、计划（plans/create + schedule）、后续（objects/upsert workflow_kind=continuation）。
- 科学问题改为只读 todo 清单：☑ 已定稿/已解决、◐ 讨论中、☐ 待开始/已搁置，显示讨论数与证据失效提示、立项门槛状态；
  清单用于指导管线与计划推进。
- ddj-biomed 预设（1.0.4）人格新增「科学问题、计划与后续」操作纪律，明确由智能体通过控制面维护，不再要求用户手工填表。


## 仪表盘驾驶舱（2026-11-06）

仪表盘改为紧凑可视化布局，不再渲染完整模块：

- 4 个 KPI 卡片（科学问题 / 研究结论 / 研究计划 / 运行中），点击跳对应库；
- 管线进度：环形进度（conic-gradient）＋当前步骤＋必需产物＋进度条＋后续步骤 chips；
- 科学问题待办：最多 4 条，状态符号 + 讨论数 + 证据失效提示，门槛状态 chip；
- 状态胶囊：影像组学完整病例、移动端开关/设备数、立项门槛；
- 底部动作：在对话中继续 / 结论库 / 图表库。
- 所有重表单、表格、折叠长区块不再出现在仪表盘；数据由智能体在对话中维护。


## 闭环术语与仪表盘 v2（2026-11-06）

叮咚鸡只有一条闭环：**科学问题 → 计划管线 → 结论成果 → 后续再研究**；审计系统负责文献库、结论库、图表库、手稿库中的引用核验。
裁撤「研究计划」「idea 树」等旧概念（任务计划并入计划管线）。

仪表盘 v2：
- KPI 改为四段闭环：科学问题 / 计划管线 / 结论成果 / 后续再研究（点击跳转）。
- 科学问题卡增强：立项门槛缺口、定稿/讨论/证据数、证据失效标记、最多 5 条待办。
- 计划管线合并：任务计划 + 管线进度合一；「展开/收起」显示管线详情，含 推进/回退/重开/软约束/硬约束 控制按钮与步骤列表。
- 结论成果、后续再研究两张卡：计数与最近条目，操作由智能体在对话中完成。
- 审计状态条：引用核验 / 结论审计 / 图表审计，另附影像组学与移动端状态。


## 审计 / 移动端卡片与项目级密钥（2026-11-06）

- 仪表盘新增「审计系统」可展开卡片：引用核验（四库引用，含 counts/coverage/report）、结论审计、图表审计；标题旁 ⟳ 可重新核验。
- 仪表盘新增「移动端 · 局域网」可展开卡片：启用/transport/allowlist/授权执行保存、生成一次性配对码、生成/轮换**项目密钥**、门户地址、待审批计数。
- 移动端改为**项目层级**：一个项目一条独立密钥，存放 `工程文件/.ddj/mobile_key.json`（0600），项目切换后旧密钥失效；
  门户配对支持输入项目密钥（也可继续用一次性配对码）；后端新增 `GET /api/mobile/project-key`、`POST /api/mobile/project-key/rotate`。
- 影像组学降级：仪表盘不再独立显示，作为计划管线研究模板 `radiomics_mri` 使用（后端场景模板已存在）。
- 移动端网页：配对页支持项目密钥输入、项目名/密钥状态 badge、错误提示区分密钥与配对码。


## 审计卡崩溃修复（2026-11-06）

仪表盘审计卡展开时抛 `ReferenceError: citations is not defined`（重构时漏掉变量声明）。
补回 `const citations = dash.citations`，并用 jsdom 逐卡展开回归：审计卡 / 移动端卡展开均 0 报错，
展开后详情节点与内容（引用核验、项目层级说明）均出现。


## 三层视觉统一（2026-11-06）

- 卡片对齐：Card 统一 header 居中、动作区右对齐、body flex 布局；网格卡片等高；
- 可收起：**所有带标题的 Card 默认带「收起/展开」按钮**（组件级统一实现），仪表盘自定义卡
  （管线/审计/移动端/结论成果/后续再研究）各自有独立收起按钮；研究条面板内管线内容也可收起；
- 视觉元素：仪表盘卡头图标、库 tab 图标、KPI、品牌徽标光晕、rail 渐变；
- 动效：卡片 hover 抬升/阴影、卡片淡入与网格错峰、折叠淡入、进度条渐变、`prefers-reduced-motion` 降级；
- 精简：移除仪表盘重复审计脚注，仅保留必要说明。
- 回归：`smoke-dashboard.mjs` 依次展开 管线/审计/移动端/结论成果/后续再研究 全部 0 报错。


## 全局控制卡片：等高等宽（2026-11-06）

- 左栏全局控制固定两列（≤900px 单列），每张子卡**强制半宽**（`grid-column: auto !important`），不再有整行大卡；
- 卡片**固定高度 250px**（`height/max-height: 250px !important`），内容超高时在卡片内滚动，
  同排卡片上下边缘严格对齐，不会再出现“下缘压到下一张卡”；
- 文字/间距收紧（标题 12px、说明 10px、卡内边距 12/14px、网格间距 10px）；
- 排障记录：客户端插件更新后必须整页刷新（Cmd+R）才会加载新样式；曾因页面仍运行旧 bundle 导致“改了没效果”。
  另加入 Header 版本号（`· vX.Y.Z`）便于确认当前加载的 bundle 版本。


## 全局卡片“边缘相互遮挡”根因与最终布局（2026-11-06）

根因：`.ddj-card` 使用默认 `box-sizing: content-box`，我们又加了 `width:100%` 与内边距，
导致每张卡实际宽度 = 栅格列宽 + 左右内边距/边框（实测 996px 列 → 1022px 卡），
相邻两列卡片各自向中间溢出 26px，边缘互相压住。

修复与最终规则：
- `.ddj-card { box-sizing: border-box; }`，卡片宽度严格等于栅格列宽；
- 两列 `repeat(2, minmax(0,1fr))` **铺满可用宽度**（实测 cols=996/996，card=996×44）；
- 默认全部收起，统一 44px 高；展开后高度随内容自动增长，内容超 46vh 时卡内滚动；
- 移除 hover 位移/阴影，避免视觉上边缘覆盖相邻卡片。


## 深度审计（2026-11-07，0.6.0）

### 阻断级修复
- Host `readBody` 超大 body 分支 `reject(fail(...))` 会在 stream 回调中同步抛异常 → Node 进程退出；改为构造 error 后 reject。
- 写操作要求 `x-ddj-workbench: 1` 请求头（客户端已全量添加），Origin 只接受同 host（自定义 scheme 由宿主鉴权），封堵本机跨端口/跨源 CSRF；`/ddj-api` 与 `/ddj-host` 两条路由族都受保护。
- `/ddj-host/fs/read` 改为按需 chunk 读取（不再整份载入 2MB 后截断）。

### 可达功能契约修复
- API 库：`/api/keys` 实际返回 `keys_list`，原先读 `keys/names` → 凭据键名永远为空。
- 后端管理：改用 `/api/pipeline/status` 获取工作区/项目/场景/当前步骤；「打开项目文件夹」传 `{path: workspace}`。
- 手稿：DOCX→HTML 增加白名单 sanitize（去 script/style/on*/危险 URL），并加预览请求序号防止快速切换文件时错配。
- 引用核验 ⟳ 改为提交后轮询结果自动刷新；`needs_references` 显示「无参考文献」。

### 研究条
- strip/dock 共享 20s 脉冲缓存（会话页从 2×5 GET 降为 1×5）；刷新事件联动两侧。
- 浮窗支持 Esc 关闭；尺寸按模式分键（top 独立记忆，flow 不再被浮窗尺寸覆盖）。
- 无结论时的建议阶段修正为「结论成果」。

### 结构/门禁
- 9 个无入口旧模块移入 `src/legacy/`（不参与构建），bundle 466KB → 292KB（-37%）；check/smoke/smoke-ui 同步为 9/9。
- README 更新：去掉 `conversation.view` 旧描述、修正模块数与术语（科学问题→计划管线→结论成果→后续再研究）。
- smoke-dashboard 修正 pending 统计闭包误报。

回归：`check 9/9`、`smoke 9/9`、`smoke-ui 5/0 broken`、`smoke-dashboard` 四卡展开 0 报错、`audit.mjs` 64 API + 8 Host 调用全部对应、28 个只读 GET 全通。


## 移动端连接修复与界面美化（2026-11-07）

### 移动端“连接中断”根因
`mobile_portal/app.js` 的 `refresh()` 把项目密钥状态误写为 `data.project_key`（`data` 未定义），
每次轮询抛 ReferenceError → catch 分支把徽标改为「连接中断」，实际 `/api/feed` 均 200。
修复：改读 `feed.project_key`；增加失败重试（指数退避）、`visibilitychange` 时暂停/恢复轮询、
401 时自动回到配对页、连接状态徽标三态（局域网页 / 重连中 / 连接中断）。

### 移动端视觉增强
- Hero 渐变与光晕、约束徽标（软/硬）、项目密钥徽标；
- 新增「管线阶段」横向条：✓ 已完成 / ▶ 当前 / ○ 待办（来自 `/api/feed` 新增的 `pipeline.steps`）；
- 状态卡渐变、聊天气泡淡入、输入区 sticky + 毛玻璃、`prefers-reduced-motion` 降级。

### 工作台前端视觉精修（0.6.2）
- 卡片渐变底 + 顶部内高光、卡头虚线分隔、图标 hover；
- 仪表盘闭环轨道进度填充线（已完成段绿色→当前高亮）、数字等宽、节点 hover/focus 环；
- 右侧栏标题 sticky + 毛玻璃；研究条面板渐变、阶段卡推荐态高光、分隔线；
- 统一按钮圆角与 focus-visible 焦点环。


## 实时监控与工作区自动识别（2026-11-07，0.6.4）

问题：DSH 切到新项目（如 `Desktop/Do量表`）后，叮咚鸡仍显示旧项目（信息中心），
因为控制面工作区是**按浏览器会话 cookie 保存的上下文**，工作台从未把“当前 DSH 会话的工作区”同步给后端。

修复：
- 后端新增只读 `GET /api/workspace-resolve?sessionId=`：扫描 `~/.dsh/sessions/<encoded-workspace>/session-<id>`
  并解码目录名（`~XXXX` → 字符，`-` → `/`），返回会话所属工作区；不传 sessionId 时返回最近活跃会话。
- 工作台 Host 也新增 `/ddj-host/workspace-resolve`（兜底，需重启应用生效）。
- 客户端 `syncWorkspaceFromSession()`：解析会话工作区 → 比对后端 `pipeline/status` → 不一致时
  `POST /api/set-context` → 广播 `ddj:workspace-changed`；仪表盘/研究条/库 tab 收到事件即时重载。
- 触发点：会话切换（sessionId 变化，来自 slot 标准 props）立即同步；会话挂载时同步；
  **15 秒工作区监控**（`verifyWorkspace`）自动纠偏（后端重启/上下文丢失/外部切换都会拉回当前会话项目）；
  仪表盘 `⇄` 按钮强制同步；全局页「同步工作区」按钮按最近活跃会话同步。
- 实时状态：仪表盘 20 秒自动刷新 + 「实时」呼吸指示（悬浮显示最近更新时间）、研究条 30 秒刷新、全局状态 30 秒刷新、页面隐藏时暂停。
- 验证：切到 Do量表 会话后刷新，仪表盘项目从「信息中心」自动变为「Do量表」（含管线/科学问题/审计数据），
  活动日志出现正确的“切换工作区: Do量表”；后端重启后监控会自动恢复。


## 工作区实时跟随最终方案（2026-11-07，0.6.12）

### 现场故障：工作区每 1–2 秒来回切换
重装/热更新期间 DSH client-plugin HMR 残留了旧版客户端实例，加上右栏 tab `keepMounted` 的旧
`props.sessionId`，同时存在两个“工作区写入者”：一个写 信息中心、一个写 Do量表，
后端活动日志表现为同一会话上下文每 1–2 秒交替切换，用户看到仪表盘不停跳项目。

### 最终架构
1. **唯一写入者**：客户端 watcher 每 2 秒读取 DSH 持久化的 `dsh.sessions.current`（切会话/标签页时更新），
   解析其工作区后仅在“后端上下文 ≠ 当前会话工作区”时 `POST /api/set-context`；每 8 个 tick（约 16 秒）
   做一次纠偏校验。组件不再各自同步（尤其不再信任 keepMounted 的旧 props）。
2. **后端来源白名单**：`/api/set-context` 只接受带 `source` 的
   `{watcher, watcher-verify, dashboard-refresh, dashboard-force, library-refresh, global-refresh, settings-bind}`，
   旧 HMR 实例的 `verify`/空 source 写入直接忽略（返回 `ignored`），从根上止住多实例互扯。
3. **刷新按钮实装**：
   - 仪表盘 `⇄`：按当前会话强制同步工作区；`↻`：同步工作区 + 重新拉取全部仪表盘数据；
   - 研究条 `↻`、各库页「刷新」、全局页「刷新」：同步 + 重载数据（库页通过 key revision 重新挂载模块）；
   - 仪表盘新增「实时」呼吸灯（悬浮显示最近刷新时间），20 秒自动刷新；研究条 30 秒、全局状态 30 秒。
4. **实测**：重载后 6 秒内从恢复态稳定到 信息中心，静置 35 秒无切换；外部把上下文改成 Do量表 后
   14 秒被 watcher 自动纠回 信息中心；活动日志只保留正确的“切换工作区: 信息中心”。

### 备注
- 排查期间误触发了 DSH→Chrome/Safari 的 AppleEvent 授权弹窗（查旧客户端用），已由用户授权清除；
  该弹窗会阻塞 Electron 主进程导致页面无法刷新，后续避免对浏览器做 AppleScript 查询。
- `/api/set-context` 白名单会拒绝不带 source 的外部脚本；外部集成需补 `source`。


## 手稿库与仪表盘管线修复（2026-11-07，0.6.13）

### 1. 手稿库读不到文档
根因：`/ddj-host/fs/list`、`/fs/read`、`/docx` 通过 `backendWorkspace()` 取工作区，
但该请求**不带 `ddj_context` cookie**，后端只能回退到进程级默认工作区（且 `CONTEXT_PATH` 从未被
`/api/set-context` 更新）→ Host 文件路由落到错误项目或 503，手稿目录因此不可读。
修复：
- `/api/set-context` 在更新浏览器会话上下文的同时，同步 `ddj_state.CONTEXT_PATH = target`
  （无 cookie 的 Host 调用方也跟随当前项目；无需重启 DSH 即生效）；
- Host `backendWorkspace()` 改为携带 `contextCookie` 并校验 HTTP 状态（下次重启应用后生效）；
- 实测：切到 Do量表 后 `/ddj-host/fs/list?path=结果文件/manuscript` 正确列出 6 份文档，
  `/ddj-host/docx` 返回 124 KB HTML、`/ddj-host/fs/read` 返回 57 KB Markdown；
  切回信息中心后 Host 健康检查恢复 `workspace:/Users/.../信息中心`。

### 2. 仪表盘管线“重复堆叠”
根因：闭环轨道第二个节点把 `current.label`（当前步骤名，如“维护迭代”）作为大号 value，
下方又渲染标题“计划管线”，看起来像重复堆叠。
修复：value 改为 `done/total`（如 `5/6`），当前步骤放到副标题（`当前：维护迭代`）。

### 备注
- Host 的 `workspaceCache` 有 10 秒 TTL，切换项目后手稿库最多延迟 10 秒；可点库页「刷新」。
- `CONTEXT_PATH` 为进程级默认工作区，最近一次显式 set-context 会更新它（供无 cookie 的本地路由使用）。


## 手稿预览交互升级（2026-11-07，0.6.15）

- 手稿库点击 **DOCX / PDF / 其它二进制格式** 时，优先调用 DSH `sidebarRight.openResource`
  以 `dsh-resource://file/session/<sessionId>/<相对路径>` 地址在**右侧栏**打开原生文档预览
  （分页、搜索、选中文本由 DSH 文档预览提供，比面板内转换更接近原件）。
- 面板内预览工具栏新增 **「× 关闭预览」**；右侧栏打开后内联显示「已在右侧栏打开」及
  「再次在右侧栏打开 / 关闭预览」。
- 若右侧栏服务不可用或打开失败：自动回退到原内联 DOCX 转换（或系统应用提示），
  并提供「在右侧栏预览」按钮重试；失败原因显示在预览区。
- Markdown / 纯文本仍在面板内预览（可继续使用作者库写入），不改动原有编辑链路。


## 手稿读取补强（2026-11-07，0.6.16）

复现：切换工作区后手稿库读取失败。原因是手稿列表/读取原走 `/ddj-host/*`，
Host `backendWorkspace()` 有 10 秒缓存且无 cookie 默认工作区可能落后 → 列表/文本读命中旧项目。
（右侧栏 DOCX 预览本身走 DSH 会话资源，不依赖该缓存，所以预览能开、列表/文本却可能失败。）

修复：
- 后端新增**上下文感知**的手稿文件接口：
  - `GET /api/manuscript/list?path=<相对路径>`
  - `GET /api/manuscript/read?path=<相对路径>`
  - `GET /api/manuscript/docx?path=<相对路径>`（macOS textutil 转 HTML）
  全部使用当前请求会话的工作区（`_pipeline_workspace()`），无 Host 缓存。
- 手稿模块优先走 `/ddj-api/api/manuscript/*`；旧后端/旧宿主返回 404/405/501 时自动回退 `/ddj-host/*`。
- 实测：经 DSH 代理 `list` 返回 7 项、`read` 返回 17,355 字、`docx` 返回 33,705 字符 HTML；
  直接后端 `list/read/docx` 同样通过。


## 右侧栏预览身份解析修复（2026-11-07，0.6.19）

用户报错：`读取失败：typert gateway: workspaceFiles/readBytes: lookup provider "workspaceFileScope" did not resolve the requested identity`。

根因：打开右侧栏文档时，地址里用了**裸 UUID**（`dsh-resource://file/session/<uuid>/<path>`）。
DSH 的 `workspaceFileScope` lookup 按完整 `SessionId`（形如 `session-<uuid>`）解析身份，
裸 UUID 找不到对应 session header，于是 readBytes 报 identity 解析失败。

修复：
- 生成地址前把会话 id 规范为 `session-<uuid>`（保留已带前缀的情况）；
- `openResource(address, { destination: 'sidebar' })` 让文档标签在右侧栏**聚焦显示**，
  而不是只开在后台标签；
- 原有后端手稿文件 API `/api/manuscript/{list,read,docx}` 继续作为列表/文本/DOCX 转换的读取源。

验证：临时自测通过 `runtime.openFilePreview('工程文件/CHANGELOG.md')` 打开，
右侧栏出现并激活 `CHANGELOG.md` 标签，内容完整渲染、路径显示 `/Users/.../信息中心/工程文件/CHANGELOG.md`；
自测代码已移除，修复保留。PDF/DOCX 走同一地址构造与聚焦逻辑。


## 前后端连接稳定性加固（2026-11-14，0.6.20）

### 现场：连续运行 7 天后开始“连接失败”
- DSH 应用 7 天、后端 6 天 20 小时未重启；后端日志 6391 次异常、270 次 BrokenPipe，
  并出现 `OSError: [Errno 24] Too many open files`。
- 根因 1：`ddj_vision.py` 两处 `PIL.Image.open()` 未关闭，figure 审计/视觉审计反复调用造成 FD 泄漏；
  launchd 软限制仍是默认 **256**（进程 271 个 fd 已越界）。
- 根因 2：`security_policy.py` 把任意 dict 字段名为 `key` 的值都登记为“凭据”，
  pipeline step id 被全局替换成 `[REDACTED]` → 前端 key 重复、列表异常。
- 根因 3：局域网门户绑定 `threading.HTTPServer` 时 `socket.getfqdn()` 反向 DNS 卡死，
  `/api/mobile/status` 等持锁接口被拖住；门户离线。
- 根因 4：前端 `ddjApi` 无超时/重试，Host 代理偶发慢请求会一直挂起并显示连接失败。

### 修复
1. PIL 句柄改为 `with Image.open(...)`，审计/编码后立即释放。
2. LaunchAgent 提升 `SoftResourceLimits.NumberOfFiles=16384`、`HardResourceLimits=65536`、
   `ThrottleInterval=5`，bootout/bootstrap 生效（health 显示 `fd_limit: 16384`）。
3. 脱敏策略收敛：`key/token` 仅对高置信度凭据值脱敏，`key_store` 使用 trusted 登记；
   pipeline/KB 标识不再被误杀。
4. 门户 `_PortalServer.server_bind()` 跳过 `getfqdn()`；`_local_ipv4()` 所有探测路径限时（<1s）。
5. 后端自愈：60s 稳定性看门狗（FD 压力/GC，持续超 85% 退出交给 launchd），
   30s 探活线程（连续 3 次 `/api/health` 失败或线程 >400 退出重启）；BrokenPipe 静默处理；
   单接口异常返回 JSON 500 不再断连接；`request_queue_size=128`。
6. 新增轻量 `GET /api/health`（pid/fd/fd_limit/threads/uptime/workspace），延迟 ~3ms。
7. 前端 `ddjApi`：12s 超时 + GET 指数退避重试 + 健康事件；仪表盘顶部「实时/重连中…」状态灯
   20s 探活、恢复后自动刷新；工作区上下文丢失/后端重启后移动门户自动 reconcile。

### 结果
- 后端：fd 10/16384、线程 8、`/api/health` 2.6ms、`/api/status` 经 Host 代理 6–17ms；
- 移动门户自动恢复：`http://192.168.100.105:19998/`（running，19ms）；
- pipeline id 不再被脱敏；`smoke 9/9、smoke-ui 5/0、smoke-dashboard 展开 0 报错`；
- 后端异常退出/卡死会由 launchd + 探活看门狗自动重启，前端显示重连并自动恢复。


## 移除自建移动端，接入 DSH Remote（2026-11-24，0.6.21）

### 移除
- 删除仪表盘「移动端 · 局域网」远程控制卡：门户开关、transport 选择、allowlist、
  授权执行、生成配对码、项目密钥生成/轮换、门户地址。
- 后端 19998 局域网门户已停用（`POST /api/mobile/config {enabled:false}`）；
  移动端相关后端代码保留但不再由工作台 UI 管理。

### 接入 DSH Remote
- desktop profile 安装 `ds-harness-remote@0.6.5`（已加入 bundles）；
- 用户通过 Remote 面板登录后，本机成为 Host；手机 dsh-Go 选 DSH Remote，浏览器用
  `https://dsh.r2049.cn`，任意网络、无需公网 IP/端口映射；
- 新增后端 `GET /api/remote/status`：读取 `~/.dsh/ds-harness-remote/servers/*/host/`
  的 device/credentials/trusted-peers 与 `host.log`，返回插件版本、serverUrl、deviceName、
  控制面在线、已信任设备、最近通道/连接时间，**不含账号密钥**；
- 新增 Host `GET /ddj-host/remote/status`（同样只读、脱敏，重启应用后可用）。

### 深度融合
- 仪表盘卡片「🌐 远程访问 · DSH Remote」：状态点、插件版本、控制面在线、已信任设备、
  模式（仅受控/双向）；展开后给出手机/浏览器两种连接路径、最近通道与时间，
  以及「打开 Remote 面板 / 复制连接步骤 / 复制网页地址 / 刷新状态」；
- 仪表盘顶部在存在活动远程 Peer 时显示「远程 N」状态灯；
- 审计系统新增「远程访问（DSH Remote）」状态块，与四库审计并列；
- 通过 Remote 网页版/网页端打开时，叮咚鸡工作台的全局面板、仪表盘、研究闭环条、
  手稿/图表/文献库均按原样工作（同一 Host、同一工作区、同一套插件）。
