/**
 * 叮咚鸡插件三层信息架构（源码片段）：
 *  - 左侧栏主面板：全局控制（设置 / 全局知识库 / 技能 MCP / API 库 / 后端管理）
 *  - 对话区会话视图：研究闭环、管线进度、人格预设（conversation.view）
 *  - 可展开右侧栏：项目内库（仪表盘 / 结论库 / 文献库 / 图表库 / 手稿库 / 项目知识库）
 */

const RAIL_STORAGE_KEY = 'dsh-ddj-workbench.rail-collapsed'
const RB_ID_PREFIX = '@local/dsh-ddj-workbench/rightbar-'

const runtime = { openChat: () => {}, openMain: () => {}, openTab: () => {}, openFilePreview: () => { throw new Error('右侧栏预览服务尚未就绪') } }

const GLOBAL_MODULES = [
  ['settings', '⚙️', '设置', '偏好与工作区'],
  ['kb', '🌐', '全局知识库', '只读浏览与检索'],
  ['skills', '🧩', '技能 / MCP', '技能库与连接器'],
  ['backend', '🩺', '运行环境', '健康、凭据、备份与自检'],
]

const PROJECT_TABS = [
  { key: 'dashboard', kind: 'ddj-dashboard', label: '仪表盘', hint: '闭环驾驶舱与项目控制', description: '科学问题 · 计划管线 · 结论成果 · 后续再研究' },
  { key: 'conclusions', kind: 'ddj-conclusions', label: '结论库', hint: '结论、证据与受控运行', description: '结论证据链、运行队列与审计' },
  { key: 'literature', kind: 'ddj-literature', label: '文献库', hint: '文献、检索与引用核验', description: '文献表、检索日志与跨库核验' },
  { key: 'figures', kind: 'ddj-figures', label: '图表库', hint: '绘图、图库与图片审计', description: '科研绘图、历史图库与一致性审计' },
  { key: 'manuscript', kind: 'ddj-manuscript', label: '手稿库', hint: '手稿文件、作者库与署名', description: '手稿浏览、DOCX 预览与作者库' },
  { key: 'kb', kind: 'ddj-project-kb', label: '项目知识库', hint: '项目库、交接班与索引', description: '项目知识条目、交接班与研究结论索引' },
]

