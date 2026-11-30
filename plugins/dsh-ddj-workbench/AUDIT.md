# 叮咚鸡前端 ↔ 后端 / 项目目录 对接审计
生成时间：2026/11/30 16:20:25（工作台 0.5.x）
## 1. 三层前端调用的接口面
### 左侧栏全局
- 后端接口（0）：（本层直接复用其他层）

### 中部对话条
- 后端接口（16）：/api/pipeline/status、/api/set-context、/api/audit/citations、/api/status、/api/health、/api/questions、/api/v1/research/objects、/api/v1/research/schedule、/api/conclusions、/api/workspace-resolve、/api/runs、/api/audit/conclusions、/api/audit/figures、/api/project/audit、/api/remote/status、/api/v1/research/schedule/preview
- Host 路由：/ddj-host/workspace-resolve、/ddj-host/remote/status

### 右侧栏项目库
- 后端接口（0）：（本层直接复用其他层）

## 2. 静态交叉核对（前端调用 vs 后端/Host 路由表）
- 后端接口：✅ 全部可对应
- Host 路由：✅ 全部可对应

## 3. 后端实时 GET 健康

| 接口 | 用途 | HTTP | 结果 |
|---|---|---|---|
| `/api/status` | 后端总状态 | 200 | ✅ |
| `/api/pipeline/status` | 管线状态 | 200 | ✅ |
| `/api/pipeline/scenarios` | 场景模板 | 200 | ✅ |
| `/api/pipeline/completion` | 验收缺口 | 200 | ✅ |
| `/api/questions` | 问题清单 | 200 | ✅ |
| `/api/v1/research/objects` | 科研对象 | 200 | ✅ |
| `/api/v1/research/plans` | 研究计划 | 200 | ✅ |
| `/api/v1/research/schedule` | 调度状态 | 200 | ✅ |
| `/api/conclusions` | 结论库 | 200 | ✅ |
| `/api/audit/conclusions` | 结论审计 | 200 | ✅ |
| `/api/runs` | 受控运行 | 200 | ✅ |
| `/api/audit/citations` | 引用核验 | 200 | ✅ |
| `/api/audit/figures` | 图片审计 | 200 | ✅ |
| `/api/literature/list` | 文献 | 200 | ✅ |
| `/api/kb` | 知识库摘要 | 200 | ✅ |
| `/api/kb/project` | 项目知识库 | 200 | ✅ |
| `/api/handoff` | 交接班 | 200 | ✅ |
| `/api/plot/list` | 绘图样例 | 200 | ✅ |
| `/api/plot/figures` | 图库 | 200 | ✅ |
| `/api/radiomics/status` | 影像组学 | 200 | ✅ |
| `/api/preferences` | 偏好 | 200 | ✅ |
| `/api/apis` | API 清单 | 200 | ✅ |
| `/api/keys` | 凭据键名 | 200 | ✅ |
| `/api/ext-tools` | 扩展工具 | 200 | ✅ |
| `/api/inventory` | 能力/凭据聚合 | 200 | ✅ |
| `/api/modules` | A-E 模块 | 200 | ✅ |
| `/api/state` | 项目状态 | 200 | ✅ |
| `/api/activity-log?limit=5` | 活动日志 | 200 | ✅ |

## 4. Host 路由与项目目录

| Host 路由 | 结果 |
|---|---|
| `/ddj-host/health`（Host 桥） | ✅ |
| `/ddj-host/global/skills`（技能目录） | ✅ |
| `/ddj-host/authors`（全局作者库） | ✅ |
| `/ddj-host/fs/list?path=`（项目根） | ✅ |

| 项目目录（必需） | 可读 |
|---|---|
| `手稿文书` | ✅ |
| `结果文件/manuscript` | ✅ |
| `结果文件/figures` | ✅ |
| `工程文件` | ✅ |
| `工程文件/kb` | ✅ |
| `工程文件/.ddj` | ✅ |
| `原始数据` | ✅ |

> `结果文件/literature` 为推荐目录但不存在：文献模块已改为经 `/api/kb/project` 的 `searchLogs/risFiles` 读取，不依赖该目录，故不计为失败。

## 5. 结论
- 静态接口对应：全部通过。
- 后端实时 GET：全部正常；Host 路由/目录：全部正常。
- 说明：POST 写接口未在审计中执行（会改变项目状态），只做静态路由核对；项目数据未经授权不改动。
