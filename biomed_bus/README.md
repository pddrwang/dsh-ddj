# 叮咚鸡本地后端

这是研究控制面，不是模型服务或加密密钥保险库。服务默认仅绑定 127.0.0.1:19999。

## 运行代码与资产

| 路径 | 职责 |
| --- | --- |
| dashboard_server.py | 入口：配置装配、后台守护线程（余额/会话重验）、`main()`；业务已拆到 `ddj_*.py` |
| ddj_http.py | HTTP 处理器：按域子处理器 + 派发循环（GET 45 / POST 41 分支） |
| ddj_selfcheck.py | 自检引擎、环境体检（MCP/R/Python/绘图栈）、项目深扫与进度、HTML/API 视图 |
| ddj_pipeline.py | 管线控制面：场景模板/匹配、创建/推进（验收门）/回退/重开/重置/清除、步骤增删改排 |
| ddj_kb.py | 两级知识库：条目/索引/摘要、项目资料库、RIS 查找/解析/摄取 |
| ddj_vision.py | 图片与多模态审计（PIL 启发式 + 本地 Ollama + 线上 zhipu + 智能体能力路由） |
| ddj_conclusions.py / ddj_research.py / ddj_ideas.py | 结论库 / 科研对象（SQLite+outbox） / 想法树 |
| ddj_handoff.py / ddj_schedule.py / ddj_exttools.py | 交接班与偏好 / 计划日程 / 扩展工具注册 |
| ddj_audit.py / ddj_store.py | 审计链（指纹/门槛/PRISMA）/ 项目持久化（事件链、runs、管线存取） |
| ddj_runs.py / ddj_citations.py / ddj_stats.py / ddj_content.py | 运行任务执行 / 引用核验视图 / 统计报告 / 文献与 API 视图 |
| ddj_state.py / ddj_common.py / ddj_security.py / ddj_agent.py | 运行时状态与请求上下文 / 路径·锁·原子写 / 安全策略装载 / agent 适配器装载 |
| security_policy.py | 凭据读取状态、已知凭据与敏感字段脱敏、浏览器来源和 Host 检查 |
| agent_execution.py | 显式输入合同、受控智能体任务、候选结论输出校验 |
| ddj_radiomics.py / radiomics_worker.py | 多模态 MRI 影像组学模式：病例/掩膜清单、本地 PyRadiomics 特征提取；原始影像不离开本机 |
| tests/ | 使用临时项目和合成凭据的回归测试 |
| BiomedBus、BiomedBus.app、BiomedBus.swift、gen_icon.py | 本机启动器及资源工具，保留，不视为可删除旧版 |

外部配置在 ~/ddj/api_keys.json，项目数据在各工作区工程文件目录。不要把真实配置复制进此源码目录、测试或报告。

模块依赖自底向上、无环：`ddj_common → ddj_security/ddj_agent → ddj_state → ddj_store → ddj_audit →
ddj_vision/kb/stats/content → ddj_research → conclusions/ideas/runs/citations/schedule → ddj_handoff →
ddj_pipeline → ddj_exttools/selfcheck → ddj_http → dashboard_server`。共享可变对象（`STATE`/`ACTIVITY_LOG`）
只做就地修改；需要重新赋值的状态（`CONTEXT_PATH`/`SESSION_VALID`/`STARTUP_*`）走 `ddj_state` 模块属性。
路径可用 `DDJ_BUS_DIR` / `DDJ_KEY_STORE` / `DDJ_SESSION_TOKEN` / `DDJ_KB_ROOT` / `DDJ_PREFERENCES` 覆盖（便于测试隔离）。

## 检查

在此目录运行：

```sh
python3.12 -m unittest discover -s tests -p 'test_*.py'
python3.12 -m py_compile dashboard_server.py security_policy.py agent_execution.py
```

测试不证明真实模型、第三方数据库和所有科研方案均可用。审计范围与待办见 [安全与真实性审计](SECURITY_AUDIT.md)。

## 维护边界

- 新的安全处理放入 security_policy.py，避免各响应端点单独实现不一致的脱敏。
- API JSON 与 HTML 输出通过响应边界处理；事件与运行记录分别在持久化前处理。应用层脱敏不扫描所有任意项目文件或第三方日志。
- 密钥仍以本地配置文件形式保存；0600 权限不是加密，也不能阻挡同一账户下的其他程序。
- 来源检查用于拒绝不可信网页与非本机 Host，不是本机进程身份认证。
- 后端状态转换执行验收；智能体提示与宿主 hook 是不同层次的约束，不能混同。
- 业务已按域拆成 `ddj_*.py` 模块（入口仅保留装配与守护线程）；新增端点走 `ddj_http.py` 的域子处理器，新增业务优先落到对应域模块。
- 不要为部署强制终止正在执行的任务。服务需重启才能加载 Python 修改；扩展需重新加载窗口。

## 多模态 MRI 影像组学

- 立项页开启影像组学模式后，会建立 `radiomics_mri` 专用管线并切换为独立影像组学工作区。
- 七个影像通道：`T1`、`T1CE`、`T2`、`FLAIR`、`DWI`、`ADC`、`DCE`。
- 图像目录：`原始数据/imaging/MRI/<序列>/<病例>.nii.gz`。
- 掩膜目录：`原始数据/imaging/masks/<序列>/<病例>.nii.gz`，也支持 `<病例>__<序列>.nii.gz`。
- 临床标签：`原始数据/imaging/clinical/labels.csv`，至少包含 `case_id`。
- 本地运行环境：`~/ddj/venvs/radiomics/bin/python`，依赖 pydicom、nibabel、SimpleITK、PyRadiomics。
- 输出：`结果文件/data/radiomics_features.csv`；特征配置与任务清单位于 `工程文件/radiomics/`。
- DICOM 序列可在本地自动转换为临时 NIfTI 后提取特征；DICOM-SEG/RTSTRUCT 自动解析仍待后续版本。原始影像不会上传线上模型。

## 移动端（2026-11-25 起统一走 DSH Remote）

- 手机/平板访问 **只走 `ds-harness-remote`（P2P 远程）**：配对后远端看到的就是本机桌面会话与完整工作台。
- 旧的局域网门户（`ddj_mobile_web.py`，端口 19998/配对码/项目密钥）与 QQ/SnowLuma 桥接（`ddj_mobile.py`、`~/ddj/qq-bridge`）
  已于 2026-11-25 **整体移除**，归档在 `~/ddj/archive/legacy-mobile-qq-20261125/`。
- `/api/mobile/*` 路由已删除；控制器里对应的能力条目改为 `mobile_via_remote`。
- 手机端文件/出图走 Remote 的文件面板；`dsh-ddj-go` 精简面板与 `/api/go/*` 接口已于 2026-11-25 退役（归档 `archive/retired-ddj-go-20261125/`）。