const shellStyles = `
  .ddj-cv { min-height: 100%; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-size: 13px; }
  .ddj-cv-shell { max-width: 880px; margin: 0 auto; padding: 24px 24px 56px; display: flex; flex-direction: column; gap: 14px; }
  .ddj-cv-top { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
  .ddj-cv-title { font-size: 20px; font-weight: 650; }
  .ddj-cv-sub { color: var(--dsw-alias-label-secondary); font-size: 12px; }
  .ddj-cv-stages { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; }
  .ddj-cv-stage { text-align: left; font: inherit; color: inherit; cursor: pointer; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); }
  .ddj-cv-stage[data-recommended="true"] { border-color: var(--dsw-alias-brand-primary); }
  .ddj-cv-stage b { display: block; font-size: 13px; }
  .ddj-cv-stage small { color: var(--dsw-alias-label-secondary); }
  .ddj-cv-bar { height: 6px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2); overflow: hidden; margin: 8px 0; }
  .ddj-cv-bar > i { display: block; height: 100%; background: var(--dsw-alias-brand-primary); }
  .ddj-cv-presets { display: flex; flex-wrap: wrap; gap: 6px; }
  .ddj-cv-card { background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; padding: 14px 16px; }
  .ddj-cv-card h3 { margin: 0 0 8px; font-size: 14px; }
  .ddj-cv-actions { display: flex; flex-wrap: wrap; gap: 8px; }
  @media (max-width: 760px) { .ddj-cv-shell { padding: 14px 12px 40px; } }
  /* 中部长条：标题栏 chip + 对话区上方可调尺寸面板 */
  .ddj-pulse-wrap { position: relative; display: inline-flex; }
  .ddj-pulse-bar { display: inline-flex; align-items: center; gap: 7px; max-width: 340px; padding: 4px 10px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 999px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; cursor: pointer; transition: border-color .15s ease, background-color .15s ease; }
  .ddj-pulse-bar:hover { border-color: var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2); }
  .ddj-pulse-bar[aria-expanded="true"] { border-color: var(--dsw-alias-label-primary); }
  .ddj-pulse-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--dsw-alias-state-idle-primary); flex: none; }
  .ddj-pulse-dot[data-state="active"] { background: var(--dsw-alias-state-success-primary); animation: ddj-pulse-breathe 2.4s ease-in-out infinite; }
  .ddj-pulse-dot[data-state="error"] { background: var(--dsw-alias-state-error-primary); }
  .ddj-pulse-name { font-weight: 650; }
  .ddj-pulse-text { color: var(--dsw-alias-label-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ddj-pulse-mini { display: inline-flex; align-items: center; gap: 2px; width: 38px; flex: none; }
  .ddj-pulse-mini > i { display: block; flex: 1; height: 3px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2); transition: background-color .25s ease; }
  .ddj-pulse-mini > i[data-state="done"] { background: var(--dsw-alias-state-success-primary); }
  .ddj-pulse-mini > i[data-state="next"] { background: var(--dsw-alias-label-primary); animation: ddj-pulse-breathe 2.4s ease-in-out infinite; }
  .ddj-pulse-caret { color: var(--dsw-alias-label-secondary); font-size: 10px; }
  .ddj-pulse-float { display: block; }
  .ddj-pulse-dock { width: 100%; }
  .ddj-pulse-panel { display: flex; flex-direction: column; gap: 8px; box-sizing: border-box; width: min(600px, 90vw); height: 380px; min-width: 300px; min-height: 170px; max-width: 92vw; max-height: 72vh; padding: 12px 14px; overflow: auto; resize: both; border: 1px solid var(--dsw-alias-border-l2); border-radius: 12px; background: var(--dsw-alias-bg-overlay); box-shadow: 0 16px 44px rgba(0, 0, 0, .32); animation: ddj-pop-in .16s ease-out both; }
  .ddj-pulse-panel[data-mode="flow"] { width: 100%; height: auto; min-height: 0; max-height: 46vh; resize: vertical; margin-bottom: 10px; }
  .ddj-pulse-grip { display: none; }
  .ddj-pulse-panel-head { display: flex; align-items: baseline; gap: 8px; margin-bottom: 2px; }
  .ddj-pulse-panel-head b { font-size: 14px; }
  .ddj-pulse-panel-sub { color: var(--dsw-alias-label-secondary); font-size: 11px; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ddj-pulse-icon { border: 0; background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; cursor: pointer; padding: 2px 6px; border-radius: 6px; }
  .ddj-pulse-icon:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
  .ddj-pulse-body { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
  .ddj-pulse-main { min-width: 0; }
  .ddj-pulse-progress { padding: 2px 0; }
  .ddj-pulse-progress-top { display: flex; justify-content: space-between; gap: 8px; font-size: 12px; margin-bottom: 6px; }
  .ddj-pulse-progress-top em { color: var(--dsw-alias-label-secondary); font-style: normal; font-size: 11px; }
  .ddj-pulse-track { height: 5px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2); overflow: hidden; }
  .ddj-pulse-track > i { display: block; height: 100%; background: var(--dsw-alias-label-primary); transition: width .45s ease; }
  .ddj-pulse-chips { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 8px; }
  .ddj-pulse-pipeline { min-width: 0; }
  .ddj-pulse-section-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 5px; }
  .ddj-pulse-section-title { color: var(--dsw-alias-label-secondary); font-size: 11px; margin-bottom: 0; }
  .ddj-pulse-section-toggle { border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-secondary); font: inherit; font-size: 10px; padding: 1px 8px; border-radius: 999px; cursor: pointer; transition: border-color .15s ease, color .15s ease; }
  .ddj-pulse-section-toggle:hover { border-color: var(--dsw-alias-border-l2); color: var(--dsw-alias-label-primary); }
  .ddj-pulse-steps { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0; list-style: none; }
  .ddj-pulse-steps li { display: flex; align-items: flex-start; gap: 8px; padding: 5px 8px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); }
  .ddj-pulse-steps li[data-status="current"], .ddj-pulse-steps li[data-status="active"] { border-color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-2); }
  .ddj-pulse-step-mark { width: 16px; flex: none; text-align: center; color: var(--dsw-alias-label-secondary); }
  .ddj-pulse-steps li[data-status="done"] .ddj-pulse-step-mark { color: var(--dsw-alias-state-success-primary); }
  .ddj-pulse-steps li[data-status="current"] .ddj-pulse-step-mark, .ddj-pulse-steps li[data-status="active"] .ddj-pulse-step-mark { color: var(--dsw-alias-label-primary); }
  .ddj-pulse-step-copy { min-width: 0; }
  .ddj-pulse-step-copy b { display: block; font-size: 12px; font-weight: 550; }
  .ddj-pulse-step-copy small { color: var(--dsw-alias-label-secondary); font-size: 10px; }
  .ddj-pulse-note { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 11px; }
  .ddj-pulse-side { display: none; }

  .ddj-pulse-presets { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; }
  .ddj-pulse-presets-label { color: var(--dsw-alias-label-secondary); font-size: 11px; margin-right: 2px; }
  .ddj-pulse-actions { display: flex; flex-wrap: wrap; gap: 7px; }
  @media (max-width: 820px) {
    .ddj-pulse-panel { width: 92vw; height: 320px; }
    .ddj-pulse-body { grid-template-columns: 1fr; }
    .ddj-pulse-side { padding-left: 0; border-left: 0; border-top: 1px dashed var(--dsw-alias-border-l1); padding-top: 8px; }
  }

  /* 科学问题待办 */
  .ddj-todo-card { display: flex; flex-direction: column; gap: 8px; }
  .ddj-todo-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .ddj-todo-head b { font-size: 12px; }
  .ddj-todo-head small { display: block; color: var(--dsw-alias-label-secondary); font-size: 10px; }
  .ddj-todo-list { display: flex; flex-direction: column; gap: 5px; margin: 0; padding: 0; list-style: none; }
  .ddj-todo-item { display: flex; align-items: flex-start; gap: 8px; padding: 6px 8px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); }
  .ddj-todo-item[data-status="agreed"], .ddj-todo-item[data-status="resolved"] { border-color: var(--dsw-alias-state-success-primary); }
  .ddj-todo-item[data-status="discussing"] { border-color: var(--dsw-alias-state-warn-primary); }
  .ddj-todo-mark { width: 16px; flex: none; text-align: center; color: var(--dsw-alias-label-secondary); }
  .ddj-todo-item[data-status="agreed"] .ddj-todo-mark, .ddj-todo-item[data-status="resolved"] .ddj-todo-mark { color: var(--dsw-alias-state-success-primary); }
  .ddj-todo-item[data-status="discussing"] .ddj-todo-mark { color: var(--dsw-alias-state-warn-primary); }
  .ddj-todo-copy { min-width: 0; }
  .ddj-todo-copy b { display: block; font-size: 12px; font-weight: 550; }
  .ddj-todo-copy small { color: var(--dsw-alias-label-secondary); font-size: 10px; }
  .ddj-todo-note { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 10px; }

  /* 仪表盘驾驶舱 */
  .ddj-dash { display: flex; flex-direction: column; gap: 10px; }
  .ddj-dash-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
  .ddj-dash-title b { display: block; font-size: 14px; }
  .ddj-dash-title small { color: var(--dsw-alias-label-secondary); font-size: 10px; }
  .ddj-dash-muted { color: var(--dsw-alias-label-secondary); font-size: 10px; }
  .ddj-dash-loop { position: relative; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; }
  .ddj-dash-loop::before { position: absolute; top: 12px; right: 12%; left: 12%; height: 2px; border-radius: 999px; background: var(--dsw-alias-border-l1); content: ''; }
  .ddj-dash-node { position: relative; z-index: 1; display: flex; flex-direction: column; align-items: center; gap: 2px; min-width: 0; padding: 0 2px 4px; border: 0; border-radius: 8px; background: transparent; color: inherit; font: inherit; text-align: center; cursor: pointer; }
  .ddj-dash-node-dot { display: grid; place-items: center; width: 24px; height: 24px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 50%; background: var(--dsw-alias-bg-layer-1); font-size: 11px; line-height: 1; transition: border-color .15s ease, box-shadow .15s ease; }
  .ddj-dash-node:hover .ddj-dash-node-dot { border-color: var(--dsw-alias-border-l2); }
  .ddj-dash-node[data-done="true"] .ddj-dash-node-dot { border-color: var(--dsw-alias-state-success-primary); color: var(--dsw-alias-state-success-primary); }
  .ddj-dash-node[data-active="true"] .ddj-dash-node-dot { border-color: var(--dsw-alias-label-primary); box-shadow: 0 0 0 3px color-mix(in srgb, var(--dsw-alias-label-primary) 16%, transparent); animation: ddj-pulse-breathe 2.6s ease-in-out infinite; }
  .ddj-dash-node-num { max-width: 100%; overflow: hidden; font-size: 13px; font-weight: 650; line-height: 1.15; text-overflow: ellipsis; white-space: nowrap; }
  .ddj-dash-live { display: inline-flex; align-items: center; gap: 4px; padding: 1px 7px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 999px; color: var(--dsw-alias-label-secondary); font-size: 9px; white-space: nowrap; }
  .ddj-dash-live > i { width: 5px; height: 5px; border-radius: 50%; background: var(--dsw-alias-state-success-primary); animation: ddj-pulse-breathe 2.4s ease-in-out infinite; }
  .ddj-dash-live[data-connection="down"] { color: var(--dsw-alias-state-error-primary); border-color: var(--dsw-alias-state-error-primary); }
  .ddj-dash-live[data-connection="down"] > i { background: var(--dsw-alias-state-error-primary); animation: ddj-pulse-breathe 1.2s ease-in-out infinite; }
  .ddj-dash-node-title { max-width: 100%; overflow: hidden; color: var(--dsw-alias-label-primary); font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }
  .ddj-dash-node-sub { max-width: 100%; overflow: hidden; color: var(--dsw-alias-label-secondary); font-size: 8px; text-overflow: ellipsis; white-space: nowrap; }
  .ddj-dash-card { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); }
  .ddj-dash-card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .ddj-dash-card-head b { font-size: 12px; }
  .ddj-dash-pipeline { display: flex; align-items: center; gap: 12px; }
  .ddj-dash-ring { position: relative; display: grid; place-items: center; width: 54px; height: 54px; flex: none; border-radius: 50%; background: conic-gradient(var(--dsw-alias-label-primary) calc(var(--ddj-dash-p) * 1%), var(--dsw-alias-bg-layer-2) 0); transition: background .4s ease; }
  .ddj-dash-ring::before { position: absolute; inset: 5px; border-radius: 50%; background: var(--dsw-alias-bg-layer-1); content: ''; }
  .ddj-dash-ring span { position: relative; font-size: 11px; font-weight: 650; color: var(--dsw-alias-label-primary); }
  .ddj-dash-pipeline-copy { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 3px; }
  .ddj-dash-pipeline-copy b { font-size: 12px; }
  .ddj-dash-pipeline-copy small { color: var(--dsw-alias-label-secondary); font-size: 9px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ddj-dash-track { height: 4px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2); overflow: hidden; margin-top: 2px; }
  .ddj-dash-track > i { display: block; height: 100%; background: var(--dsw-alias-label-primary); transition: width .45s ease; }
  .ddj-dash-next { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; }
  .ddj-dash-todo { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0; list-style: none; }
  .ddj-dash-todo li { display: flex; align-items: flex-start; gap: 7px; padding: 5px 7px; border-radius: 7px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2); }
  .ddj-dash-todo-mark { width: 14px; flex: none; text-align: center; color: var(--dsw-alias-label-secondary); }
  .ddj-dash-todo-mark[data-tone="ok"] { color: var(--dsw-alias-state-success-primary); }
  .ddj-dash-todo-mark[data-tone="warn"] { color: var(--dsw-alias-state-warn-primary); }
  .ddj-dash-todo-copy { min-width: 0; }
  .ddj-dash-todo-copy b { display: block; font-size: 11px; font-weight: 550; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ddj-dash-todo-copy small { color: var(--dsw-alias-label-secondary); font-size: 9px; }
  .ddj-dash-foot { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 9px; }
  .ddj-dash-status { display: flex; flex-wrap: wrap; gap: 6px; }
  .ddj-dash-status-item { display: inline-flex; align-items: center; gap: 5px; padding: 3px 8px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); font-size: 10px; color: var(--dsw-alias-label-secondary); }
  .ddj-dash-status-item em { font-style: normal; color: var(--dsw-alias-label-primary); }
  .ddj-dash-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-state-idle-primary); }
  .ddj-dash-dot[data-tone="ok"] { background: var(--dsw-alias-state-success-primary); }
  .ddj-dash-dot[data-tone="warn"] { background: var(--dsw-alias-state-warn-primary); }
  .ddj-dash-actions { display: flex; flex-wrap: wrap; gap: 6px; }

  .ddj-dash-head-actions { display: flex; gap: 2px; }
  .ddj-dash-warn { color: var(--dsw-alias-state-warn-primary); }
  .ddj-dash-card-critical { border-color: var(--dsw-alias-state-warn-primary); box-shadow: inset 3px 0 0 var(--dsw-alias-state-warn-primary); }
  .ddj-intake-list { display: flex; flex-direction: column; gap: 4px; margin: 6px 0 0; padding: 0; list-style: none; }
  .ddj-intake-list li { display: flex; align-items: flex-start; gap: 6px; padding: 5px 7px; border-radius: 7px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2); }
  .ddj-intake-list li[data-level="critical"] { border-color: var(--dsw-alias-state-warn-primary); }
  .ddj-intake-icon { flex: none; font-size: 11px; line-height: 1.5; }
  .ddj-intake-copy { min-width: 0; display: flex; flex-direction: column; gap: 1px; }
  .ddj-intake-copy b { font-size: 11px; font-weight: 550; }
  .ddj-intake-detail { color: var(--dsw-alias-label-secondary); font-size: 10px; line-height: 1.5; cursor: pointer; word-break: break-word; }
  .ddj-intake-action { color: var(--dsw-alias-label-secondary); font-size: 9px; font-style: normal; opacity: .85; }
  .ddj-dash-q-new { display: flex; gap: 6px; align-items: center; margin-top: 6px; }
  .ddj-dash-q-new input, .ddj-dash-q-discuss input, .ddj-dash-plan-form input, .ddj-dash-plan-form select {
    flex: 1; min-width: 0; padding: 5px 8px; border-radius: 7px;
    border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1);
    color: var(--dsw-alias-label-primary); font: inherit; font-size: 11px;
  }
  .ddj-dash-q-actions { display: flex; gap: 4px; flex-wrap: wrap; margin-top: 3px; }
  .ddj-dash-q-discuss { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin-top: 4px; }
  .ddj-dash-plan-form, .ddj-dash-plan-task { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin-top: 5px; }
  .ddj-dash-plan-task input { flex: 2; }
  .ddj-dash-plan-task select { flex: 1; }
  .ddj-dash-plan-preview { margin-top: 4px; padding: 5px 8px; border-radius: 7px; border: 1px dashed var(--dsw-alias-border-l1); }
  .ddj-dash-scenario-warn { margin: 6px 0 0; padding: 6px 9px; border-radius: 8px; border: 1px dashed var(--dsw-alias-state-warn-primary); color: var(--dsw-alias-state-warn-primary); font-size: 10px; line-height: 1.5; }
  .ddj-dash-failures { margin: 0; padding: 6px 9px; border-radius: 8px; border: 1px dashed var(--dsw-alias-state-warn-primary); color: var(--dsw-alias-state-warn-primary); font-size: 9px; line-height: 1.5; }
  .ddj-dash-failures ul { margin: 3px 0 0; padding-left: 14px; }
  .ddj-dash-gate { display: flex; flex-direction: column; gap: 2px; margin: 0; padding: 0 0 0 13px; color: var(--dsw-alias-state-warn-primary); font-size: 9px; line-height: 1.45; }
  .ddj-dash-detail { display: flex; flex-direction: column; gap: 8px; padding-top: 4px; border-top: 1px dashed var(--dsw-alias-border-l1); }
  .ddj-dash-controls { display: flex; flex-wrap: wrap; gap: 6px; }
  .ddj-dash-steps { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0; list-style: none; }
  .ddj-dash-steps li { display: flex; align-items: flex-start; gap: 7px; padding: 5px 7px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 7px; background: var(--dsw-alias-bg-layer-2); }
  .ddj-dash-steps li[data-status="current"], .ddj-dash-steps li[data-status="active"] { border-color: var(--dsw-alias-label-primary); }
  .ddj-dash-step-mark { width: 14px; flex: none; text-align: center; color: var(--dsw-alias-label-secondary); }
  .ddj-dash-steps li[data-status="done"] .ddj-dash-step-mark { color: var(--dsw-alias-state-success-primary); }
  .ddj-dash-steps li[data-status="current"] .ddj-dash-step-mark, .ddj-dash-steps li[data-status="active"] .ddj-dash-step-mark { color: var(--dsw-alias-label-primary); }
  .ddj-dash-step-copy { min-width: 0; }
  .ddj-dash-step-copy b { display: block; font-size: 11px; font-weight: 550; }
  .ddj-dash-step-copy small { color: var(--dsw-alias-label-secondary); font-size: 9px; }
  .ddj-dash-plans { display: flex; flex-direction: column; gap: 4px; }
  .ddj-dash-plan { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; padding: 4px 7px; border-radius: 6px; background: var(--dsw-alias-bg-layer-2); }
  .ddj-dash-plan b { font-size: 11px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ddj-dash-plan small { color: var(--dsw-alias-label-secondary); font-size: 9px; white-space: nowrap; }
  .ddj-dash-metrics { display: flex; flex-wrap: wrap; gap: 12px; font-size: 11px; color: var(--dsw-alias-label-secondary); }
  .ddj-dash-metrics b { color: var(--dsw-alias-label-primary); font-size: 14px; }
  .ddj-dash-mini { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0; list-style: none; }
  .ddj-dash-mini li { display: flex; align-items: baseline; gap: 6px; padding: 4px 7px; border-radius: 6px; background: var(--dsw-alias-bg-layer-2); font-size: 10px; }
  .ddj-dash-mini li span:last-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dsw-alias-label-secondary); }

  .ddj-dash-audit-block { display: flex; flex-direction: column; gap: 4px; padding: 6px 0; border-top: 1px dashed var(--dsw-alias-border-l1); }
  .ddj-dash-audit-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .ddj-dash-audit-head b { font-size: 11px; }
  .ddj-dash-tags { display: flex; flex-wrap: wrap; gap: 4px; }
  .ddj-dash-check { display: flex; align-items: center; gap: 6px; font-size: 11px; color: var(--dsw-alias-label-secondary); }
  .ddj-dash-key { display: flex; flex-direction: column; gap: 4px; }
  .ddj-dash-key code { display: block; padding: 5px 8px; border-radius: 6px; background: var(--dsw-alias-bg-base); border: 1px solid var(--dsw-alias-border-l1); font-size: 11px; word-break: break-all; }

  /* 三层视觉统一：卡片对齐、图标、细节动效 */
  .ddj-dash-card-title { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .ddj-dash-card-title b { font-size: 12px; }
  .ddj-dash-card-icon { font-size: 13px; line-height: 1; filter: saturate(.9); }
  .ddj-rb-icon { font-size: 14px; line-height: 1; }
  .ddj-rb-bar strong { font-size: 13px; }
  .ddj-rail { background: linear-gradient(180deg, color-mix(in srgb, var(--dsw-alias-bg-layer-1) 88%, transparent), transparent 62%); }
  .ddj-brand-mark { position: relative; }
  .ddj-brand-mark::after { position: absolute; inset: -5px; border-radius: 13px; background: radial-gradient(circle at 32% 22%, color-mix(in srgb, var(--dsw-alias-brand-primary) 22%, transparent), transparent 70%); content: ''; pointer-events: none; }
  .ddj-workspace { position: relative; }
  .ddj-dash { gap: 12px; }
  .ddj-dash-card, .ddj-dash-kpi { border-radius: 11px; }
  .ddj-dash-card-head { margin-bottom: 2px; }
  .ddj-dash-card-head > .ddj-row:last-child { flex: none; }
  .ddj-dash-metrics { align-items: baseline; }
  .ddj-pulse-track > i, .ddj-dash-track > i { background: linear-gradient(90deg, var(--dsw-alias-label-primary), color-mix(in srgb, var(--dsw-alias-label-primary) 55%, transparent)); }
  .ddj-rb-section { transition: border-color .15s ease; }
  .ddj-rb-section:hover { border-color: var(--dsw-alias-border-l2); }
  .ddj-rb-section > summary { list-style: none; display: flex; align-items: center; gap: 6px; }
  .ddj-rb-section > summary::-webkit-details-marker { display: none; }
  .ddj-rb-section > summary::before { content: '▸'; color: var(--dsw-alias-label-secondary); font-size: 10px; transition: transform .15s ease; }
  .ddj-rb-section[open] > summary::before { transform: rotate(90deg); }

  /* 全局控制：最多两列、卡片等宽、内容限高滚动、杜绝重叠 */
  .ddj-workspace-bar { padding: 10px 20px; min-height: 54px; }
  .ddj-module-body { padding: 14px 20px 32px; }
  .ddj-module-body > div { max-width: none; margin: 0; }
  .ddj-module-body > .ddj-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
    align-items: start;
    align-content: start;
    grid-auto-flow: row;
  }
  .ddj-module-body > .ddj-grid > .ddj-card {
    grid-column: auto !important;  /* 取消整行大卡：最多两列，每张卡半宽 */
    display: flex;
    flex-direction: column;
    width: 100%;
    max-width: 100%;
    min-width: 0;
    height: auto;
    max-height: none;
    overflow: hidden;
    padding: 10px 12px;
    box-shadow: none;
  }
  .ddj-module-body > .ddj-grid > .ddj-card:hover { transform: none; box-shadow: none; }
  .ddj-module-body > .ddj-grid > .ddj-card[data-collapsed="true"] { height: 44px; min-height: 44px; padding: 6px 12px; }
  .ddj-module-body > .ddj-grid > .ddj-card[data-collapsed="true"] .ddj-card-head { margin-bottom: 0; }
  .ddj-module-body .ddj-card-head { margin-bottom: 6px; }
  .ddj-module-body .ddj-card-head h3 { font-size: 11px; }
  .ddj-module-body .ddj-card-head p { font-size: 9px; margin-top: 1px; line-height: 1.35; }
  .ddj-module-body .ddj-card-head { flex: none; }
  .ddj-module-body .ddj-card-body { flex: 1 1 auto; min-width: 0; max-height: 46vh; min-height: 0; overflow: auto; font-size: 11px; scrollbar-width: thin; }
  .ddj-module-body .ddj-card-body > * { min-width: 0; }
  .ddj-module-body .ddj-card .ddj-split,
  .ddj-module-body .ddj-card .ddj-grid { grid-template-columns: 1fr; }
  .ddj-module-body .ddj-table-wrap { max-width: 100%; overflow-x: auto; }
  .ddj-module-body pre, .ddj-module-body code { max-width: 100%; overflow-x: auto; }
  .ddj-module-body .ddj-item { font-size: 11px; padding: 5px 8px; }
  .ddj-module-body .ddj-kv dt { font-size: 10px; }
  .ddj-module-body .ddj-kv dd { font-size: 11px; }
  .ddj-card { padding: 14px 16px; }
  .ddj-card-head { margin-bottom: 8px; }
  .ddj-card-head h3 { font-size: 13px; }
  .ddj-card-head p { margin-top: 3px; font-size: 11px; }
  .ddj-empty { padding: 18px 0; }
  .ddj-loading { padding: 20px 0; }
  .ddj-note { margin: 8px 0 0; }
  .ddj-grid { gap: 12px; }
  .ddj-split { gap: 12px; }
  .ddj-item { padding: 8px 10px; }
  .ddj-rb { padding: 8px 10px 40px; }
  .ddj-rb .ddj-card { padding: 12px; }
  .ddj-rb .ddj-grid { grid-template-columns: 1fr; gap: 10px; }
  .ddj-rb .ddj-card-head { margin-bottom: 6px; }
  .ddj-dash { gap: 10px; }
  .ddj-dash-card { padding: 10px 12px; }
  .ddj-dash-kpi { padding: 8px 10px; }
  .ddj-dash-kpi-num { font-size: 18px; }
  .ddj-dash-actions { padding-top: 2px; }
  @media (max-width: 900px) {
    .ddj-module-body > .ddj-grid { grid-template-columns: 1fr; }
    .ddj-module-body { padding: 12px 12px 28px; }
    .ddj-workspace-bar { padding: 10px 12px; }
    .ddj-module-body > .ddj-grid > .ddj-card { height: auto !important; max-height: none !important; }
    .ddj-module-body .ddj-card-body { max-height: none; }
  }

  /* 通用视觉打磨：对齐、微动效 */
  @keyframes ddj-fade-up { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
  @keyframes ddj-pop-in { from { opacity: 0; transform: translateY(-4px) scale(.99); } to { opacity: 1; transform: none; } }
  @keyframes ddj-pulse-breathe { 0%, 100% { opacity: .55; transform: scale(.86); } 50% { opacity: 1; transform: scale(1.08); } }
  .ddj-module-body > *, .ddj-rb > *, .ddj-cv-shell > * { animation: ddj-fade-up .2s ease-out both; }
  .ddj-card { transition: border-color .16s ease, box-shadow .16s ease; }
  .ddj-card:hover { border-color: var(--dsw-alias-border-l2); }
  .ddj-card-head { align-items: baseline; }
  .ddj-btn { transition: background-color .15s ease, border-color .15s ease, color .15s ease, filter .15s ease, transform .12s ease; }
  .ddj-btn:active:not(:disabled) { transform: translateY(1px); }
  .ddj-item { transition: border-color .15s ease, transform .15s ease, background-color .15s ease; }
  .ddj-item:hover { border-color: var(--dsw-alias-border-l2); }
  .ddj-nav-btn { transition: background-color .15s ease, color .15s ease, transform .12s ease; }
  .ddj-nav-btn:hover { transform: translateX(1px); }
  .ddj-workspace-bar::after { content: ''; position: absolute; right: 0; bottom: -1px; left: 0; height: 1px; background: linear-gradient(90deg, transparent, var(--dsw-alias-brand-primary), transparent); opacity: .35; }
  .ddj-workspace-actions { align-items: center; gap: 8px; }
  .ddj-grid { align-items: stretch; }
  .ddj-card > * + * { margin-top: 8px; }
  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after { animation-duration: .001ms !important; animation-iteration-count: 1 !important; transition-duration: .001ms !important; }
  }

  .ddj-rb { padding: 10px 10px 48px; font-size: 12px; }
  .ddj-rb .ddj-card { padding: 12px; }
  .ddj-rb .ddj-big { font-size: 20px; }
  .ddj-rb .ddj-grid { grid-template-columns: 1fr; }
  .ddj-rb .ddj-split { grid-template-columns: 1fr; }
  .ddj-rb-section { border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; padding: 8px 10px; margin-bottom: 10px; background: var(--dsw-alias-bg-layer-1); }
  .ddj-rb-section > summary { cursor: pointer; font-weight: 600; }
  .ddj-rb-bar { display: flex; gap: 6px; align-items: center; margin-bottom: 10px; }

  /* ── 2026-11-07 视觉精修：层级、焦点与动效 ───────────────── */
  .ddj-card {
    background: linear-gradient(180deg, color-mix(in srgb, var(--dsw-alias-bg-layer-1) 92%, var(--dsw-alias-bg-layer-2)), var(--dsw-alias-bg-layer-1));
    box-shadow: inset 0 1px 0 color-mix(in srgb, var(--dsw-alias-label-primary) 5%, transparent);
  }
  .ddj-card-head { padding-bottom: 8px; margin-bottom: 10px; border-bottom: 1px dashed var(--dsw-alias-border-l1); }
  .ddj-card-hicon { color: var(--dsw-alias-label-secondary); transition: color .15s ease, border-color .15s ease; }
  .ddj-card:hover .ddj-card-hicon { color: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-border-l2); }
  .ddj-btn { border-radius: 9px; font-size: 12px; }
  .ddj-btn:focus-visible, .ddj-nav-btn:focus-visible, .ddj-dash-node:focus-visible,
  .ddj-pulse-icon:focus-visible, .ddj-pulse-section-toggle:focus-visible {
    outline: 2px solid var(--dsw-alias-label-primary);
    outline-offset: 2px;
  }
  .ddj-nav-btn[data-active="true"] {
    background: linear-gradient(135deg, color-mix(in srgb, var(--dsw-alias-label-primary) 10%, transparent), transparent);
  }
  .ddj-dash-loop { position: relative; }
  .ddj-dash-loop::after {
    position: absolute; top: 12px; left: 12%; z-index: 0; height: 2px; width: var(--ddj-loop-p, 0%);
    max-width: 76%; border-radius: 999px; content: '';
    background: linear-gradient(90deg, var(--dsw-alias-state-success-primary), var(--dsw-alias-label-primary));
    transition: width .45s ease;
  }
  .ddj-dash-node { border-radius: 10px; transition: background-color .15s ease; }
  .ddj-dash-node:hover { background: color-mix(in srgb, var(--dsw-alias-label-primary) 5%, transparent); }
  .ddj-dash-node[data-done="true"] .ddj-dash-node-num { color: var(--dsw-alias-state-success-primary); }
  .ddj-dash-node-num { font-variant-numeric: tabular-nums; letter-spacing: -.01em; }
  .ddj-dash-card {
    background: linear-gradient(180deg, color-mix(in srgb, var(--dsw-alias-bg-layer-1) 94%, var(--dsw-alias-bg-layer-2)), var(--dsw-alias-bg-layer-1));
  }
  .ddj-dash-card-head b { letter-spacing: .02em; }
  .ddj-dash-metrics b, .ddj-dash-kpi-num { font-variant-numeric: tabular-nums; }
  .ddj-rb-bar { position: sticky; top: 0; z-index: 3; padding: 6px 2px 8px; background: color-mix(in srgb, var(--dsw-alias-bg-base) 92%, transparent); backdrop-filter: blur(10px); }
  .ddj-pulse-panel {
    background: linear-gradient(180deg, color-mix(in srgb, var(--dsw-alias-bg-overlay) 90%, var(--dsw-alias-bg-layer-2)), var(--dsw-alias-bg-overlay));
    box-shadow: 0 16px 44px rgba(0, 0, 0, .32);
  }
  .ddj-pulse-section-head { padding-bottom: 5px; border-bottom: 1px dashed var(--dsw-alias-border-l1); }
  .ddj-pulse-bar { box-shadow: 0 1px 0 color-mix(in srgb, var(--dsw-alias-label-primary) 6%, transparent) inset; }

`

