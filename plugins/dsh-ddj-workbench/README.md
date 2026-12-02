# 叮咚鸡研究工作台（DSH Desktop 插件）

三层信息架构，分别对应全局、会话、项目三个作用域：

| 层 | 位置 | 内容 |
|---|---|---|
| 全局 | 左侧栏「叮咚鸡」主面板 | 设置、全局知识库、技能/MCP 管理、API 库、后端管理 |
| 会话 | 对话标题栏右侧「叮咚鸡」小条（可展开、可拖拽尺寸） | 研究闭环四阶段、管线进度与管线内容（步骤列表，可收起）；面板可浮在对话区上方或停靠到输入框上方 |
| 项目 | 可展开右侧栏的独立 tab | 仪表盘（概览 + 科学问题待办 + 管线 + 影像组学 + DSH Remote 远程访问）、结论库、文献库、图表库、手稿库、项目知识库 |


把 VS Code 扩展 `~/ddj/dingdongji-vscode/src/webview` 的研究工作台移植为 DSH Desktop 的
原生 React 面板（**非 iframe**，使用 DSH 主题 token），并通过本地控制面 `127.0.0.1:19999`
与项目数据交互。聊天/审批/会话沿用 DSH 自身能力（ddj-biomed 预设提供研究人格与技能）。

0.7.2 起，Host 路径解析、DOCX 预览和调试脚本支持 Windows；DOCX 在无 `textutil` 时
自动调用 `tools/docx_to_html.py`，不依赖 bash 或 Word 自动化。

## 组成

```text
dsh-ddj-workbench/
├── index.js              # Host：/ddj-api/* 代理 19999；/ddj-host/* 本地能力（重启生效）
├── client.js             # 构建产物（勿手改）
├── src/
│   ├── shared.js         # ddjApi/useApi/useAction + Card/Btn/Chip/Field/Table/... + 样式
│   ├── shell.js          # 页面壳、三层布局、sidebar.panellist + main + 右侧栏槽位注册
│   └── modules/*.js      # 8 个在用的模块（全局 4 + 库 4），MODULES.push({ id, label, order, View })
├── build.mjs             # 源码 → client.js
├── check.mjs             # 构建 + id/label/order + 禁止项（iframe/19999/硬编码色）检查
├── smoke.mjs             # react-dom 无头渲染 8/8
└── smoke-ui.mjs          # jsdom 真实后端数据 + 全局控制 5 个模块交互冒烟（依赖 /tmp/ddj-smoke）
```

## 环境变量（0.6.1）

- `DDJ_ROOT`：叮咚鸡数据根目录，默认 `~/ddj`；决定全局技能库（`$DDJ_ROOT/skills`）与作者库（`$DDJ_ROOT/submissions/工程文件/authors.json`）路径。
- `DDJ_BACKEND`：控制面地址，默认 `http://127.0.0.1:19999`；仅用于 `/ddj-api` 反向代理目标。

## 三层信息架构

- **全局**：左侧栏主面板只放全局控制：设置 / 全局知识库 / 技能 MCP / API 库 / 后端管理。
- **会话**：标题栏「叮咚鸡」小条（`conversation.session.header.utilities`）+ 输入区上方
  `conversation.input.dock` 面板；研究闭环四阶段、管线进度与管线内容、软/硬约束状态。
  不再注册 `conversation.view`（不替换 DSH 对话内容）。
- **项目**：右侧栏注册 6 个独立 tab：仪表盘 / 结论库 / 文献库 / 图表库 / 手稿库 / 项目知识库。
  仪表盘 = 四段闭环轨道（科学问题 → 计划管线 → 结论成果 → 后续再研究）+ 科学问题待办 +
  计划管线（可展开控制）+ 结论成果 + 后续再研究 + 审计系统（可展开）+ DSH Remote 远程访问（可展开）。

## 三个入口

1. **主面板**：左侧栏点「叮咚鸡」图标，打开整页工作台。单列导航（全局 5 项），
   内容区为单列卡片、默认展开、可逐卡收起；窄屏自动适配。
