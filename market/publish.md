# 发布模板（npm registry / DSH 官方市场）

> 当前状态：**只做了本地市场包与守卫校验，没有真正发布**。
> 上架 npm 需要你在自己的账号/CI 里执行下面的命令；上架 DSH 官方市场需要官方账号与审核。

## 1) 发布前检查清单

```bash
cd ~/ddj
node market/pack.mjs                # 生成 4 个包 + market.json，并跑守卫（必须 VERIFY OK）
node market/verify.mjs              # 单独复跑（应为 0 ❌）
shasum -a 256 market/packages/*.tgz # 与 market.json 的 sha256 对得上
```

包名现状（都是本地作用域，发布前需改成你自己的 npm scope）：

| 本地名 | 建议 npm 名 | 备注 |
| --- | --- | --- |
| `@local/dsh-ddj-workbench` | `@<scope>/dsh-ddj-workbench` | 需把 `package.json` 的 `name` 与 `private` 改掉 |
| `@local/dsh-ddj-biomed` | `@<scope>/dsh-ddj-biomed` | 同上 |
| `ddj-skills`（tar） | 不进 npm（技能包走市场 tarball） | 如需 npm 化，另建仓库 |
| `ddj-tools`（tar） | 不进 npm | 含控制面与 CLI，体积大，建议走 Release 附件 |

`private: true` 的包 `npm publish` 会被拒绝；发布前改成 `"private": false`（或删掉该字段）。

## 2) 发布到自己的 npm registry

```bash
# 凭据只从环境变量取，不要写进任何文件
export NPM_TOKEN=...                      # 你的 registry token（CI 里用 secret）
export REGISTRY=https://registry.npmjs.org # 或私有 registry 地址

# 登录（两种方式任选）
npm config set //$(echo "$REGISTRY" | sed 's|https\?://||')/:_authToken "$NPM_TOKEN"
# 或写 ~/.npmrc：//registry.npmjs.org/:_authToken=${NPM_TOKEN}   ← 用变量引用，不要写明文

# 发布（在插件目录里执行；先把 version 提到目标版本）
cd plugins/dsh-ddj-workbench && npm publish --registry "$REGISTRY" --access public
cd ../dsh-ddj-biomed        && npm publish --registry "$REGISTRY" --access public
```

注意：
- `biomed` 发布前**必须**确认包里的 `cordis.patch.yml` 是 portable 版（`market/pack.mjs` 的 staging 保证这一点；
  若从源目录直接 `npm publish` 会带出本机绝对路径）。
- 不建议把 `ddj-tools`（含 `biomed_bus/` 控制面）发布到公共 npm：它面向本机运行，更适合作为 GitHub Release 附件。
- 发布后回来更新 `~/ddj/market/market.json` 的 `install.npm` 字段为真实包名/版本。

## 3) 上架 DSH 官方市场

- 需要**官方 DSH 市场账号与审核流程**（提交包、元数据、截图、权限声明；审核通过后用户可一键安装）。
- 本任务**未执行**：没有官方账号/未提交审核。当前交付物是「本地市场目录 + npm 发布模板」。
- 提交材料建议：4 个 tarball + `market.json` + 本目录 README（含安装/卸载/依赖）+ 一份权限说明
  （工作台会读写 `~/ddj`、通过回环控制面 `127.0.0.1:19999` 访问项目数据；biomed preset 会注册 MCP 服务器）。

## 4) 版本策略

- **插件包**跟语义化版本：`workbench 0.7.0`（UI 大改）、`biomed 1.2.0`（新增能力/兜底）。
  破坏性变更（preset 结构、必需 env、面板契约）→ **主版本或次版本**提升，并在 CHANGELOG 写明。
- **skills/tools** 用日期或语义版本（当前 `1.0.0`）；技能内容小改 → patch，新增技能/工具 → minor。
- 每次发布都重跑 `pack.mjs`，让 `market.json` 的 `sha256` 与 `generatedAt` 更新；**不要手改 sha256**。

## 5) 回滚

```bash
# 插件：装回上一个版本的 tarball（保留在 market/packages/ 里即可）
dsh plugin --profile web remove @local/dsh-ddj-workbench
dsh plugin --profile web add file:/absolute/path/dsh-ddj-workbench-<previous>.tgz

# npm 侧：npm deprecate 标记问题版本，必要时 npm unpublish（24h 内且无依赖才允许）
npm deprecate "@<scope>/dsh-ddj-workbench@<bad>" "使用 <good> 版本"
```

建议把每次发布的 4 个 tarball 与 `market.json` 一起归档（例如 `market/packages/<date>/`），回滚时可直接取用。
