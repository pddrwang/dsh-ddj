# 叮咚鸡 (DingDongJi) 永久性 DSH 深度定制

为 DSH Desktop（`desktop` profile）新增 agent preset `ddj-biomed`，并把它设为**用户默认预设**。

**当前状态（2026-12-02，Windows 兼容版：1.2.2）**

- bundle `@local/dsh-ddj-biomed@1.2.2` 以 link 方式进入 `~/.dsh/profiles/desktop`。
- 预设 `ddj-biomed` 已在新会话中实际运行：人格渲染、MCP 命名空间、`~/ddj/skills` 技能目录全部出现。
- 用户默认预设已写入 profile：`agent-preset-registry.selectedDefault: ddj-biomed`（由 Settings → General → Agent preset 写入，重启后仍生效）。

## 预设内容

- **人格**：叮咚鸡研究助手（管线—交接班—审计—知识库制度，控制面 `127.0.0.1:19999`，CLI `ddj`）。
- **技能**：`skill-filesystem.customSkillDirs = ~/ddj/skills`，保留默认技能根。
- **MCP（8 个服务器：7 stdio + 1 HTTP）**：`ai4scholar`、`elsevier-scopus`、`wos-clarivate`、`cnki`、
  `pubmed`（PubMed/EuropePMC/PMC 全文）、`paper-search`（多源+预印本+OA 下载）、
  `open-targets`（Open Targets Platform 公共 HTTP MCP）、`ego-browser`（ego lite 浏览器控制）。
  2026-11-25 审计下线：`safari`、`biomed-supplementary`、`english-literature-db`（见 `src/mcp-servers.json` 的 `retired` 段与 `plugins/AUDIT-SKILLS-MCP-20261125.md`）。
  默认 `ddj-biomed` 注入全部 8 个；三个角色预设只注入 `ai4scholar + pubmed + ego-browser`
  （见 `src/presets.json` 的 `mcp` 字段）。
- **Windows 兼容**：MCP 经 `tools/mcp-bridge.mjs` 启动，识别 `Scripts\python.exe`、
  `npx.cmd`、`.cmd/.bat`，不依赖 `bash`/`source`；portable 技能目录由 `!!js` 在加载时解析。
- **工具链**：与内置 `standard` 预设一致（shell/fs/搜索/jobs/计划/目标/压缩/子代理/工作流/web/待办）。

## 关键设计约束（两次故障换来的）

1. **不要在 preset 的 persona 里使用 `{{cwd}}`。**
   preset 作用域只注册了 `provider` 与 `model` 两个提示变量；写 `{{cwd}}` 会让
   prompt 组装抛 `unknown prompt variable "{{cwd}}"`，该会话直接失去全部工具。
   本文件只使用 `{{model}}`。

2. **不要把 `agent-preset-registry.default` 和预设声明写进同一个未验证的 patch。**
   registry 会 eager mount 每个声明并做激活审计；default 指向一个挂载/组装失败的预设时，
   **所有新 Agent 绑定都拿不到工具**。正确顺序：
   先以可选预设安装 → 新会话验证 → 用 Settings 的 `selectedDefault` 固化默认。

3. **已有会话保留它启动时的预设修订版。** 修好声明后，旧会话仍会复现旧错误；
   必须新建会话（或重启应用后让会话按当前定义重新绑定）才能看到修复。

4. **长上下文必须主动压缩。** 2026-11-06 诊断显示，短请求、模型列表和账户余额正常；
   失败集中在上下文超过 50 万 token 后的流式请求，表现为 `stream idle timeout` 和
   `DeepSeek Messages transport failed`。本 bundle 将模型上下文上限设为 262,144 token，
   使 DSH 在会话过长前触发压缩；该数值是稳定性保护，不代表完整研究历史被删除，
   完整会话仍保存在项目会话日志中。

## 验证记录

- 失败现场：`session-6a181251-…`，`turn/end` 报
  `unknown prompt variable "{{cwd}}" in section "deployment:persona-prefix"; registered variables: provider, model`。
- 修复后：`session-3a497d35-…`，`agentPreset=ddj-biomed`、`turn/end` 为 `completed`，
  日志中出现全部 7 个 `mcp__<server>__` 命名空间与
  `literature-search` / `systematic-review-meta-analysis` / `humanizer`（润色去 AI 味）/
  `ego-browser`（浏览器）/ `cochrane-skill`（Cochrane 补检）/ `citation-index-check`（跨库收录核验）等技能。

## 单一事实源与生成器（1.2.2）

`cordis.patch.yml` 现在由 `build-presets.mjs` **生成**，不要手改：