2. **右侧栏**：主面板右上角「在右侧打开」，或会话标题栏右侧展开右侧栏后，在标签条 `+` 的引导页点「叮咚鸡工作台」。
   右侧栏是紧凑版：顶部模块下拉 + `主面板` 按钮，可与对话并排使用；每个会话各自记住布局。
3. **对话**：概览页与后续页的「在对话中继续」直接切回 DSH Chat。

## 模块（8 个在用）

- 全局控制（4）：设置、知识库、技能 / MCP、运行环境。
- 项目库（4，右侧栏使用）：结果（结论库）、文献、绘图（图表库）、手稿；知识库模块同时供
  「项目知识库」tab 复用。
- 已裁撤的旧模块（概览/立项/计划/管线/影像组学/后续/移动端/工具/项目资料）已归档到
  `~/ddj/archive/workbench-legacy-20261125/src-legacy/`（2026-11-25，不参与构建）；相关问题/计划/后续操作由 `ddj-biomed` 预设的智能体在对话中完成。

## Host 路由

```text
GET  /ddj-api/api/*                     → 127.0.0.1:19999（维护 ddj_context cookie；15 分钟超时）
GET  /ddj-host/health                   → {ok, workspace, features}
GET  /ddj-host/fs/list?path=<相对路径>   → 项目内目录（拒绝越界/符号链接逃逸）
GET  /ddj-host/fs/read?path=<相对路径>   → 文本（≤2MB，超出截断 200KB）
GET  /ddj-host/docx?path=<相对路径.docx> → macOS textutil；其他平台走 tools/docx_to_html.py
GET  /ddj-host/remote/status            → DSH Remote 插件版本/已信任设备/在线状态（合并本机状态文件与 host.log，无密钥）
GET  /ddj-host/authors                  → ~/ddj/submissions/工程文件/authors.json
POST /ddj-host/authors {authors:[...]}   → 原子写入（tmp + rename）
```

## 构建与测试

```bash
cd ~/ddj/plugins/dsh-ddj-workbench
node build.mjs
node check.mjs        # 期望：modules: 8/8; failures: 0
node smoke.mjs        # 期望：modules: 8; rendered: 8; SMOKE OK
node smoke-ui.mjs     # 期望：broken: 0
node smoke-dashboard.mjs  # 期望：审计卡 / DSH Remote 卡展开 errors=0、详情出现（手稿在此环境显示宿主未就绪属预期）
```

## 安装 / 更新 / 回滚

- 安装/更新：Plugin Manager `install_bundle`，target 为本目录；更新已安装版本先 `remove_bundle`。
- 改了 Host `index.js` 或新增 `/ddj-host` 路由需**重启 DSH 应用**；只改客户端模块刷新页面即可。
- 回滚：`remove_bundle @local/dsh-ddj-workbench`（工作台消失，不影响 ddj-biomed 预设与后端）。

## 已验证（2026-12-02）

- 8 个模块 `node smoke.mjs` 无头渲染全过；主面板和右侧栏注册通过。
- Windows 静态契约：DOCX 标准库预览、venv `Scripts/bin` 双布局、`npx.cmd` 启动路径。
- 右侧栏：`ddj-workbench` tab 类型经 `ctx.sidebarRightTabs.register` 注册、`ctx.sidebarRight.openTab` 打开，GUI 已确认可显示并可与对话并排。
- 数据通道：同源 `/ddj-api` 代理绕开后端 Origin 校验；实际读到项目管线/问题/结论等真实数据。
- 2026-11-06：主面板侧边栏按扩展前端格式重排；新增分组导航、折叠状态持久化和项目状态栏，
  `check.mjs` / `smoke.mjs` / `smoke-ui.mjs` 作为回归门禁。

## 未覆盖（如实记录）

- VS Code 扩展的 Codex 执行器与 fusion 会话不复刻（DSH 自身会话/审批是权威通道）。
- 研究角色（审稿人/学术编辑/方法学审阅）尚未做成 DSH agent preset。
- 作者信息写入手稿署名（受控写入 + 自动备份）与管线步骤历史（本机记录）已完成；
- 研究角色做成 3 个 DSH agent preset（审稿人/学术编辑/方法学审阅）。


## 智能体自行操作（2026-11-06）