function StyleSheet() {
  return h('style', { 'data-ddj-workbench': '' }, theStyles + shellStyles)
}

function initialRailCollapsed() {
  try {
    return window.localStorage.getItem(RAIL_STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

function moduleById(id) {
  return MODULES.find((module) => module.id === id)
}

function useBackendPulse() {
  const [pulse, setPulse] = useState({ loading: true, data: null })
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let alive = true
    const load = () => {
      ddjApi('/api/status')
        .then((data) => alive && setPulse({ loading: false, data }))
        .catch(() => alive && setPulse({ loading: false, data: null }))
    }
    load()
    const timer = setInterval(() => {
      if (!document.hidden) load()
    }, 30000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [tick])
  return Object.assign({}, pulse, { reload: () => setTick((value) => value + 1) })
}

/** 后端连接健康：ddjApi 事件 + /api/health 定时探活，供顶部状态灯使用。 */
function useBackendHealth() {
  const [health, setHealth] = useState({ ok: backendHealth.ok, checking: true, at: 0, detail: null })
  useEffect(() => {
    let alive = true
    const apply = (ok, detail) => {
      if (alive) setHealth({ ok: !!ok, checking: false, at: Date.now(), detail: detail || null })
    }
    const ping = () => {
      ddjApi('/api/health', { timeoutMs: 5000, retry: 0 })
        .then((data) => apply(true, data))
        .catch((error) => apply(false, { error: String((error && (error.message || error)) || 'network error') }))
    }
    ping()
    const timer = setInterval(() => {
      if (!document.hidden) ping()
    }, 20000)
    const onHealth = (event) => apply(!!(event.detail && event.detail.ok), event.detail)
    window.addEventListener(BACKEND_HEALTH_EVENT, onHealth)
    window.addEventListener('focus', ping)
    return () => {
      alive = false
      clearInterval(timer)
      window.removeEventListener(BACKEND_HEALTH_EVENT, onHealth)
      window.removeEventListener('focus', ping)
    }
  }, [])
  return health
}

// ── 左侧栏主面板：全局控制 ───────────────────────────────────────────────

function GlobalWorkbenchPage() {
  const [active, setActive] = useState('settings')
  const [collapsed, setCollapsed] = useState(initialRailCollapsed)
  const pulse = useBackendPulse()
  const items = GLOBAL_MODULES.map(([id, icon, label, hint]) => ({ id, icon, label, hint, module: moduleById(id) })).filter((item) => item.module)
  const current = items.find((item) => item.id === active) || items[0]
  const rememberCollapsed = (next) => {
    setCollapsed(next)
    try {
      window.localStorage.setItem(RAIL_STORAGE_KEY, String(next))
    } catch {
      /* ignore */
    }
  }
  return h(
    'div',
    { className: 'ddj-root' },
    h(StyleSheet),
    h(
      'div',
      { className: 'ddj-workbench', 'data-collapsed': String(collapsed) },
      h(
        'aside',
        { className: 'ddj-rail', 'aria-label': '叮咚鸡全局控制' },
        h(
          'button',
          { type: 'button', className: 'ddj-brand', title: '全局控制', onClick: () => setActive(items.length ? items[0].id : '') },
          h('span', { className: 'ddj-brand-mark' }, h(WorkbenchIcon, { size: 22, active: true })),
          h('span', { className: 'ddj-brand-copy' }, h('b', null, '叮咚鸡'), h('small', null, '全局控制 · 项目在右侧')),
        ),
        h('div', { className: 'ddj-rail-rule' }),
        h('div', { className: 'ddj-nav-label' }, '全局'),
        h(
          'nav',
          { className: 'ddj-nav', 'aria-label': '全局控制导航' },
          items.map((item) =>
            h(
              'button',
              {
                key: item.id,
                type: 'button',
                className: 'ddj-nav-btn',
                'data-active': String(current && current.id === item.id),
                'data-module': item.id,
                title: collapsed ? `${item.label} · ${item.hint}` : item.hint,
                onClick: () => setActive(item.id),
              },
              h('span', { className: 'ddj-nav-icon', 'aria-hidden': 'true' }, item.icon),
              h('span', { className: 'ddj-nav-copy' }, h('b', null, item.label), h('small', null, item.hint)),
            ),
          ),
        ),
        h(
          'div',
          { className: 'ddj-rail-footer' },
          h(
            'button',
            { type: 'button', className: 'ddj-nav-btn', title: '打开 DSH 对话', onClick: () => runtime.openChat() },
            h('span', { className: 'ddj-nav-icon', 'aria-hidden': 'true' }, '💬'),
            h('span', { className: 'ddj-nav-copy' }, h('b', null, '对话'), h('small', null, '返回 DSH Chat')),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'ddj-nav-btn',
              title: collapsed ? '展开侧边栏' : '收起侧边栏',
              'aria-expanded': String(!collapsed),
              onClick: () => rememberCollapsed(!collapsed),
            },
            h('span', { className: 'ddj-nav-icon', 'aria-hidden': 'true' }, collapsed ? '»' : '«'),
            h('span', { className: 'ddj-nav-copy' }, h('b', null, collapsed ? '展开' : '收起'), h('small', null, '导航栏')),
          ),
        ),
      ),
      h(
        'section',
        { className: 'ddj-workspace' },
        h(
          'header',
          { className: 'ddj-workspace-bar' },
          h(
            'div',
            { className: 'ddj-workspace-identity' },
            h('span', { className: 'ddj-workspace-dot', 'data-online': String(!!pulse.data) }),
            h(
              'div',
              { className: 'ddj-workspace-copy' },
              h('div', { className: 'ddj-workspace-name' }, current ? current.label : '全局控制'),
              h('div', { className: 'ddj-workspace-meta' }, (current && current.hint ? current.hint + ' · ' : '') + (pulse.loading ? '读取后端状态…' : pulse.data ? '后端已连接 · 项目面板在右侧栏' : '后端未连接') + ' · v0.6.0'),
            ),
          ),
          h(
            'div',
            { className: 'ddj-workspace-actions' },
            h('button', { type: 'button', className: 'ddj-btn ddj-btn-ghost', title: '按最近活跃会话同步项目工作区并刷新', onClick: () => { void syncWorkspaceFromSession(readActiveSessionId(), true, 'global-refresh'); if (pulse && pulse.reload) pulse.reload() } }, '刷新'),
            h('button', { type: 'button', className: 'ddj-btn ddj-btn-ghost', title: '打开右侧项目仪表盘', onClick: () => runtime.openTab('ddj-dashboard') }, '项目面板'),
            h('button', { type: 'button', className: 'ddj-btn ddj-btn-ghost', title: '打开对话', onClick: () => runtime.openChat() }, '对话'),
          ),
        ),
        h(
          'main',
          { className: 'ddj-module-body' },
          current ? h(current.module.View, { key: current.module.id, onChat: runtime.openChat, onNavigate: setActive, initialScope: 'global' }) : h(Empty, null, '没有可用模块'),
        ),
      ),
    ),
  )
}

// ── 中部对话条：标题栏 chip + 对话区上方可调尺寸面板 ────────────────

const PULSE_EVENT = 'ddj:pulse-toggle'
const PULSE_MODE_KEY = 'dsh-ddj-pulse.mode'
const PULSE_SIZE_KEY = 'dsh-ddj-pulse.size'

function emitPulse(open) {
  try {
    window.dispatchEvent(new CustomEvent(PULSE_EVENT, { detail: { open } }))
  } catch {
    /* ignore */
  }
}

function readPulseMode() {
  try {
    return window.localStorage.getItem(PULSE_MODE_KEY) === 'flow' ? 'flow' : 'top'
  } catch {
    return 'top'
  }
}

function usePulseOpen() {
  const [open, setOpenState] = useState(false)
  useEffect(() => {
    const onToggle = (event) => {
      if (event && event.detail && typeof event.detail.open === 'boolean') setOpenState(event.detail.open)
    }
    window.addEventListener(PULSE_EVENT, onToggle)
    return () => window.removeEventListener(PULSE_EVENT, onToggle)
  }, [])
  return [
    open,
    (next) => {
      const value = typeof next === 'function' ? next(open) : next
      setOpenState(value)
      emitPulse(value)
    },
  ]
}

const PULSE_REFRESH_EVENT = 'ddj:pulse-refresh'
const PULSE_TTL_MS = 20000
const pulseCache = { at: 0, data: null, promise: null }

/**
 * 闭环快照：对话区闭环条（strip/dock）与右侧栏仪表盘共用同一份缓存，
 * 同一轮渲染里 `/api/pipeline/status`、`/api/questions`、`/api/v1/research/objects`、
 * `/api/v1/research/schedule`、`/api/conclusions` 各只请求一次。
 * 用 `/objects` 而非 `/plans` 取计划，是为了让仪表盘与闭环条看到同一份对象集。
 */
function fetchPulseData() {
  return Promise.all([
    ddjApi('/api/pipeline/status'),
    ddjApi('/api/questions'),
    ddjApi('/api/v1/research/objects'),
    ddjApi('/api/v1/research/schedule'),
    ddjApi('/api/conclusions'),
  ]).then(([pipeline, questions, objects, schedule, conclusions]) => {
    const objectList = objects.objects || []
    return {
      pipeline: pipeline.pipeline || null,
      workspace: pipeline.workspace || '',
      // 场景/步骤元信息在 /api/pipeline/status 顶层，随快照一起带给仪表盘与闭环条
      pipelineMeta: {
        scenario: pipeline.scenario || '',
        supported: pipeline.scenario_supported,
        stepsTotal: pipeline.steps_total,
        stepsWithArtifacts: pipeline.steps_with_artifacts,
        customSteps: pipeline.custom_steps,
        warning: pipeline.scenario_warning || '',
      },
      questions: questions.questions || [],
      summary: questions.summary || null,
      gate: questions.gate || null,
      objects: objectList,
      planObjects: objectList.filter((item) => item.type === 'plan' || (item.payload && item.payload.workflow_kind === 'plan')),
      schedule: schedule || null,
      conclusions: conclusions.conclusions || [],
    }
  })
}

/** 缓存命中直接复用；并发调用共享同一个 promise（避免 strip + dock + 仪表盘各取一遍）。 */
function sharedPulse(force) {
  if (force) pulseCache.at = 0
  if (pulseCache.data && Date.now() - pulseCache.at < PULSE_TTL_MS) return Promise.resolve(pulseCache.data)
  if (!pulseCache.promise) {
    pulseCache.promise = fetchPulseData()
      .then((data) => {
        pulseCache.data = data
        pulseCache.at = Date.now()
        pulseCache.promise = null
        return data
      })
      .catch((error) => {
        pulseCache.promise = null
        throw error
      })
  }
  return pulseCache.promise
}

function requestPulseRefresh() {
  pulseCache.at = 0
  try {
    window.dispatchEvent(new CustomEvent(PULSE_REFRESH_EVENT))
  } catch {
    /* ignore */
  }
}

function useResearchPulse() {
  const [state, setState] = useState({ loading: true, error: null, data: null })
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let alive = true
    sharedPulse()
      .then((data) => {
        if (alive) setState({ loading: false, error: null, data })
      })
      .catch((error) => {
        if (alive) setState({ loading: false, data: null, error })
      })
    return () => {
      alive = false
    }
  }, [tick])
  useEffect(() => {
    const onRefresh = () => setTick((value) => value + 1)
    window.addEventListener(PULSE_REFRESH_EVENT, onRefresh)
    return () => window.removeEventListener(PULSE_REFRESH_EVENT, onRefresh)
  }, [])
  return { state, reload: requestPulseRefresh }
}

function pulseFacts(state) {
  if (!state.data) return null
  const data = state.data
  const pipeline = data.pipeline || {}
  const steps = pipeline.steps || []
  const current = steps.find((step) => step.id === pipeline.current_step)
  const done = steps.filter((step) => step.status === 'done').length
  const gateOk = !!(data.gate && data.gate.ok)
  const plans = data.planObjects.length
  const claims = data.conclusions
  const unresolved = claims.filter((item) => item.status !== 'supported')
  const attention = data.schedule && data.schedule.job && ['active', 'blocked', 'interrupted', 'dispatching'].includes(data.schedule.job.status)
  const nextStage = attention || !gateOk ? 'questions' : !plans ? 'plans' : !claims.length ? 'results' : unresolved.length ? 'results' : 'continuation'
  const stages = [
    { id: 'questions', title: '科学问题', detail: `${data.summary ? data.summary.total || 0 : 0} 个问题`, tab: 'ddj-dashboard' },
    { id: 'plans', title: '计划管线', detail: `${plans} 个任务计划`, tab: 'ddj-dashboard' },
    { id: 'results', title: '结论成果', detail: `${claims.length} 条结论`, tab: 'ddj-conclusions' },
    { id: 'continuation', title: '后续再研究', detail: '写作与下一轮', tab: 'ddj-manuscript' },
  ]
  return { pipeline, steps, current, done, gateOk, plans, claims, unresolved, stages, nextStage, pct: steps.length ? Math.round((done / steps.length) * 100) : 0, attention }
}

