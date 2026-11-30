# 上游来源与本地改动

本目录是第三方技能的本地安装副本。安装者：叮咚鸡套件维护（2026-11-25）。

## 来源

| 项目 | 值 |
| --- | --- |
| 仓库 | https://github.com/blader/humanizer |
| 版本 | v4.0.0（2026-11-10 发布），`git describe` = `v4.0.0-8-ga32f244` |
| Commit | `a32f24407364c74c812b43c15926d638bee1e072`（2026-11-19T18:53:14Z） |
| License | MIT，Copyright (c) 2025 Siqi Chen（见 `LICENSE`，未改动） |
| 目录体积 | 约 76 KB（含 README/CHANGELOG），SKILL.md 约 34 KB |
| 依赖 | 无。纯提示词；`scripts/` 内脚本仅用 Python 标准库（`json`、`re`、`pathlib`），不联网、不需要 API key |

## 保留的上游文件（逐字节未改动）

- `LICENSE`
- `README.md`（含 26 条模式对照表与原始 before/after 示例）
- `CHANGELOG.md`
- `scripts/validate-package.py`

## 本地改动

1. `SKILL.md` frontmatter：`description` 由上游的 `description: |` 多行块改为单行中文描述（DSH 一层扫描要求 description 一行，且需要「润色 / 去AI味 / 人性化改写」触发词）。补记 `metadata.upstream` / `commit` / `localized` 三个溯源字段。`name: humanizer`、`license: MIT`、`metadata.version: "4.0.0"` 保持上游原值。
2. `SKILL.md` 正文：英文行为规则**全部逐字保留**（未翻译、未删减），只在文件末尾追加 `## G. 中文稿本地增补` 一节，补充中文 AI 味对应形式与学术稿硬约束，并明确该节为本地内容。合并上游新版本时，可丢弃该节后直接覆盖正文其余部分。
3. 新增 `scripts/check_skill_md.py`：检查本站需要的前置元数据契约（name 与目录同名、单行 description、触发词、version、license、commit），以及上游的模式编号 1..N 连续性和 `§N` 交叉引用有效性。仅用标准库，退出码 1 表示有问题。

## 未安装的上游内容及原因

上游 `scripts/validate-package.py` 校验的是 Claude/Cursor 插件打包布局（`.claude-plugin/`、`.cursor-plugin/`、README 模式表、块状标量 description），这些文件不属于 DSH 技能布局，因此未安装，该脚本在本目录内无法通过。上游其余文件（`AGENTS.md`、`agents/openai.yaml`、`package.json`、`.github/`）均为其他宿主的接入清单，与本技能行为无关，未安装。

## 升级方式

```bash
git clone --depth 1 https://github.com/blader/humanizer /tmp/humanizer-upstream
# 比对新 SKILL.md 正文，保留本目录 frontmatter 与 §G，其余覆盖
```