| 源文件 | 作用 |
|---|---|
| `src/standard-plugins.yml` | DSH 内置 `standard` 预设的插件基线（原样文本，保留 `!!js`） |
| `src/presets.json` | 4 个 preset 的元数据 + llm 上下文覆盖 |
| `src/personas/*.md` | 每个 preset 的 persona 文本 |
| `src/mcp-servers.json` | **MCP 单一事实源**：命令/args/env/是否注入 preset；portable 构建保留 `${DDJ_ROOT}` 由 bridge 运行期展开 |

常用命令：

```bash
node build-presets.mjs          # 生成 cordis.patch.yml
node build-presets.mjs --check  # 校验生成结果是否最新（CI/发版前）
node scripts/sync-mcp.mjs       # 比对单一事实源与 ~/ddj/.mcp.json（只读；--write 可重写）
ELECTRON_RUN_AS_NODE=1 "/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness" scripts/sync-baseline.mjs  # DSH 升级后刷新基线
```

- 升级 DSH 后：`sync-baseline` → `build-presets` → 装 bundle → 重启应用 → 新建会话验证；
- 环境变量：`DDJ_ROOT`（默认 `~/ddj`）控制技能目录与 MCP 路径；
- 生成器已把 4 份重复的插件表收敛为一份基线 + 4 个 persona，避免“升级后 4 份同时残留旧插件行”。

## 安装 / 更新

通过 DSH Plugin Manager 的 `install_bundle`（target 为本目录）安装/更新；
更新已安装版本时先 `remove_bundle` 再 `install_bundle`。不要手工写 profile 的
`package.json` 或 `cordis.patch.yml`。

检查：

```text
plugin_manager list_plugins        # include:preset-ddj-biomed → enabled=true, fiberPhase=active
```

## 回滚

- 恢复默认：Settings → General → Agent preset 选 `standard`（写入 `selectedDefault: standard`）。
- 停用：Plugin Manager 禁用/移除 `@local/dsh-ddj-biomed`。
- 彻底移除：`remove_bundle @local/dsh-ddj-biomed`，重启应用。

## 运维注意
- MCP 进程：每个使用中的会话各起一套（主预设 8、角色预设 3）；4 个 preset 不再同时全量注入。

- MCP 以 `failOnStartupError: false` 挂载：单服务器异常不阻断会话，但工具会缺席；
  先运行 `ddj mcp-check`。
- 每次重装会新增一组 MCP 子进程；旧修订版在仍有会话持有时不会立即释放。
  重启应用后只保留当前修订版的一组（7 个）进程。
- 密钥由 `~/ddj/load_keys.sh` 在子进程内加载，不写入本目录或对话。
- `~/ddj/skills` 技能较多，会增大系统提示；不需要时删去 `customSkillDirs` 并重装。


## 研究角色预设（1.0.3 起，1.0.6 修复挂载审计）

除 `ddj-biomed`（通用研究）外，本 bundle 还声明 3 个共享同一工具/技能/MCP 的角色预设：

| preset id | 名称 | 用途 |
|---|---|---|
| `ddj-reviewer` | 叮咚鸡 · 审稿人 | 模拟同行评审：重大/次要问题、位置/依据/影响/建议；默认不改稿 |
| `ddj-editor` | 叮咚鸡 · 学术编辑 | 结构、语言、术语与论证一致性；区分润色与实质修改 |
| `ddj-methods` | 叮咚鸡 · 方法学审阅 | 设计—分析匹配、混杂、缺失值、多重比较、可重复性 |

在对话侧的 Agent preset 选择器中可见；角色不扩大权限、不更改项目作用域。


## 修复：装载后新会话/模型请求失败（1.0.6）

现象：桌面端安装本 bundle 后，新建ddj-biomed 会话直接失败，界面提示
`新建会话失败：agent-preset/invalid: tool-subagent-list-agents (@deepseek-ai/dsh-tool-subagent-control/list-agents): never started`，
看起来像“模型请求失败”。

根因：DSH 0.2.x 的 delegation 组插件 id 已变更，旧 preset 仍携带
`tool-subagent-list-agents` 行（指向不存在的子插件路径）→ preset 激活审计失败 → 新会话无法创建。

修复：
- 四个 preset 统一删除 `tool-subagent-list-agents` 行，delegation 组与当前 standard preset 对齐；
- `tool-subagent` 配置改用新版字段 `modelSelection` + `modelDiscovery`；
- `llm-deepseek` 覆盖改为正确的宿主插件名 `@deepseek-ai/dsh-llm-deepseek-api-key`，
  只保留上下文/超时覆盖，不再覆盖模型目录与 retryPolicy（旧字段在新版会被跳过）。

验证：用 `dsh web --patch cordis.patch.yml`（含 ddj-biomed 默认 preset）实测新建会话成功，
发送“1+1”得到模型回复 `2`；`--dump-config` 无 name mismatch 警告。