function PulsePanel({ facts, state, reload, mode, onMode, onClose }) {
  const panelRef = useRef(null)
  const [pipelineOpen, setPipelineOpen] = useState(() => {
    try {
      return window.localStorage.getItem('dsh-ddj-pulse.pipeline-open') !== 'false'
    } catch {
      return true
    }
  })
  const togglePipeline = () => {
    setPipelineOpen((value) => {
      try {
        window.localStorage.setItem('dsh-ddj-pulse.pipeline-open', String(!value))
      } catch {
        /* ignore */
      }
      return !value
    })
  }
  const nextIndex = facts ? facts.stages.findIndex((stage) => stage.id === facts.nextStage) : -1
  useEffect(() => {
    const node = panelRef.current
    if (!node || mode !== 'top' || typeof ResizeObserver === 'undefined') return undefined
    const sizeKey = PULSE_SIZE_KEY + '.top'
    try {
      const saved = JSON.parse(window.localStorage.getItem(sizeKey) || 'null')
      if (saved && saved.width && saved.height) {
        node.style.width = saved.width + 'px'
        node.style.height = saved.height + 'px'
      }
    } catch {
      /* ignore */
    }
    const observer = new ResizeObserver(() => {
      try {
        if (node.offsetWidth > 0 && node.offsetHeight > 0) {
          window.localStorage.setItem(sizeKey, JSON.stringify({ width: node.offsetWidth, height: node.offsetHeight }))
        }
      } catch {
        /* ignore */
      }
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [mode])
  const steps = facts ? facts.steps : []
  return h(
    'section',
    { ref: panelRef, className: 'ddj-pulse-panel', 'data-mode': mode, role: 'region', 'aria-label': '叮咚鸡研究闭环' },
    h(StyleSheet),
    h(
      'header',
      { className: 'ddj-pulse-panel-head' },
      h('span', { className: 'ddj-dash-card-icon', 'aria-hidden': 'true' }, '🧭'),
      h('b', null, '研究闭环'),
      h('span', { className: 'ddj-pulse-panel-sub' }, facts ? `${facts.pipeline.project || (state.data && state.data.workspace) || '当前项目'} · ${facts.pipeline.scenario || '未启动管线'}` : state.loading ? '正在读取项目状态' : '后端未连接'),
      h('button', { type: 'button', className: 'ddj-pulse-icon', title: mode === 'top' ? '停靠到输入框上方（流式）' : '浮到对话区上方', onClick: onMode }, mode === 'top' ? '⇩' : '⇧'),
      h('button', { type: 'button', className: 'ddj-pulse-icon', title: '同步工作区并刷新', onClick: () => { void syncWorkspaceFromSession(activeSessionId, true); reload() } }, '↻'),
      h('button', { type: 'button', className: 'ddj-pulse-icon', title: '收起（Esc）', onClick: onClose }, '✕'),
    ),
    state.error ? h(Note, { tone: 'warn' }, '读取失败：' + String(state.error.message || state.error)) : null,
    facts
      ? h(
          'div',
          { className: 'ddj-pulse-body' },
          // 2026-11-25：4 个阶段芯片（纯跳转）已删除，阶段信息看仪表盘卡片
          h(
            'div',
            { className: 'ddj-pulse-progress' },
            h('div', { className: 'ddj-pulse-progress-top' }, h('span', null, facts.current ? '当前：' + facts.current.label : '尚未启动管线'), h('em', null, facts.done + '/' + facts.steps.length + ' 步 · ' + facts.pct + '%')),
            h('div', { className: 'ddj-pulse-track' }, h('i', { style: { width: facts.pct + '%' } })),
          ),
          h(
            'div',
            { className: 'ddj-pulse-pipeline' },
            h(
              'div',
              { className: 'ddj-pulse-section-head' },
              h('div', { className: 'ddj-pulse-section-title' }, '管线内容'),
              h('button', {
                type: 'button',
                className: 'ddj-pulse-section-toggle',
                'aria-expanded': String(pipelineOpen),
                title: pipelineOpen ? '收起管线内容' : '展开管线内容',
                onClick: togglePipeline,
              }, pipelineOpen ? '收起 ▴' : '展开 ▾'),
            ),
            pipelineOpen && steps.length
              ? h(
                  'ol',
                  { className: 'ddj-pulse-steps' },
                  steps.map((step, index) =>
                    h(
                      'li',
                      { key: step.id, 'data-status': step.status },
                      h('span', { className: 'ddj-pulse-step-mark', 'aria-hidden': 'true' }, step.status === 'done' ? '✓' : step.status === 'current' || step.status === 'active' ? '▶' : '○'),
                      h(
                        'div',
                        { className: 'ddj-pulse-step-copy' },
                        h('b', null, step.label || step.id),
                        h('small', null, [step.module, String(index + 1) + '/' + steps.length, step.status === 'current' || step.status === 'active' ? '当前步骤' : step.status === 'done' ? '已完成' : '待开始'].filter(Boolean).join(' · ')),
                      ),
                    ),
                  ),
                )
              : pipelineOpen
                ? h(Empty, null, '尚未启动管线')
                : null,
          ),
          facts.current && facts.current.required_artifacts && facts.current.required_artifacts.length
            ? h('p', { className: 'ddj-pulse-note' }, '当前步骤必需产物：' + facts.current.required_artifacts.join('、'))
            : null,
        )
      : h(Spinner),
  )
}

/** 标题栏 chip：开合面板；面板默认浮在对话区上方，可拖拽/记住尺寸。 */
const WORKSPACE_EVENT = 'ddj:workspace-changed'
let workspaceSyncTicket = 0

async function resolveSessionWorkspace(sessionId) {
  const query = sessionId ? '?sessionId=' + encodeURIComponent(sessionId) : ''
  // 优先走后端控制面（无需重启 DSH 宿主即可热生效），旧后端/旧宿主时回退 /ddj-host。
  try {
    return await ddjApi('/api/workspace-resolve' + query)
  } catch (error) {
    const response = await fetch('/ddj-host/workspace-resolve' + query, {
      headers: { accept: 'application/json', 'x-ddj-workbench': '1' },
    })
    if (!response.ok) throw new Error('workspace-resolve HTTP ' + response.status)
    return response.json()
  }
}

let workspaceWatcher = null
let workspaceWatcherCount = 0
let workspaceWatcherSession = ''

/** 读取 DSH 客户端持久化的“当前会话”（dsh.sessions.current）；切换对话/标签页时更新。 */
function readActiveSessionId() {
  const uuidPattern = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
  try {
    const raw = window.localStorage.getItem('dsh.sessions.current') || ''
    const direct = raw.match(uuidPattern)
    if (direct) return direct[0]
  } catch {
    /* storage unavailable */
  }
  try {
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index) || ''
      if (!/sessions[._-]?current/i.test(key)) continue
      const match = (window.localStorage.getItem(key) || '').match(uuidPattern)
      if (match) return match[0]
    }
  } catch {
    /* ignore */
  }
  return ''
}

async function syncWorkspaceFromSession(sessionId, force, source) {
  const ticket = ++workspaceSyncTicket
  try {
    const resolved = await resolveSessionWorkspace(sessionId || '')
    if (!resolved || !resolved.ok || !resolved.workspace) return null
    if (ticket !== workspaceSyncTicket) return null
    const status = await ddjApi('/api/pipeline/status').catch(() => null)
    if (!force && status && status.workspace === resolved.workspace) return resolved.workspace
    await ddjApi('/api/set-context', { method: 'POST', body: { path: resolved.workspace, source: source || 'ui', sessionId: resolved.sessionId || '' } })
    if (ticket !== workspaceSyncTicket) return null
    try {
      window.dispatchEvent(new CustomEvent(WORKSPACE_EVENT, { detail: resolved }))
    } catch {
      /* ignore */
    }
    return resolved.workspace
  } catch (error) {
    console.warn('ddj-workbench: 工作区同步失败', error)
    return null
  }
}

async function verifyWorkspace(sessionId) {
  try {
    const resolved = await resolveSessionWorkspace(sessionId)
    if (!resolved || !resolved.ok || !resolved.workspace) return
    const status = await ddjApi('/api/pipeline/status').catch(() => null)
    if (status && status.workspace === resolved.workspace) return
    await ddjApi('/api/set-context', { method: 'POST', body: { path: resolved.workspace, source: 'watcher-verify', sessionId: resolved.sessionId || '' } })
    try {
      window.dispatchEvent(new CustomEvent(WORKSPACE_EVENT, { detail: resolved }))
    } catch {
      /* ignore */
    }
  } catch (error) {
    console.warn('ddj-workbench: 工作区校验失败', error)
  }
}

/** 唯一工作区同步循环：只跟随 dsh.sessions.current，不受已挂载组件的旧 props 影响。 */
function startWorkspaceWatcher() {
  if (workspaceWatcher) return
  const tick = () => {
    if (typeof document !== 'undefined' && document.hidden) return
    const current = readActiveSessionId()
    if (current) {
      if (current !== workspaceWatcherSession) {
        workspaceWatcherSession = current
        workspaceWatcherCount = 0
        void syncWorkspaceFromSession(current, false, 'watcher')
        return
      }
      workspaceWatcherCount += 1
      if (workspaceWatcherCount % 8 === 0) void verifyWorkspace(current)
    }
  }
  workspaceWatcher = setInterval(tick, 2000)
  try {
    window.addEventListener('focus', tick)
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) tick()
    })
  } catch {
    /* ignore */
  }
  tick()
}

function ConversationPulseStrip(props) {
  const sessionId = props && props.sessionId
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) requestPulseRefresh()
    }, 30000)
    return () => clearInterval(timer)
  }, [])
  const [open, setOpen] = usePulseOpen()
  const [mode, setMode] = useState(readPulseMode)
  const wrapRef = useRef(null)
  const [anchor, setAnchor] = useState(null)
  const { state, reload } = useResearchPulse()
  const facts = pulseFacts(state)
  const nextIndex = facts ? facts.stages.findIndex((stage) => stage.id === facts.nextStage) : -1
  const nextStage = facts && nextIndex >= 0 ? facts.stages[nextIndex] : null
  const tone = state.error ? 'error' : facts && facts.current ? 'active' : 'idle'
  useEffect(() => {
    const syncMode = () => setMode(readPulseMode())
    window.addEventListener(PULSE_EVENT, syncMode)
    return () => window.removeEventListener(PULSE_EVENT, syncMode)
  }, [])
  useEffect(() => {
    if (!open || mode !== 'top') return undefined
    const update = () => {
      const node = wrapRef.current
      if (!node) return
      const rect = node.getBoundingClientRect()
      setAnchor({ top: Math.round(rect.bottom + 8), right: Math.round(Math.max(8, window.innerWidth - rect.right)) })
    }
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [open, mode])
  useEffect(() => {
    if (!open || mode !== 'top') return undefined
    const onKey = (event) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, mode, setOpen])
  const changeMode = (next) => {
    setMode(next)
    try {
      window.localStorage.setItem(PULSE_MODE_KEY, next)
    } catch {
      /* ignore */
    }
    emitPulse(true)
  }
  return h(
    'div',
    { className: 'ddj-pulse-wrap', ref: wrapRef },
    h(StyleSheet),
    h(
      'button',
      {
        type: 'button',
        className: 'ddj-pulse-bar',
        'aria-expanded': String(open),
        'aria-label': open ? '收起叮咚鸡研究条' : '展开叮咚鸡研究条',
        title: '叮咚鸡研究条：' + (nextStage ? '建议阶段 ' + nextStage.title : '读取项目状态'),
        onClick: () => setOpen(!open),
      },
      h('span', { className: 'ddj-pulse-dot', 'data-state': tone }),
      h('span', { className: 'ddj-pulse-name' }, '叮咚鸡'),
      h('span', { className: 'ddj-pulse-text' }, facts ? (nextStage ? '建议：' + nextStage.title : '研究闭环') + ' · ' + facts.done + '/' + facts.steps.length : state.loading ? '读取中…' : '未连接'),
      h(
        'span',
        { className: 'ddj-pulse-mini', 'aria-hidden': 'true' },
        facts
          ? facts.stages.map((stage, index) =>
              h('i', { key: stage.id, 'data-state': index === nextIndex ? 'next' : index < nextIndex ? 'done' : 'todo' }),
            )
          : h('i', { 'data-state': 'todo' }),
      ),
      h('span', { className: 'ddj-pulse-caret', 'aria-hidden': 'true' }, open ? '▴' : '▾'),
    ),
    open && mode === 'top' && anchor
      ? h(
          'div',
          { className: 'ddj-pulse-float', style: { position: 'fixed', top: anchor.top, right: anchor.right, zIndex: 80 } },
          h(PulsePanel, { facts, state, reload, mode, onMode: () => changeMode('flow'), onClose: () => setOpen(false) }),
        )
      : null,
  )
}

/** 流式停靠：注册在对话输入区上方，展开时挤压聊天视口。 */
function ConversationPulseDock(props) {
  const sessionId = props && props.sessionId
  const [open, setOpen] = usePulseOpen()
  const [mode, setMode] = useState(readPulseMode)
  const { state, reload } = useResearchPulse()
  useEffect(() => {
    if (!open || mode !== 'flow') return undefined
    const onKey = (event) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, mode, setOpen])
  useEffect(() => {
    const onToggle = () => setMode(readPulseMode())
    window.addEventListener(PULSE_EVENT, onToggle)
    return () => window.removeEventListener(PULSE_EVENT, onToggle)
  }, [])
  if (!open || mode !== 'flow') return null
  return h(
    'div',
    { className: 'ddj-pulse-dock' },
    h(PulsePanel, {
      facts: pulseFacts(state),
      state,
      reload,
      mode,
      onMode: () => {
        try {
          window.localStorage.setItem(PULSE_MODE_KEY, 'top')
        } catch {
          /* ignore */
        }
        setMode('top')
        emitPulse(true)
      },
      onClose: () => setOpen(false),
    }),
  )
}

// ── 右侧栏：项目仪表盘与项目库 ───────────────────────────────────────────

function rightbarNavigate(tabKind) {
  return (moduleId) => {
    const map = {
      results: 'ddj-conclusions',
      literature: 'ddj-literature',
      plots: 'ddj-figures',
      manuscript: 'ddj-manuscript',
      kb: 'ddj-project-kb',
    }
    runtime.openTab(map[moduleId] || tabKind || 'ddj-dashboard')
  }
}

/** 仪表盘：闭环驾驶舱（科学问题 → 计划管线 → 结论成果 → 后续再研究）。 */
function DashboardRing({ percent, label }) {
  return h(
    'div',
    { className: 'ddj-dash-ring', style: { '--ddj-dash-p': String(Math.max(0, Math.min(100, percent))) } },
    h('span', null, label !== undefined ? label : percent + '%'),
  )
}

// 项目体检：等级排序与图标（level ∈ critical|warn|info|ok）
const INTAKE_LEVEL_RANK = { critical: 0, warn: 1, info: 2, ok: 3 }
const INTAKE_LEVEL_META = {
  critical: { icon: '⛔', label: '严重' },
  warn: { icon: '⚠️', label: '提醒' },
  info: { icon: 'ℹ️', label: '提示' },
  ok: { icon: '✅', label: '通过' },
}