工作台不再提供问题/计划/后续研究的编辑界面：科学问题以只读 todo 清单呈现，管线状态只读展示。
这些对象由 `ddj-biomed` 预设的智能体在对话中通过控制面维护：

- 科学问题：diverge / upsert / discuss / resolve（须挂证据）/ reopen，清单即研究 todo；
- 计划管线：`/api/v1/research/plans/create`、依赖预览与 `/schedule/start|cancel`，任务计划属于管线一部分；
- 结论成果：`/api/conclusions` 查重/登记/追踪；
- 后续再研究：`/api/v1/research/objects/upsert`（`payload.workflow_kind='continuation'`，保留来源结论快照）；
- 审计系统：引用核验 / 结论审计 / 图表审计（覆盖文献库、结论库、图表库、手稿库的引用部分）。

后端/Host 对接审计：`node audit.mjs` → [AUDIT.md](AUDIT.md)（当前 62 个 API 调用、8 个 Host 调用全部对应，只读 GET 全通）。


## 深度审计修复（2026-11-07）

- Host：`readBody` 超大请求体分支原先会同步抛异常导致 Node 进程退出，已修复；
- Host：写操作要求自定义头 `x-ddj-workbench: 1`（配合同源校验），收紧 Origin 规则，降低本机跨端口 CSRF 面；
- 可达功能契约修复：API 库读取 `keys_list`；后端管理改用 `/api/pipeline/status` 获取工作区/项目/场景/步骤，
  「打开项目文件夹」传入 workspace；手稿 DOCX HTML 增加白名单 sanitize，并修复快速切换文件时的预览竞态；
- 研究条：两个槽位共享 20s 缓存（会话页不再 2×5 GET）、模式切换联动、浮窗支持 Esc 关闭、尺寸按模式分键；
- 构建：移除 9 个无入口模块（移入 `src/legacy/`），bundle 约 -37%，check/smoke/smoke-ui 门禁同步为 9/9。


## 远程访问（DSH Remote，已替代旧移动端）

旧的自建「移动端 · 局域网」远程控制模块（门户开关、项目密钥、配对码、QQ/OneBot transport）
已从仪表盘移除，后端 19998 局域网门户已停用。远程访问统一改由
**`ds-harness-remote@0.6.5`** 提供：

- 任意网络可用：Host 只主动建立加密外连，无需公网 IP / 端口映射；
- 手机 **dsh-Go** → 远程主机 → **DSH Remote** → 同账号登录 → 选择本机 → 网页版即可看到完整叮咚鸡；
- 浏览器打开 <https://dsh.r2049.cn> 同账号选择本机；
- 仪表盘「🌐 DSH Remote 远程访问」卡片显示：插件版本、控制面在线状态、已信任设备（如 DSH App (Android)）、
  最近连接通道（LAN/P2P/TURN/Relay）、操作按钮（打开 Remote 面板 / 复制连接步骤 / 复制网页地址 / 刷新）；
- 审计系统卡片同时给出「远程访问（DSH Remote）」状态行，便于和四库审计一起查看；
- 数据来源：`GET /api/remote/status`（后端，带当前工作区上下文）与
  `GET /ddj-host/remote/status`（Host，本地文件与 host.log，不返回账号密钥）。

## 支持叮咚鸡

「运行环境」模块最底部有一张很小的**支持叮咚鸡**卡片（`GET /api/sponsor`），用来放打赏链接与赞赏二维码。

- **完全自愿**：叮咚鸡是本地优先、免费使用的套件，打赏**不影响**任何功能、优先级、更新节奏或技术支持。
- 卡片只在模块挂载时取一次数据（点「刷新」会重新取），**不参与任何轮询**；接口失败或后端关闭时整卡不渲染，不留占位、不弹错误、不打扰主界面。
- 只渲染后端白名单里的 `http(s)` 链接（新窗口打开，`rel="noreferrer noopener"`）；二维码走同源 `GET /api/sponsor/qr/<file>`，尺寸 ≤120px。
- 后端字段：`{ ok, enabled, title, note, links[{label,url}], qr[{label,file,url}] }`；`enabled=false` 或 `ok=false` 时前端整卡隐藏。
- 不想看到这张卡：把后端 `enabled` 置 false 即可（纯展示，不涉及任何本地权限或数据）。