function DashboardBody(props) {
  const sessionId = props && props.sessionId
  const [tick, setTick] = useState(0)
  const health = useBackendHealth()
  const healthWasDown = useRef(false)
  useEffect(() => {
    if (!health.ok) healthWasDown.current = true
    else if (healthWasDown.current) {
      healthWasDown.current = false
      setTick((value) => value + 1)
    }
  }, [health.ok])
  const [dash, setDash] = useState({ loading: true, error: null })
  const [lastUpdated, setLastUpdated] = useState(0)
  const [openPipeline, setOpenPipeline] = useState(true)
  const [openAudit, setOpenAudit] = useState(false)
  const [openRemote, setOpenRemote] = useState(false)
  const [remote, setRemote] = useState(null)
  const [remoteNote, setRemoteNote] = useState('')
  const [remoteTick, setRemoteTick] = useState(0)
  const [openResults, setOpenResults] = useState(true)
  const [openContinuation, setOpenContinuation] = useState(true)
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState('')
  // 科学问题 CRUD（发散 / 讨论 / 定稿）——后端写接口在 POST /api/questions/* 下。
  const [qSeed, setQSeed] = useState('')
  const [qBusy, setQBusy] = useState('')
  const [qError, setQError] = useState('')
  const [qNote, setQNote] = useState('')
  const [qRow, setQRow] = useState({ id: '', text: '', busy: '', error: '' })
  // 任务计划（闭环第二环）：绑定 question 对象 → plans/create → schedule/preview
  const emptyTask = () => ({ title: '', executor: 'stats_report' })
  const [planDraft, setPlanDraft] = useState({ clusterId: '', title: '', tasks: [emptyTask()] })
  const [planBusy, setPlanBusy] = useState('')
  const [planError, setPlanError] = useState('')
  const [planNote, setPlanNote] = useState('')
  const [planPreview, setPlanPreview] = useState({ id: '', loading: false, data: null, error: '' })
  // 项目体检（GET /api/project/audit）：独立取数，**不进 20s 轮询**（187 文件扫描 + RIS 解析很重）。
  // 只在卡片挂载、点「重新体检」、补登记成功后各取一次。
  const [intake, setIntake] = useState({ loading: true, data: null, error: '', at: 0 })
  const [intakeTick, setIntakeTick] = useState(0)
  const [syncBusy, setSyncBusy] = useState(false)
  const [syncResult, setSyncResult] = useState(null)
  const [syncError, setSyncError] = useState('')
  const [openChecks, setOpenChecks] = useState({})
  useEffect(() => {
    let alive = true
    setDash((prev) => Object.assign({}, prev, { loading: true }))
    // 逐路 settle：单个接口失败只影响对应卡片，其余照常渲染；失败原因保留到 dash.failures 并在标题下展示。
    const settle = (name, promise) =>
      promise.then((data) => ({ ok: true, name, data })).catch((error) => ({ ok: false, name, error }))
    Promise.all([
      settle('闭环快照（管线 / 科学问题 / 计划对象 / 调度 / 结论）', sharedPulse(tick > 0)),
      settle('/api/runs', ddjApi('/api/runs')),
      settle('/api/audit/citations', ddjApi('/api/audit/citations')),
      settle('/api/audit/conclusions', ddjApi('/api/audit/conclusions')),
      settle('/api/audit/figures', ddjApi('/api/audit/figures')),
    ]).then((results) => {
      if (!alive) return
      const [pulse, runs, citations, conclusionAudit, figureAudit] = results
      const failed = results.filter((item) => !item.ok)
      const snapshot = pulse.ok ? pulse.data : null
      setLastUpdated(Date.now())
      setDash({
        loading: false,
        error: failed.length === results.length ? new Error('控制面未返回任何数据') : null,
        failures: failed.map((item) => ({
          name: item.name,
          message: String((item.error && (item.error.message || item.error)) || '请求失败'),
        })),
        pipeline: (snapshot && snapshot.pipeline) || null,
        workspace: (snapshot && snapshot.workspace) || '',
        // 场景/步骤元信息随 pulse 快照而来（见 fetchPulseData），步骤只读面板与场景提示要用。
        pipelineMeta: (snapshot && snapshot.pipelineMeta) || null,
        questions: (snapshot && snapshot.questions) || [],
        summary: (snapshot && snapshot.summary) || null,
        gate: (snapshot && snapshot.gate) || null,
        objects: (snapshot && snapshot.objects) || [],
        schedule: (snapshot && snapshot.schedule && snapshot.schedule.job) || null,
        conclusions: (snapshot && snapshot.conclusions) || [],
        runs: (runs.ok && runs.data && runs.data.runs) || [],
        citations: (citations.ok && citations.data) || null,
        conclusionAudit: (conclusionAudit.ok && conclusionAudit.data) || null,
        figureAudit: (figureAudit.ok && figureAudit.data) || null,
      })
    })
    return () => {
      alive = false
    }
  }, [tick])
  // 项目体检：独立 effect，只依赖 intakeTick（挂载 1 次 / 手动刷新 / 补登记成功后各 1 次），不与 20s 轮询共用。
  useEffect(() => {
    let alive = true
    setIntake((prev) => Object.assign({}, prev, { loading: true, error: '' }))
    ddjApi('/api/project/audit', { timeoutMs: 60000, retry: 1 })
      .then((data) => {
        if (!alive) return
        setIntake({ loading: false, data: data || null, error: '', at: Date.now() })
      })
      .catch((error) => {
        if (!alive) return
        setIntake((prev) => ({ loading: false, data: prev.data, error: apiFailureText(error), at: Date.now() }))
      })
    return () => {
      alive = false
    }
  }, [intakeTick])
  const refreshIntake = () => setIntakeTick((value) => value + 1)
  const runProjectSync = async () => {
    // 危险/长操作：只写元数据（RIS→知识库、产物→manifest、重算摘要），但要先确认，且可能 30s+
    if (!window.confirm('补登记只写元数据：RIS → 知识库 papers、产物 → artifact_manifest.json、重算摘要；不改任何科研数据与手稿内容。\n\n大项目可能耗时 30 秒以上，期间请勿关闭面板。确定继续？')) return
    setSyncBusy(true)
    setSyncError('')
    setSyncResult(null)
    const result = await ddjPost('/api/project/sync', { ris: true, manifest: true, digest: true })
    setSyncBusy(false)
    if (!result.ok) {
      setSyncError(failureTextFrom(result))
      return
    }
    setSyncResult(result.data || null)
    refreshIntake()      // 补登记后重新体检一次，让徽章与列表反映最新状态
  }
  const reload = () => setTick((value) => value + 1)
  const refreshRemote = () => setRemoteTick((value) => value + 1)
  useEffect(() => {
    let alive = true
    const load = async () => {
      let data = null
      let failure = null
      try {
        data = await ddjApi('/api/remote/status')
      } catch (error) {
        failure = error
      }
      if (!data) {
        // 后端更新前/后端暂时无响应时回退 Host 本地状态（重启 DSH 后可用）。
        try {
          const response = await fetch('/ddj-host/remote/status', { headers: { accept: 'application/json', 'x-ddj-workbench': '1' } })
          if (response.ok) data = await response.json()
        } catch {
          /* ignore fallback failure */
        }
      }
      if (!alive) return
      setRemote(data || { ok: false, installed: false, error: String((failure && (failure.message || failure)) || '远程状态不可读') })
    }
    load()
    const timer = setInterval(() => {
      if (!document.hidden) load()
    }, 20000)
    window.addEventListener('focus', load)
    return () => {
      alive = false
      clearInterval(timer)
      window.removeEventListener('focus', load)
    }
  }, [remoteTick])
  // 注意：右栏 tab 以 keepMounted 保留，切换会话后 props.sessionId 可能是旧会话；
  // 工作区同步只由对话区的 strip/dock 发起，这里仅监听事件刷新数据。
  useEffect(() => {
    const onWorkspace = () => setTick((value) => value + 1)
    window.addEventListener(WORKSPACE_EVENT, onWorkspace)
    return () => window.removeEventListener(WORKSPACE_EVENT, onWorkspace)
  }, [])
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) setTick((value) => value + 1)
    }, 20000)
    return () => clearInterval(timer)
  }, [])
  const callPipeline = async (path, body, label, confirmText) => {
    if (busy) return
    if (confirmText && !window.confirm(confirmText)) return
    setBusy(label)
    setNote('')
    try {
      const result = await ddjApi(path, { method: 'POST', body: body || {} })
      if (result && result.ok === false) throw new Error(result.message || result.error || '操作失败')
      setNote(label + '完成')
      reload()
    } catch (error) {
      setNote(label + '失败：' + String((error && error.message) || error))
    } finally {
      setBusy('')
    }
  }
  // ── 科学问题 CRUD（发散 / 讨论 / 定稿）────────────────────────────────
  const questionObjects = (dash.objects || []).filter((item) => item.type === 'question' || item.type === 'idea' || item.type === 'question_cluster')
  const planObjects = (dash.objects || []).filter((item) => item.type === 'plan')

  const divergeQuestions = async () => {
    const seed = String(qSeed || '').trim()
    setQError('')
    setQNote('')
    if (seed.length < 4) {
      setQError('请至少输入 4 个字符的研究构想（后端要求 seed ≥ 4 字）')
      return
    }
    setQBusy('diverge')
    const result = await ddjPost('/api/questions/diverge', { seed })
    setQBusy('')
    if (!result.ok) {
      setQError(failureTextFrom(result))
      return
    }
    const created = (result.data && result.data.questions) || []
    setQSeed('')
    setQNote(`已发散 ${created.length} 个问题（1 个主问题 + 草案，均进入讨论态）`)
    reload()
    requestPulseRefresh()
  }

  const discussQuestion = async (item) => {
    const text = String(qRow.text || '').trim()
    if (!text) {
      setQRow({ id: item.id, text, busy: '', error: '请先写一行讨论内容' })
      return
    }
    setQRow({ id: item.id, text, busy: 'discuss', error: '' })
    const result = await ddjPost('/api/questions/discuss', { id: item.id, text })
    if (!result.ok) {
      setQRow({ id: item.id, text, busy: '', error: failureTextFrom(result) })
      return
    }
    setQRow({ id: '', text: '', busy: '', error: '' })
    setQNote('讨论已记录（该问题版本 +1，已刷新）')
    reload()
    requestPulseRefresh()
  }

  const setQuestionStatus = async (item, status) => {
    const statement = String(item.statement || item.title || '').trim()
    if (statement.length < 8) {
      setQError('该问题描述少于 8 个字符，后端会拒绝；请先在对话中补全问题陈述')
      return
    }
    setQBusy('status:' + item.id)
    setQError('')
    setQNote('')
    const submit = (version) => ddjPost('/api/questions/upsert', {
      id: item.id,
      expected_version: version,
      payload: { statement, status },
    })
    let result = await submit(item.version)
    // 讨论/编辑都会让 version +1：后端回 stale_object_version 时用 current_version 重试一次（不删重建）
    const staleVersion = !result.ok && result.data && result.data.error === 'stale_object_version' && result.data.current_version !== undefined
    if (staleVersion) {
      result = await submit(result.data.current_version)
    }
    setQBusy('')
    if (!result.ok) {
      setQError(failureTextFrom(result) + (staleVersion ? '（已用后端返回的 current_version 重试一次）' : ''))
      return
    }
    setQNote(status === 'agreed' ? '已定稿（版本已前进，gate 随下次刷新更新）' : status === 'parked' ? '已搁置' : '状态已更新')
    reload()
    requestPulseRefresh()
  }

  // ── 任务计划（闭环第二环）──────────────────────────────────────────────
  const updatePlanTask = (index, patch) =>
    setPlanDraft((prev) => Object.assign({}, prev, {
      tasks: prev.tasks.map((task, idx) => (idx === index ? Object.assign({}, task, patch) : task)),
    }))
  const addPlanTask = () => setPlanDraft((prev) => Object.assign({}, prev, { tasks: prev.tasks.concat([emptyTask()]) }))
  const removePlanTask = (index) =>
    setPlanDraft((prev) => Object.assign({}, prev, {
      tasks: prev.tasks.length > 1 ? prev.tasks.filter((task, idx) => idx !== index) : prev.tasks,
    }))

  const createPlan = async () => {
    const title = String(planDraft.title || '').trim()
    const clusterId = String(planDraft.clusterId || '')
    const tasks = planDraft.tasks
      .map((task) => ({ title: String(task.title || '').trim(), executor: task.executor || 'stats_report', depends_on: [] }))
      .filter((task) => task.title)
    setPlanError('')
    setPlanNote('')
    if (!clusterId) {
      setPlanError('请先选择绑定的科学问题对象（cluster_id 必须来自 /api/v1/research/objects?type=question）')
      return
    }
    if (title.length < 8) {
      setPlanError('计划标题至少 8 个字符（后端限制）')
      return
    }
    if (!tasks.length) {
      setPlanError('至少需要一个任务')
      return
    }
    if (tasks.some((task) => task.title.length < 3)) {
      setPlanError('每个任务标题至少 3 个字符（后端限制）')
      return
    }
    setPlanBusy('create')
    const result = await ddjPost('/api/v1/research/plans/create', { title, cluster_id: clusterId, tasks })
    setPlanBusy('')
    if (!result.ok) {
      setPlanError(failureTextFrom(result))
      return
    }
    const planId = String((result.data && result.data.plan && result.data.plan.id) || '')
    const taskCount = ((result.data && result.data.tasks) || []).length
    setPlanNote('计划已创建：' + planId.slice(0, 8) + '…（' + taskCount + ' 个任务）')
    setPlanDraft({ clusterId: '', title: '', tasks: [emptyTask()] })
    reload()
    requestPulseRefresh()
  }

  const previewPlan = async (plan) => {
    setPlanPreview({ id: plan.id, loading: true, data: null, error: '' })
    try {
      const data = await ddjApi('/api/v1/research/schedule/preview?plan_id=' + encodeURIComponent(plan.id))
      setPlanPreview({ id: plan.id, loading: false, data: data, error: '' })
    } catch (error) {
      setPlanPreview({ id: plan.id, loading: false, data: null, error: apiFailureText(error) })
    }
  }

  const copyText = async (text, what) => {
    try {
      await navigator.clipboard.writeText(text)
      setRemoteNote(what + '已复制')
    } catch {
      setRemoteNote(what + '复制失败，请手动选择文本')
    }
  }
  const openRemotePanel = () => {
    try {
      const candidates = Array.from(document.querySelectorAll('[class*="dshRemoteSidebarEntry"], [data-dsh-remote-entry]'))
      const target = candidates.find((element) => element && element.offsetParent !== null) || candidates[0]
      if (target && typeof target.click === 'function') {
        target.click()
        setRemoteNote('已打开 Remote 面板')
        return
      }
    } catch {
      /* fall through */
    }
    setRemoteNote('未找到 Remote 入口：请点左下角 Remote 按钮；若尚未出现，请重启一次 DSH Desktop 让插件 UI 完整加载。')
  }
  const remoteSteps = () =>
    [
      'dsh-Go 任意网络连接本机 DSH-叮咚鸡：',
      '1. 手机 dsh-Go → 远程主机 → 选择 DSH Remote',
      '2. 用与电脑相同的账号登录',
      '3. 在在线主机列表选择本机（' + String((remote && remote.deviceName) || '当前 Mac') + '）',
      '4. 连接后打开网页版，即可使用完整叮咚鸡界面',
      '浏览器：https://dsh.r2049.cn（同账号登录后选择本机）',
      '无需公网 IP 或端口映射。',
    ].join('\n')
  if (dash.loading && !dash.pipeline && !dash.questions) {
    return h('div', { className: 'ddj-root' }, h(StyleSheet), h('div', { className: 'ddj-rb' }, h(Spinner)))
  }
  if (dash.error) {
    return h('div', { className: 'ddj-root' }, h(StyleSheet), h('div', { className: 'ddj-rb' }, h(ErrorBox, { error: dash.error, onRetry: reload })))
  }
  const pipeline = dash.pipeline || {}
  const steps = pipeline.steps || []
  const current = steps.find((step) => step.id === pipeline.current_step)
  const currentIndex = steps.findIndex((step) => step.id === pipeline.current_step)
  const done = steps.filter((step) => step.status === 'done').length
  const pct = steps.length ? Math.round((done / steps.length) * 100) : 0
  const hard = pipeline.enforcement_mode === 'hard'
  // /api/pipeline/status 顶层的场景/步骤元信息（不在 pipeline 对象里）
  const pipelineMeta = dash.pipelineMeta || null
  // ── 项目体检（独立数据源，不进 20s 轮询）──
  const intakeData = intake.data || null
  const intakeCounts = (intakeData && intakeData.counts) || {}
  const intakeSummary = (intakeData && intakeData.summary) || {}
  const intakeCritical = Number(intakeSummary.critical != null ? intakeSummary.critical : intakeCounts.critical || 0)
  const intakeWarn = Number(intakeSummary.warn != null ? intakeSummary.warn : intakeCounts.warn || 0)
  const intakeOk = Number(intakeSummary.ok != null ? intakeSummary.ok : intakeCounts.ok || 0)
  const intakeInfo = Number(intakeSummary.info != null ? intakeSummary.info : intakeCounts.info || 0)
  const intakePipeline = (intakeData && intakeData.pipeline) || null
  const intakeChecks = (intakeData && Array.isArray(intakeData.checks) ? intakeData.checks.slice() : [])
    .sort((left, right) => (INTAKE_LEVEL_RANK[left.level] == null ? 9 : INTAKE_LEVEL_RANK[left.level]) - (INTAKE_LEVEL_RANK[right.level] == null ? 9 : INTAKE_LEVEL_RANK[right.level]))

  const plans = dash.objects.filter((item) => item.type === 'plan' || item.payload?.workflow_kind === 'plan')
  const continuations = dash.objects.filter((item) => item.payload && item.payload.workflow_kind === 'continuation')
  const questions = dash.questions
  const summary = dash.summary || {}
  const gate = dash.gate || {}
  const claims = dash.conclusions
  const supported = claims.filter((item) => item.status === 'supported').length
  const unresolved = claims.length - supported
  const citations = dash.citations || null
  const citationCounts = (dash.citations && dash.citations.counts) || {}
  const citationPassed = !!(dash.citations && dash.citations.passed)
  const conclusionIssues = (dash.conclusionAudit && dash.conclusionAudit.summary) || {}
  const figureSummary = (dash.figureAudit && dash.figureAudit.summary) || {}
  const conclusionProblemCount = Number(conclusionIssues.no_evidence || 0) + Number(conclusionIssues.stale_evidence || 0) + Number(conclusionIssues.supported_unsafe || 0)
  const conclusionIssueRows = (dash.conclusionAudit && dash.conclusionAudit.details) || []
  const figureProblemCount = Number(figureSummary.visual_issues || 0) + Number(figureSummary.data_issues || 0)
  const figureRows = (dash.figureAudit && dash.figureAudit.figures) || []
  const citationTotal = Object.values(citationCounts).reduce((sum, value) => sum + (Number(value) || 0), 0)
  const marks = { agreed: ['☑', 'ok'], resolved: ['☑', 'ok'], discussing: ['◐', 'warn'], parked: ['☐', 'idle'] }
  const remotePeers = (remote && remote.peers) || []
  const remoteOnline = !!(remote && remote.installed && remote.controlOnline)
  const formatRemoteTime = (value) => {
    const date = new Date(String(value || ''))
    return Number.isNaN(date.getTime()) ? String(value || '') : date.toLocaleString('zh-CN', { hour12: false })
  }
  const todo = questions
    .filter((item) => item.status !== 'resolved')
    .sort((left, right) => {
      const rank = { discussing: 0, agreed: 1, parked: 2 }
      return (rank[left.status] ?? 3) - (rank[right.status] ?? 3)
    })
  const nextSteps = steps.slice(currentIndex + 1, currentIndex + 3)
  const loop = [
    { id: 'questions', icon: '💡', title: '科学问题', value: String(summary.total || questions.length || 0), sub: `${summary.agreed || 0} 定稿 · ${summary.discussing || 0} 讨论中` },
    { id: 'plans', icon: '🛤️', title: '计划管线', value: steps.length ? `${done}/${steps.length}` : '未启动', sub: current ? `当前：${current.label}` : `${plans.length} 个任务计划` },
    { id: 'results', icon: '🎯', title: '结论成果', value: String(claims.length), sub: `${supported} 已支持 · ${unresolved} 待复核` },
    { id: 'continuation', icon: '🧭', title: '后续再研究', value: String(continuations.length), sub: continuations.length ? '有后续草稿待推进' : '由结论开启下一轮' },
  ]
  const activeIndex = !gate.ok ? 0 : pct < 100 ? 1 : !claims.length || unresolved > 0 ? 2 : 3
  return h(
    'div',
    { className: 'ddj-root' },
    h(StyleSheet),
    h(
      'div',
      { className: 'ddj-rb ddj-dash' },
      h(
        'div',
        { className: 'ddj-dash-head' },
        h(
          'div',
          { className: 'ddj-dash-title' },
          h('b', null, pipeline.project || dash.workspace || '当前项目'),
          h('small', null, `${pipeline.scenario || '未启动管线'} · ${hard ? '硬约束' : '软约束'}`),
        ),
        h('div', { className: 'ddj-dash-head-actions' }, remote && remote.activePeers > 0 ? h('span', { className: 'ddj-dash-live', 'data-connection': 'ok', title: 'DSH Remote 远程会话：' + remotePeers.map((peer) => peer.name || peer.platform).join('、') }, h('i', { 'aria-hidden': 'true' }), '远程 ' + remote.activePeers) : null, h('span', { className: 'ddj-dash-live', 'data-connection': health.ok ? 'ok' : 'down', title: health.ok ? ('后端连接正常；工作区每 15 秒校验，状态每 20 秒刷新' + (lastUpdated ? '；最近 ' + new Date(lastUpdated).toLocaleTimeString('zh-CN', { hour12: false }) : '')) : ('后端连接异常，自动重连中：' + String((health.detail && health.detail.error) || 'network error')) }, h('i', { 'aria-hidden': 'true' }), health.ok ? '实时' : '重连中…'), h('button', { type: 'button', className: 'ddj-pulse-icon', title: '同步当前会话工作区并刷新数据（等价于原来的 ⇄ + ↻）', onClick: () => { void syncWorkspaceFromSession(readActiveSessionId() || sessionId, true, 'dashboard-refresh'); reload() } }, '⇄'), h('button', { type: 'button', className: 'ddj-pulse-icon', title: '在对话中继续', onClick: () => runtime.openChat() }, '💬')),
      ),
      dash.failures && dash.failures.length
        ? h(
            'div',
            { className: 'ddj-dash-failures', role: 'status', title: '其余卡片仍按已取到的数据渲染；点 ↻ 重试' },
            h('b', null, `${dash.failures.length} 项数据加载失败`),
            h('ul', null, dash.failures.map((item) => h('li', { key: item.name }, `${item.name}：${item.message}`))),
          )
        : null,
      h(
        'div',
        { className: 'ddj-dash-loop', style: { '--ddj-loop-p': Math.round((activeIndex / 3) * 100) + '%' } },
        loop.map((item, index) =>
          h(
            'button',
            {
              key: item.id,
              type: 'button',
              className: 'ddj-dash-node',
              'data-active': String(index === activeIndex),
              'data-done': String(index < activeIndex),
              title: item.title + '：' + item.sub,
              onClick: () => {
                if (item.id === 'results') runtime.openTab('ddj-conclusions')
                else if (item.id === 'continuation') runtime.openTab('ddj-manuscript')
                else runtime.openChat()
              },
            },
            h('span', { className: 'ddj-dash-node-dot', 'aria-hidden': 'true' }, item.icon),
            h('span', { className: 'ddj-dash-node-num' }, item.value),
            h('span', { className: 'ddj-dash-node-title' }, item.title),
            h('span', { className: 'ddj-dash-node-sub' }, item.sub),
          ),
        ),
      ),
      h(
        'div',
        { className: 'ddj-dash-card' },
        h(
          'div',
          { className: 'ddj-dash-card-head' },
          h('div', { className: 'ddj-dash-card-title' }, h('span', { className: 'ddj-dash-card-icon', 'aria-hidden': 'true' }, '💡'), h('b', null, '科学问题 · 待办')),
          h(
            'div',
            { className: 'ddj-row' },
            gate.ok ? h(Chip, { tone: 'ok' }, '门槛通过') : h(Chip, { tone: 'warn' }, '门槛未通过'),
          ),
        ),
        gate.ok
          ? null
          : h(
              'ul',
              { className: 'ddj-dash-gate' },
              (gate.missing || []).slice(0, 2).map((text, index) => h('li', { key: index }, String(text))),
            ),
        todo.length
          ? h(
              'ul',
              { className: 'ddj-dash-todo' },
              todo.slice(0, 8).map((item) => {
                const mark = marks[item.status] || ['☐', 'idle']
                const discussions = Array.isArray(item.discussion) ? item.discussion.length : Number(item.discussion_count || 0)
                const evidence = Array.isArray(item.evidence) ? item.evidence.length : Number(item.evidence_count || 0)
                const rowOpen = qRow.id === item.id
                const statusBusy = qBusy === 'status:' + item.id
                return h(
                  'li',
                  { key: item.id, 'data-status': item.status || 'pending' },
                  h('span', { className: 'ddj-dash-todo-mark', 'data-tone': mark[1] }, mark[0]),
                  h(
                    'span',
                    { className: 'ddj-dash-todo-copy' },
                    h('b', null, String(item.statement || item.title || item.id || '')),
                    h('small', null, `${{ discussing: '讨论中', agreed: '已定稿', parked: '已搁置', resolved: '已解决' }[item.status] || item.status || '待开始'} · v${item.version || 1}${discussions ? ' · ' + discussions + ' 条讨论' : ' · 尚无讨论'}${evidence ? ' · ' + evidence + ' 条证据' : ''}${item.stale_evidence ? ' · 证据失效' : ''}`),
                    h(
                      'span',
                      { className: 'ddj-dash-q-actions' },
                      h(Btn, { variant: 'ghost', disabled: statusBusy || !!qBusy, title: '定稿：POST /api/questions/upsert（status=agreed，自动带最新 version）', onClick: () => setQuestionStatus(item, 'agreed') }, statusBusy ? '提交中…' : '定稿'),
                      item.status === 'parked'
                        ? h(Btn, { variant: 'ghost', disabled: statusBusy || !!qBusy, title: '恢复讨论：status=discussing', onClick: () => setQuestionStatus(item, 'discussing') }, '恢复讨论')
                        : h(Btn, { variant: 'ghost', disabled: statusBusy || !!qBusy, title: '搁置：status=parked', onClick: () => setQuestionStatus(item, 'parked') }, '搁置'),
                      h(
                        Btn,
                        {
                          variant: 'ghost',
                          onClick: () => setQRow(rowOpen ? { id: '', text: '', busy: '', error: '' } : { id: item.id, text: '', busy: '', error: '' }),
                        },
                        rowOpen ? '收起' : '讨论',
                      ),
                    ),
                    rowOpen
                      ? h(
                          'span',
                          { className: 'ddj-dash-q-discuss' },
                          h('input', {
                            value: qRow.text,
                            placeholder: '写一行讨论（≥2 字），提交后该问题版本 +1',
                            onChange: (event) => setQRow({ id: item.id, text: event.target.value, busy: '', error: '' }),
                            onKeyDown: (event) => {
                              if (event.key === 'Enter') void discussQuestion(item)
                            },
                          }),
                          h(Btn, { variant: 'primary', disabled: qRow.busy === 'discuss', onClick: () => void discussQuestion(item) }, qRow.busy === 'discuss' ? '提交中…' : '提交讨论'),
                          qRow.error ? h('span', { className: 'ddj-muted ddj-dash-warn' }, qRow.error) : null,
                        )
                      : null,
                  ),
                )
              }),
            )
          : h('p', { className: 'ddj-dash-foot' }, '还没有科学问题：在下面输入一句研究构想并「发散」，会生成 1 个主问题 + 6 个讨论草案。'),
        h(
          'div',
          { className: 'ddj-dash-q-new' },
          h('input', {
            value: qSeed,
            placeholder: '输入研究构想（≥4 字），发散成可讨论的问题清单',
            onChange: (event) => {
              setQSeed(event.target.value)
              setQError('')
            },
            onKeyDown: (event) => {
              if (event.key === 'Enter') void divergeQuestions()
            },
          }),
          h(Btn, { variant: 'primary', disabled: qBusy === 'diverge', onClick: () => void divergeQuestions() }, qBusy === 'diverge' ? '发散中…' : '发散'),
        ),
        qError ? h('p', { className: 'ddj-dash-foot ddj-dash-warn' }, '失败：' + qError) : null,
        qNote ? h('p', { className: 'ddj-dash-foot' }, qNote) : null,
        h('p', { className: 'ddj-dash-foot' }, `共 ${summary.total || 0} 个问题：${summary.agreed || 0} 定稿 · ${summary.discussing || 0} 讨论中 · ${summary.parked || 0} 已搁置 · ${summary.discussed || 0} 个有讨论。凭证据解决（resolved）仍需智能体执行 /api/questions/resolve。`),
      ),
      h(
        'div',
        { className: 'ddj-dash-card' },
        h(
          'div',
          { className: 'ddj-dash-card-head' },
          h(
            'div',
            { className: 'ddj-row' },
            h('b', null, '计划管线'),
            hard ? h(Chip, { tone: 'warn' }, '硬约束') : h(Chip, null, '软约束'),
          ),
          h('button', { type: 'button', className: 'ddj-pulse-section-toggle', 'data-toggle': 'pipeline', 'aria-expanded': String(openPipeline), title: openPipeline ? '收起管线详情' : '展开管线详情', onClick: () => setOpenPipeline((value) => !value) }, openPipeline ? '收起 ▴' : '展开 ▾'),
        ),
        h(
          'div',
          { className: 'ddj-dash-pipeline' },
          h(DashboardRing, { percent: pct }),
          h(
            'div',
            { className: 'ddj-dash-pipeline-copy' },
            h('b', null, current ? current.label : '尚未启动'),
            h('small', null, `${plans.length} 个任务计划 · ${done}/${steps.length} 步完成 · ${dash.schedule ? '调度：' + String(dash.schedule.status || '进行中') : '未调度'}`),
            h('div', { className: 'ddj-dash-track' }, h('i', { style: { width: pct + '%' } })),
          ),
        ),
        nextSteps.length ? h('div', { className: 'ddj-dash-next' }, h('span', { className: 'ddj-dash-muted' }, '后续'), nextSteps.map((step) => h(Chip, { key: step.id }, step.label))) : null,
        openPipeline
          ? h(
              'div',
              { className: 'ddj-dash-detail' },
              h(
                'div',
                { className: 'ddj-dash-controls' },
                h(Btn, { variant: 'primary', disabled: !!busy, onClick: () => callPipeline('/api/pipeline/advance', { expected_version: pipeline.state_version }, '推进') }, '推进'),
                // 回退/重开都是危险操作：加二次确认（推进不加）
                h(Btn, { variant: 'ghost', disabled: !!busy, onClick: () => callPipeline('/api/pipeline/rollback', {}, '回退', '回退一步会撤销当前步骤的完成状态，确定继续？') }, '回退'),
                h(Btn, { variant: 'ghost', disabled: !!busy || !pipeline.current_step, onClick: () => callPipeline('/api/pipeline/reopen', { step_id: pipeline.current_step }, '重开', '重开当前步骤会把已完成步骤重新打开，确定继续？') }, '重开当前'),
                // 软/硬约束合并为一个切换按钮：显示当前模式，点击切到另一种；切向硬约束保留确认
                hard
                  ? h(Btn, { variant: 'ghost', disabled: !!busy, title: '当前：硬约束 → 点击切回软约束', onClick: () => callPipeline('/api/pipeline/set-mode', { mode: 'soft' }, '切软约束') }, '约束：硬（点击切软）')
                  : h(Btn, { disabled: !!busy, title: '当前：软约束 → 点击切硬约束', onClick: () => callPipeline('/api/pipeline/set-mode', { mode: 'hard' }, '切硬约束', '硬约束会锁定步骤编辑与计划修改。继续？') }, '约束：软（点击切硬）'),
              ),
              // 场景模板告警：scenario_supported === false 时，草稿步骤不受场景门禁约束。
              pipelineMeta && pipelineMeta.supported === false
                ? h(
                    'p',
                    { className: 'ddj-dash-scenario-warn' },
                    `当前场景「${pipelineMeta.scenario || '未命名'}」没有内置模板：草稿步骤无场景门禁，allowed/blocked 路径不受约束；` +
                      (pipelineMeta.warning ? `后端提示：${pipelineMeta.warning}` : '请确认步骤与验收条件由人工把关。'),
                  )
                : null,
              h(
                'ol',
                { className: 'ddj-dash-steps' },
                steps.map((step, index) =>
                  h(
                    'li',
                    { key: step.id, 'data-status': step.status },
                    h('span', { className: 'ddj-dash-step-mark', 'aria-hidden': 'true' }, step.status === 'done' ? '✓' : step.status === 'current' || step.status === 'active' ? '▶' : '○'),
                    h(
                      'div',
                      { className: 'ddj-dash-step-copy' },
                      h('b', null, step.label || step.id),
                      h('small', null, [step.module, String(index + 1) + '/' + steps.length, step.status === 'current' || step.status === 'active' ? '当前' : step.status === 'done' ? '已完成' : '待开始'].filter(Boolean).join(' · ')),
                    ),
                  ),
                ),
              ),
              current && current.required_artifacts && current.required_artifacts.length ? h('p', { className: 'ddj-dash-foot' }, '当前步骤必需产物：' + current.required_artifacts.join('、')) : null,
              h(
                'p',
                { className: 'ddj-dash-foot' },
                `步骤统计（/api/pipeline/status）：共 ${pipelineMeta && pipelineMeta.stepsTotal !== undefined ? pipelineMeta.stepsTotal : steps.length} 步` +
                  `${pipelineMeta && pipelineMeta.stepsWithArtifacts !== undefined ? ' · 已有产物 ' + pipelineMeta.stepsWithArtifacts + ' 步' : ''}` +
                  `${pipelineMeta && pipelineMeta.customSteps ? ' · 自定义 ' + pipelineMeta.customSteps + ' 步' : ''}` +
                  ` · 场景模板：${pipelineMeta && pipelineMeta.supported === false ? '无内置模板' : '有内置模板'}。`,
              ),
              // 步骤编辑：本轮只读。接口存在，但写操作统一由 agent 执行（避免面板绕过验收/门禁）。
              h(
                'p',
                { className: 'ddj-dash-foot' },
                '步骤增删改由 agent 执行，面板不提供按钮：POST /api/pipeline/add-step · remove-step · move-step · update-step（改结构会影响门禁与验收，需在对话中确认后再执行）。',
              ),
              h(
                'div',
                { className: 'ddj-dash-plans' },
                h('p', { className: 'ddj-dash-foot' }, `任务计划（计划管线的一部分）：共 ${plans.length} 个`),
                plans.length
                  ? plans.slice(0, 6).map((plan) => {
                      const taskCount = plan.payload && plan.payload.task_count
                      const preview = planPreview.id === plan.id ? planPreview : null
                      const previewLoading = !!(preview && preview.loading)
                      return h(
                        'div',
                        { key: plan.id, className: 'ddj-dash-plan' },
                        h('b', null, String((plan.payload && plan.payload.title) || plan.title || plan.id || '')),
                        h('small', null, `${plan.status || 'draft'}${taskCount ? ' · ' + taskCount + ' 个任务' : ''} · id ${String(plan.id || '').slice(0, 8)}…`),
                        h(
                          'span',
                          { className: 'ddj-dash-q-actions' },
                          h(Btn, { variant: 'ghost', disabled: previewLoading, title: 'GET /api/v1/research/schedule/preview?plan_id=', onClick: () => void previewPlan(plan) }, previewLoading ? '预览中…' : '调度预览'),
                        ),
                        preview && preview.error ? h('small', { className: 'ddj-dash-warn' }, '预览失败：' + preview.error) : null,
                        preview && preview.data
                          ? h(
                              'div',
                              { className: 'ddj-dash-plan-preview' },
                              h('small', null, 'task_digest ' + String(preview.data.task_digest || '').slice(0, 16) + '… · model_required=' + String(!!preview.data.model_required)),
                              h('ol', { className: 'ddj-dash-mini' }, (preview.data.tasks || []).map((task, idx) => h('li', { key: idx }, `${task.title}（${task.executor || 'unassigned'}${(task.depends_on || []).length ? '，依赖 ' + task.depends_on.join(',') : ''}）`))),
                            )
                          : null,
                      )
                    })
                  : h('p', { className: 'ddj-dash-foot' }, '还没有任务计划：在下面绑定一个科学问题并创建（创建后点「调度预览」看 task_digest）。'),
                h(
                  'div',
                  { className: 'ddj-dash-plan-form' },
                  h(
                    'select',
                    {
                      value: planDraft.clusterId,
                      onChange: (event) => {
                        setPlanDraft(Object.assign({}, planDraft, { clusterId: event.target.value }))
                        setPlanError('')
                      },
                    },
                    h('option', { value: '' }, questionObjects.length ? '选择绑定的科学问题（cluster_id）…' : '没有可绑定的 question 对象（先发散问题）'),
                    questionObjects.map((q) => h('option', { key: q.id, value: q.id }, short(String((q.payload && q.payload.statement) || q.id || ''), 48))),
                  ),
                  h('input', {
                    value: planDraft.title,
                    placeholder: '计划标题（≥8 字）',
                    onChange: (event) => {
                      setPlanDraft(Object.assign({}, planDraft, { title: event.target.value }))
                      setPlanError('')
                    },
                  }),
                ),
                planDraft.tasks.map((task, index) =>
                  h(
                    'div',
                    { key: index, className: 'ddj-dash-plan-task' },
                    h('input', { value: task.title, placeholder: `任务 ${index + 1} 标题（≥3 字）`, onChange: (event) => updatePlanTask(index, { title: event.target.value }) }),
                    h(
                      'select',
                      { value: task.executor, onChange: (event) => updatePlanTask(index, { executor: event.target.value }) },
                      ['stats_report', 'figure_audit', 'citation_audit', 'codex_agent', 'conclusion_extract'].map((name) => h('option', { key: name, value: name }, name)),
                    ),
                    h(Btn, { variant: 'ghost', disabled: planDraft.tasks.length <= 1, title: '删除这个任务行', onClick: () => removePlanTask(index) }, '删'),
                  ),
                ),
                h(
                  'div',
                  { className: 'ddj-dash-q-actions' },
                  h(Btn, { variant: 'ghost', onClick: addPlanTask }, '+ 任务'),
                  h(Btn, { variant: 'primary', disabled: planBusy === 'create', onClick: () => void createPlan() }, planBusy === 'create' ? '创建中…' : '创建计划'),
                ),
                planError ? h('p', { className: 'ddj-dash-foot ddj-dash-warn' }, '失败：' + planError) : null,
                planNote ? h('p', { className: 'ddj-dash-foot' }, planNote) : null,
                h('p', { className: 'ddj-dash-foot' }, 'POST /api/v1/research/plans/create · GET /api/v1/research/schedule/preview?plan_id= ；调度启动（schedule/start）仍由 agent 执行。'),
              ),
              note ? h('p', { className: note.includes('失败') ? 'ddj-dash-foot ddj-dash-warn' : 'ddj-dash-foot' }, note) : null,
              h('p', { className: 'ddj-dash-foot' }, '推进/回退只改变管线状态，不替代产物复核与科学验收；计划创建与调度由智能体在对话中执行。'),
            )
          : null,
      ),
      h(
        'div',
        { className: 'ddj-dash-card', 'data-card': 'results' },
        h(
          'div',
          { className: 'ddj-dash-card-head' },
          h('div', { className: 'ddj-dash-card-title' }, h('span', { className: 'ddj-dash-card-icon', 'aria-hidden': 'true' }, '🎯'), h('b', null, '结论成果')),
          h(
            'div',
            { className: 'ddj-row' },
            h('button', { type: 'button', className: 'ddj-pulse-icon', title: '打开结论库', onClick: () => runtime.openTab('ddj-conclusions') }, '→'),
            h('button', { type: 'button', className: 'ddj-pulse-section-toggle', 'data-toggle': 'results', 'aria-expanded': String(openResults), title: openResults ? '收起结论成果' : '展开结论成果', onClick: () => setOpenResults((value) => !value) }, openResults ? '收起 ▴' : '展开 ▾'),
          ),
        ),
        openResults
          ? h(
              React.Fragment,
              null,
              h(
                'div',
                { className: 'ddj-dash-metrics' },
                h('span', null, h('b', null, String(claims.length)), ' 条结论'),
                h('span', null, h('b', null, String(supported)), ' 已支持'),
                h('span', { className: unresolved ? 'ddj-dash-warn' : undefined }, h('b', null, String(unresolved)), ' 待复核'),
              ),
              claims.length
                ? h(
                    'ul',
                    { className: 'ddj-dash-mini' },
                    claims.slice(0, 3).map((claim) =>
                      h('li', { key: claim.id }, h(Chip, { tone: claim.status === 'supported' ? 'ok' : 'warn' }, claim.status || 'candidate'), h('span', null, String(claim.statement || ''))),
                    ),
                  )
                : h('p', { className: 'ddj-dash-foot' }, '还没有结论成果；运行与证据由智能体整理后登记。'),
            )
          : h('p', { className: 'ddj-dash-foot' }, `${claims.length} 条结论 · ${unresolved} 条待复核`),
      ),
      h(
        'div',
        { className: 'ddj-dash-card', 'data-card': 'continuation' },
        h(
          'div',
          { className: 'ddj-dash-card-head' },
          h('div', { className: 'ddj-dash-card-title' }, h('span', { className: 'ddj-dash-card-icon', 'aria-hidden': 'true' }, '🧭'), h('b', null, '后续再研究')),
          h(
            'div',
            { className: 'ddj-row' },

            h('button', { type: 'button', className: 'ddj-pulse-section-toggle', 'data-toggle': 'continuation', 'aria-expanded': String(openContinuation), title: openContinuation ? '收起后续再研究' : '展开后续再研究', onClick: () => setOpenContinuation((value) => !value) }, openContinuation ? '收起 ▴' : '展开 ▾'),
          ),
        ),
        openContinuation ? (continuations.length
          ? h(
              'ul',
              { className: 'ddj-dash-mini' },
              continuations.slice(0, 3).map((item) =>
                h('li', { key: item.id }, h(Chip, null, item.payload?.kind === 'manuscript' ? '写作' : '再研究'), h('span', null, String(item.payload?.title || item.id || ''))),
              ),
            )
          : h('p', { className: 'ddj-dash-foot' }, '尚无后续草稿。由结论成果发起下一轮研究或写作，由智能体保存来源结论快照。')) : h('p', { className: 'ddj-dash-foot' }, `${continuations.length} 条后续草稿`),
      ),
      h(
        'div',
        { className: 'ddj-dash-card' + (intakeCritical > 0 ? ' ddj-dash-card-critical' : ''), 'data-card': 'intake' },
        h(
          'div',
          { className: 'ddj-dash-card-head' },
          h(
            'div',
            { className: 'ddj-row' },
            h('span', { className: 'ddj-dash-card-icon', 'aria-hidden': 'true' }, '🩻'),
            h('b', null, '项目体检'),
            h('i', { className: 'ddj-dash-dot', 'data-tone': intakeCritical || intakeWarn ? 'warn' : 'ok' }),
            intakeCritical ? h(Chip, { tone: 'warn' }, '需处理 ' + intakeCritical) : null,
          ),
          h(
            'div',
            { className: 'ddj-row' },
            h(Btn, { variant: 'ghost', disabled: intake.loading || syncBusy, title: '重新读取 GET /api/project/audit（只读）', onClick: refreshIntake }, intake.loading ? '体检中…' : '重新体检'),
            h(Btn, { variant: intakeCritical || intakeWarn ? undefined : 'ghost', disabled: syncBusy || intake.loading, title: 'POST /api/project/sync：只写元数据', onClick: () => void runProjectSync() }, syncBusy ? '补登记中…' : '补登记'),
          ),
        ),
        intake.error ? h(Note, { tone: 'warn' }, '体检失败：' + intake.error) : null,
        intake.loading && !intakeData ? h(Spinner) : null,
        intakeData
          ? h(
              'p',
              { className: 'ddj-dash-foot' },
              String(intakeSummary.headline || ('发现 ' + intakeCritical + ' 项严重、' + intakeWarn + ' 项提醒')),
            )
          : null,
        intakeData
          ? h(
              'div',
              { className: 'ddj-dash-tags' },
              h(Chip, { tone: intakeCritical ? 'warn' : 'idle' }, '严重 ' + intakeCritical),
              h(Chip, { tone: intakeWarn ? 'warn' : 'idle' }, '提醒 ' + intakeWarn),
              h(Chip, { tone: 'ok' }, '通过 ' + intakeOk),
              intakeInfo ? h(Chip, null, '提示 ' + intakeInfo) : null,
            )
          : null,
        intakePipeline
          ? h(
              'p',
              { className: 'ddj-dash-foot' },
              '管线：第 ' + Number(intakePipeline.steps_done || 0) + '/' + Number(intakePipeline.steps_total || 0) + ' 步「' +
                String(intakePipeline.current_label || intakePipeline.current_step || '—') + '」 · ' +
                String(intakePipeline.mode || 'soft') + ' 约束 · 场景 ' + String(intakePipeline.scenario || '—'),
            )
          : null,
        intakeData
          ? intakeCritical === 0 && intakeWarn === 0
            ? h('p', { className: 'ddj-dash-foot' }, '体检通过：管线、文献入库、产物指纹、结论与手稿登记一致。')
            : h(
                'ul',
                { className: 'ddj-intake-list' },
                intakeChecks.slice(0, 6).map((item) => {
                  const meta = INTAKE_LEVEL_META[item.level] || INTAKE_LEVEL_META.info
                  const detailFull = String(item.detail || '')
                  const expanded = !!openChecks[item.key]
                  return h(
                    'li',
                    { key: item.key, 'data-level': item.level },
                    h('span', { className: 'ddj-intake-icon', 'aria-hidden': 'true', title: meta.label }, meta.icon),
                    h(
                      'div',
                      { className: 'ddj-intake-copy' },
                      h('b', null, String(item.title || item.key || '')),
                      detailFull
                        ? h(
                            'small',
                            { className: 'ddj-intake-detail', onClick: () => setOpenChecks((prev) => Object.assign({}, prev, { [item.key]: !prev[item.key] })) },
                            expanded ? detailFull : short(detailFull, 72),
                            detailFull.length > 72 ? (expanded ? '（点收）' : '（点展）') : '',
                          )
                        : null,
                      item.action ? h('em', { className: 'ddj-intake-action' }, String(item.action)) : null,
                    ),
                  )
                }),
              )
          : null,
        syncError ? h(Note, { tone: 'warn' }, '补登记失败：' + syncError) : null,
        syncResult
          ? h(
              'ul',
              { className: 'ddj-dash-mini' },
              h('li', null, 'RIS：新增 ' + Number((syncResult.ris && syncResult.ris.added) || 0) + ' 条（扫描 ' + Number((syncResult.ris && syncResult.ris.files) || 0) + ' 个文件）'),
              h('li', null, '产物指纹：新增 ' + Number((syncResult.manifest && syncResult.manifest.added) || 0) + ' · 更新 ' + Number((syncResult.manifest && syncResult.manifest.updated) || 0) + ' · 已跟踪 ' + Number((syncResult.manifest && syncResult.manifest.tracked) || 0)),
              h('li', null, '摘要：' + (syncResult.digest ? '已重算' : '未变更')),
              (syncResult.errors || []).length ? h('li', { className: 'ddj-dash-warn' }, '部分失败：' + (syncResult.errors || []).join('；')) : null,
            )
          : null,
        intakeData && intakeData.generated_at
          ? h('p', { className: 'ddj-dash-foot' }, '体检时间：' + String(intakeData.generated_at) + ' · 体检不进 20 秒轮询，点「重新体检」才更新')
          : null,
      ),
      h(
        'div',
        { className: 'ddj-dash-card' },
        h(
          'div',
          { className: 'ddj-dash-card-head' },
          h(
            'div',
            { className: 'ddj-row' },
            h('span', { className: 'ddj-dash-card-icon', 'aria-hidden': 'true' }, '🛡️'),
            h('b', null, '审计系统'),
            h('i', { className: 'ddj-dash-dot', 'data-tone': citationPassed && !conclusionProblemCount && !figureProblemCount ? 'ok' : 'warn' }),
          ),
          h(
            'div',
            { className: 'ddj-row' },
            h('button', { type: 'button', className: 'ddj-pulse-section-toggle', 'data-toggle': 'audit', 'aria-expanded': String(openAudit), title: openAudit ? '收起审计详情' : '展开审计详情', onClick: () => setOpenAudit((value) => !value) }, openAudit ? '收起 ▴' : '展开 ▾'),
          ),
        ),
        h(
          'div',
          { className: 'ddj-dash-metrics' },
          h('span', null, '引用核验 ', h('b', { className: citationPassed ? undefined : citationTotal ? 'ddj-dash-warn' : undefined }, citationPassed ? '通过' : citations && citations.status === 'needs_references' && !citationTotal ? '无参考文献' : citationTotal ? '待处理' : '未运行')),
          h('span', null, '结论问题 ', h('b', { className: conclusionProblemCount ? 'ddj-dash-warn' : undefined }, String(conclusionProblemCount))),
          h('span', null, '图表问题 ', h('b', { className: figureProblemCount ? 'ddj-dash-warn' : undefined }, String(figureProblemCount))),
        ),
        openAudit
          ? h(
              'div',
              { className: 'ddj-dash-detail' },
              h(
                'div',
                { className: 'ddj-dash-audit-block' },
                h('div', { className: 'ddj-dash-audit-head' }, h('b', null, '引用核验（文献库 / 结论库 / 图表库 / 手稿库）'), h('i', { className: 'ddj-dash-dot', 'data-tone': citationPassed ? 'ok' : citationTotal ? 'warn' : 'idle' })),
                Object.keys(citationCounts).length
                  ? h('div', { className: 'ddj-dash-tags' }, Object.entries(citationCounts).map(([key, value]) => h(Chip, { key }, `${key}: ${value}`)))
                  : h('p', { className: 'ddj-dash-foot' }, '尚未运行引用核验；点标题旁 ⟳ 重新核验。'),
                citations && (citations.coverage_issues || []).length
                  ? h('p', { className: 'ddj-dash-foot ddj-dash-warn' }, '覆盖问题：' + citations.coverage_issues.slice(0, 3).map((item) => {
                      if (item && typeof item === 'object') {
                        const issue = String(item.issue || item.error || '')
                        const file = String(item.path || '')
                        return file ? issue + '（' + file.split('/').slice(-1)[0] + '）' : issue
                      }
                      return String(item)
                    }).join('；'))
                  : null,
                citations && citations.report_path ? h('p', { className: 'ddj-dash-foot' }, '报告：' + String(citations.report_path)) : null,
              ),
              h(
                'div',
                { className: 'ddj-dash-audit-block' },
                h('div', { className: 'ddj-dash-audit-head' }, h('b', null, '结论审计'), h('i', { className: 'ddj-dash-dot', 'data-tone': conclusionProblemCount ? 'warn' : 'ok' })),
                conclusionIssueRows.length
                  ? h('ul', { className: 'ddj-dash-mini' }, conclusionIssueRows.slice(0, 4).map((item) => h('li', { key: item.id || item.statement }, h('span', null, `${item.statement || ''}${(item.issues || []).length ? ' · ' + item.issues.join('、') : ''}`))))
                  : h('p', { className: 'ddj-dash-foot' }, '暂无结论审计问题。'),
              ),
              h(
                'div',
                { className: 'ddj-dash-audit-block' },
                h('div', { className: 'ddj-dash-audit-head' }, h('b', null, '图表审计'), h('i', { className: 'ddj-dash-dot', 'data-tone': figureProblemCount ? 'warn' : 'ok' })),
                figureRows.length
                  ? h('ul', { className: 'ddj-dash-mini' }, figureRows
                      .filter((item) => ((item.visual && item.visual.issues) || []).length || (item.data && item.data.status && item.data.status !== 'ok'))
                      .slice(0, 4)
                      .map((item) => h('li', { key: item.name || item.path }, h('span', null, `${item.name || item.path || ''}${((item.visual && item.visual.issues) || []).length ? ' · 视觉：' + item.visual.issues.join('、') : ''}${item.data && item.data.detail ? ' · 数据：' + item.data.detail : ''}`))))
                  : h('p', { className: 'ddj-dash-foot' }, '暂无图表审计问题。'),
              ),
              h(
                'div',
                { className: 'ddj-dash-audit-block' },
                h('div', { className: 'ddj-dash-audit-head' }, h('b', null, '远程访问（DSH Remote）'), h('i', { className: 'ddj-dash-dot', 'data-tone': remote ? (remoteOnline ? 'ok' : 'warn') : 'idle' })),
                h('p', { className: 'ddj-dash-foot' }, remote ? (remote.installed ? `v${remote.version} · 控制面${remoteOnline ? '在线' : '未连接'} · 已信任设备 ${remotePeers.length} 台${remote.lastTransport ? ' · 最近通道 ' + remote.lastTransport : ''}` : '未安装 ds-harness-remote；仅本机可用') : '正在读取远程状态…'),
                h('p', { className: 'ddj-dash-foot' }, '远程会话与桌面端使用同一工作区、同一套叮咚鸡插件；旧的自建移动门户已停用。'),
              ),
              h('p', { className: 'ddj-dash-foot' }, '审计覆盖四个库的引用与证据一致性；审计通过不等于科学正确。'),
              h('p', { className: 'ddj-dash-foot' }, '引用核验的发起入口在「文献库 · 引用核验」；本卡只显示只读摘要。'),
            )
          : null,
      ),
      h(
        'div',
        { className: 'ddj-dash-card' },
        h(
          'div',
          { className: 'ddj-dash-card-head' },
          h(
            'div',
            { className: 'ddj-row' },
            h('span', { className: 'ddj-dash-card-icon', 'aria-hidden': 'true' }, '🌐'),
            h('b', null, '远程访问 · DSH Remote'),
            h('i', { className: 'ddj-dash-dot', 'data-tone': remote ? (remoteOnline ? 'ok' : 'warn') : 'idle' }),
          ),
          h('button', { type: 'button', className: 'ddj-pulse-section-toggle', 'data-toggle': 'remote', 'aria-expanded': String(openRemote), title: openRemote ? '收起远程访问说明' : '展开远程访问说明', onClick: () => { setOpenRemote((value) => !value); setRemoteNote('') } }, openRemote ? '收起 ▴' : '展开 ▾'),
        ),
        h(
          'div',
          { className: 'ddj-dash-metrics' },
          h('span', null, '插件 ', h('b', null, remote && remote.installed ? 'v' + remote.version : remote ? '未安装' : '读取中')),
          h('span', null, '控制面 ', h('b', null, remote ? (remoteOnline ? '在线' : '未连接') : '—')),
          h('span', null, '已信任设备 ', h('b', null, String(remotePeers.length))),
          h('span', null, '模式 ', h('b', null, remote && remote.inboundOnly ? '仅受控' : '双向')),
        ),
        remotePeers.length
          ? h('div', { className: 'ddj-dash-tags' }, remotePeers.slice(0, 4).map((peer) => h(Chip, { key: peer.name || peer.platform, tone: 'ok' }, peer.name || peer.platform)))
          : null,
        openRemote
          ? h(
              'div',
              { className: 'ddj-dash-detail' },
              h('p', { className: 'ddj-dash-foot' }, '任意网络可用：主机只主动建立加密外连，无需公网 IP、端口映射或 ddns；手机与浏览器都通过 DSH Remote 账号配对访问。'),
              h(
                'ul',
                { className: 'ddj-dash-mini' },
                h('li', null, h('span', null, '手机 dsh-Go'), h('span', null, '远程主机 → DSH Remote → 同账号登录 → 选择本机')),
                h('li', null, h('span', null, '浏览器'), h('span', null, 'https://dsh.r2049.cn → 同账号登录 → 选择本机')),
                remote.lastPeerAt ? h('li', null, h('span', null, '最近连接'), h('span', null, formatRemoteTime(remote.lastPeerAt) + (remote.lastTransport ? ' · ' + remote.lastTransport : ''))) : null,
                remote.lastEventAt ? h('li', null, h('span', null, '状态更新'), h('span', null, formatRemoteTime(remote.lastEventAt))) : null,
              ),
              h(
                'div',
                { className: 'ddj-dash-controls' },
                h(Btn, { variant: 'primary', onClick: openRemotePanel }, '打开 Remote 面板'),
                h(Btn, { variant: 'ghost', onClick: () => { void copyText(remoteSteps(), '远程连接步骤') } }, '复制连接步骤'),
                h(Btn, { variant: 'ghost', onClick: () => { void copyText('https://dsh.r2049.cn', 'Remote Web 地址') } }, '复制网页地址'),
                h(Btn, { variant: 'ghost', onClick: refreshRemote }, '刷新状态'),
              ),
              remoteNote ? h('p', { className: remoteNote.includes('未找到') || remoteNote.includes('失败') ? 'ddj-dash-foot ddj-dash-warn' : 'ddj-dash-foot' }, remoteNote) : null,
              h('p', { className: 'ddj-dash-foot' }, remote && remote.error ? '状态读取失败：' + remote.error : '状态每 20 秒刷新；远程会话与桌面端共用同一工作区与叮咚鸡插件。'),
            )
          : null,
      ),
      h('p', { className: 'ddj-dash-foot' }, '影像组学作为计划管线的一个研究模板（radiomics_mri），不再单独显示；审计结论只说明元数据或产物一致性，不替代科学判断。'),
      h(
        'div',
        { className: 'ddj-dash-actions' },

        h(Btn, { variant: 'ghost', onClick: () => runtime.openTab('ddj-conclusions') }, '结论库'),
        h(Btn, { variant: 'ghost', onClick: () => runtime.openTab('ddj-figures') }, '图表库'),
        h(Btn, { variant: 'ghost', onClick: () => runtime.openTab('ddj-manuscript') }, '手稿库'),
      ),
    ),
  )
}

const LIBRARY_ICONS = { results: '🎯', literature: '🔎', plots: '🎨', manuscript: '📝', kb: '🌐' }

function LibraryBody({ moduleId, label, initialScope, sessionId }) {
  const [revision, setRevision] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const refresh = async () => {
    if (refreshing) return
    setRefreshing(true)
    try {
      await syncWorkspaceFromSession(readActiveSessionId() || sessionId, true, 'library-refresh')
      setRevision((value) => value + 1)
    } finally {
      setRefreshing(false)
    }
  }
  const module = moduleById(moduleId)
  return h(
    'div',
    { className: 'ddj-root' },
    h(StyleSheet),
    h(
      'div',
      { className: 'ddj-rb' },
      h(
        'div',
        { className: 'ddj-rb-bar' },
        h('span', { className: 'ddj-rb-icon', 'aria-hidden': 'true' }, LIBRARY_ICONS[moduleId] || '📚'),
        h('strong', null, label),
        h('span', { style: { marginLeft: 'auto' } }, h(Btn, { variant: 'ghost', onClick: refresh, disabled: refreshing }, refreshing ? '刷新中…' : '刷新'), h(Btn, { variant: 'ghost', onClick: () => runtime.openTab('ddj-dashboard') }, '仪表盘')),
      ),
      module ? h(module.View, { key: moduleId + ':' + revision, onChat: runtime.openChat, onNavigate: rightbarNavigate(null), initialScope }) : h(Empty, null, '模块未加载'),
    ),
  )
}

function WorkbenchIcon({ size, active }) {
  const edge = typeof size === 'number' ? size : 20
  return h(
    'svg',
    {
      viewBox: '0 0 24 24',
      width: edge,
      height: edge,
      'aria-hidden': true,
      style: { display: 'block', color: active ? 'var(--dsw-alias-brand-primary)' : 'inherit' },
    },
    h('rect', { x: 3, y: 3, width: 18, height: 18, rx: 5, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6 }),
    h('path', {
      d: 'M7 14h2.5l1.3-3.5 1.9 6 1.6-4.2 1 1.7H17',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.6,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
    }),
  )
}

return {
  inject: ['slots', 'layout'],
  __modules: MODULES,
  __projectTabs: PROJECT_TABS,
  apply(ctx) {
    runtime.openChat = () => {
      try {
        ctx.layout.selectPanel('conversation')
      } catch {
        /* layout unavailable */
      }
    }
    runtime.openMain = () => {
      try {
        ctx.layout.selectPanel('dingdongji')
      } catch {
        /* ignore */
      }
    }
    ctx.slots.inject('sidebar.panellist', () =>
      ctx.slots.register({ name: 'sidebar.panellist', id: 'dingdongji', order: 20, label: '叮咚鸡' }, WorkbenchIcon),
    )
    ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'dingdongji' }, GlobalWorkbenchPage))
    ctx.slots.inject('conversation.session.header.utilities', () =>
      ctx.slots.register({ name: 'conversation.session.header.utilities', id: 'dingdongji-pulse', order: 5, label: '叮咚鸡' }, ConversationPulseStrip),
    )
    ctx.slots.inject('conversation.input.dock', () =>
      ctx.slots.register({ name: 'conversation.input.dock', id: 'dingdongji-pulse', order: 5, label: '叮咚鸡研究闭环' }, ConversationPulseDock),
    )

    // 右侧栏：仪表盘 + 5 个项目库，各自独立 tab 类型。
    ctx.inject(['sidebarRightTabs', 'sidebarRight'], (child) => {
      runtime.openFilePreview = (relativePath) => {
        const bareSessionId = readActiveSessionId()
        if (!bareSessionId) throw new Error('无法确定当前会话，无法在右侧栏打开文件')
        // DSH 的 SessionId 形如 session-<uuid>；workspaceFileScope 查找按完整 id 解析，不能只传 uuid。
        const sessionId = /^session-/.test(bareSessionId) ? bareSessionId : 'session-' + bareSessionId
        const relative = String(relativePath || '').replace(/\\/g, '/').replace(/^(?:\.\/)+/, '')
        if (!relative) throw new Error('文件路径为空')
        const address = 'dsh-resource://file/session/' + encodeURIComponent(sessionId) + '/' + relative.split('/').map((segment) => encodeURIComponent(segment).replace(/%3A/gi, ':')).join('/')
        child.sidebarRight.openResource(address, { destination: 'sidebar' })
        return address
      }
      runtime.openTab = (kind) => {
        try {
          child.sidebarRight.openTab(kind)
        } catch (error) {
          console.error('ddj-workbench: 右侧栏打开失败（可能当前没有会话）', error)
        }
      }
      const bodies = {
        'ddj-dashboard': DashboardBody,
        'ddj-conclusions': (props) => h(LibraryBody, { moduleId: 'results', label: '结论库', sessionId: props && props.sessionId }),
        'ddj-literature': (props) => h(LibraryBody, { moduleId: 'literature', label: '文献库', sessionId: props && props.sessionId }),
        'ddj-figures': (props) => h(LibraryBody, { moduleId: 'plots', label: '图表库', sessionId: props && props.sessionId }),
        'ddj-manuscript': (props) => h(LibraryBody, { moduleId: 'manuscript', label: '手稿库', sessionId: props && props.sessionId }),
        'ddj-project-kb': (props) => h(LibraryBody, { moduleId: 'kb', label: '项目知识库', initialScope: 'project', sessionId: props && props.sessionId }),
      }
      PROJECT_TABS.forEach((tab, index) => {
        const id = RB_ID_PREFIX + tab.key
        child.effect(() => {
          try {
            return child.sidebarRightTabs.register({
              id,
              kind: tab.kind,
              title: () => tab.label,
              keepMounted: true,
              guide: [
                {
                  id: 'ddj-' + tab.key,
                  title: () => '叮咚鸡 · ' + tab.label,
                  description: () => tab.description,
                  order: 40 + index,
                },
              ],
            })
          } catch (error) {
            console.error('ddj-workbench: 右侧栏 tab 注册失败', tab.kind, error)
            return () => {}
          }
        }, 'ddj-workbench.rightbar-' + tab.key)
        const body = bodies[tab.kind]
        if (body) {
          child.slots.inject('sidebar.right.pane.tab', () =>
            child.slots.register({ name: 'sidebar.right.pane.tab', key: id }, body),
          )
        }
      })
    })
    if (typeof window !== 'undefined' && typeof document !== 'undefined') startWorkspaceWatcher()
  },
}
