/**
 * 结果模块（order 40）：结论与证据库、结论审计、受控运行队列、引用核验只读摘要。
 * 图片审计与统计报告只在「图表库」；引用核验的发起入口只在「文献库」。
 *
 * 数据契约（已用 curl 验证，字段以后端为准）：
 *   GET  /api/conclusions            -> { ok, version, conclusions:[ { id, statement, status,
 *                                        evidence:[{type,ref,note,verifiable,exists?,sha256?,run_found?}],
 *                                        created_at, updated_at, archive:{path,sha256} } ] }
 *                                        status 取值：candidate / supported / contested / superseded
 *   POST /api/conclusions/upsert     -> { ok, conclusion } | { ok:false, error, message? }
 *                                        body: { statement, evidence:[{type,ref,note}], id?, status }
 *                                        supported 要求所有证据可核验；不满足时后端 fail-closed。
 *   POST /api/conclusions/reconcile  -> { ok, count, repaired, index_path }
 *   GET  /api/conclusions/trace?id=  -> { ok, conclusion, trace:{ summary, steps[], status_note } }
 *   GET  /api/audit/conclusions      -> { ok, summary:{total,no_evidence,stale_evidence,
 *                                        supported_unsafe,by_status,updated}, details[] }
 *   GET  /api/runs                   -> { ok, runs:[ { run_id, task_type, input, status,
 *                                        created_at, started_at, finished_at, result, error? } ] }
 *   GET  /api/runs/events?limit=30   -> { ok, events:[ { at, event_hash, event_id, payload,
 *                                        previous_hash, type } ] }
 *   POST /api/runs/submit            -> { ok, run, existing? } | { ok:false, error }
 *                                        body: { task_type, input }；task_type 见 RESX_TASK_OPTIONS
 *   POST /api/runs/cancel            -> { ok, run } | { ok:false, error, status? }   body: { run_id }
 *   POST /api/runs/retry             -> { ok, run, retry_of } | { ok:false, error }  body: { run_id }
 *   GET  /api/audit/citations        -> { ok, passed, status, reference_count, coverage_issues,
 *                                        counts:{verified,conflict,not_found,needs_review,unavailable,pending},
 *                                        report_path, checked_at, stale, results[] }
 *   POST /api/audit/citations        -> 同上状态 + { queued?, existing? }  body: { force:true }
 *                                        summary:{total,visual_issues,data_issues,ai_issues,ai_checked} }
 */

const RESX_STATUS_OPTIONS = [
  { value: 'candidate', label: '候选结论' },
  { value: 'supported', label: '已有支持' },
  { value: 'contested', label: '存在争议' },
  { value: 'superseded', label: '已被替代' }
]

const RESX_STATUS_TEXT = {
  candidate: '候选',
  supported: '已支持',
  contested: '有争议',
  superseded: '已替代'
}

const RESX_STATUS_TONE = {
  candidate: 'idle',
  supported: 'ok',
  contested: 'warn',
  superseded: 'idle'
}

const RESX_EVIDENCE_TYPES = [
  { value: 'analysis', label: '分析产物' },
  { value: 'artifact', label: '项目产物' },
  { value: 'literature', label: '文献记录' },
  { value: 'run', label: '受控运行' }
]

const RESX_EVIDENCE_HINT = {
  analysis: '工作区内相对路径，如 结果文件/tables/result.csv',
  artifact: '工作区内相对路径，如 结果文件/figures/figure1.png',
  literature: 'DOI 或文献条目引用（需另行按文献流程核验）',
  run: '已成功运行的 run_id'
}

const RESX_TASK_OPTIONS = [
  { value: 'stats_report', label: '统计报告（扫描 CSV 生成描述统计）' },
  { value: 'figure_audit', label: '图片审计（视觉启发式 + 数据源一致性）' },
  { value: 'citation_audit', label: '引用核验（PubMed × Crossref 双库）' },
  { value: 'conclusion_extract', label: '结论提取（智能体，需模型数据授权）' },
  { value: 'codex_agent', label: '受控智能体（需模型数据授权与输入契约）' }
]

const RESX_RUN_STATUS_TEXT = {
  queued: '排队中',
  running: '执行中',
  cancel_requested: '取消请求中',
  cancelled: '已取消',
  succeeded: '已成功',
  failed: '失败',
  interrupted: '中断'
}

const RESX_RUN_STATUS_TONE = {
  queued: 'idle',
  running: 'warn',
  cancel_requested: 'warn',
  cancelled: 'idle',
  succeeded: 'ok',
  failed: 'error',
  interrupted: 'error'
}

const RESX_EVENT_TEXT = {
  'run.queued': '已入队',
  'run.started': '开始执行',
  'run.finished': '已结束',
  'run.cancel_requested': '取消请求',
  'conclusion.upserted': '结论已保存',
  'conclusion.library_reconciled': '结论库已同步',
  'handoff.written': '交接班已写入'
}

const RESX_CITATION_TEXT = {
  verified: '通过',
  conflict: '冲突',
  not_found: '未找到',
  needs_review: '待审',
  unavailable: '来源不可用',
  pending: '待完成'
}

const RESX_CITATION_TONE = {
  verified: 'ok',
  conflict: 'warn',
  not_found: 'warn',
  needs_review: 'warn',
  unavailable: 'warn',
  pending: 'idle'
}

const RESX_FIGURE_DATA_TEXT = {
  ok: '数据源一致',
  missing: '无审计记录',
  missing_src: '数据源缺失',
  mismatch: '数据源已修改',
  img_mismatch: '图片已被替换/修改'
}

const RESX_ERROR_TEXT = {
  statement_too_short: '结论文本至少 8 个字符',
  invalid_status: '结论状态无效',
  supported_evidence_not_verifiable: '标记为「已有支持」前，至少需要一项可核验且未失效的证据（文件需存在且非空；运行需已成功）',
  conclusion_not_found: '结论不存在（可能已被删除）',
  no_workspace: '未绑定工作区',
  unsupported_task_type: '不支持的运行类型',
  not_cancellable: '当前运行状态不可取消',
  not_retryable: '当前运行状态不可重试',
  no_run: '运行记录不存在',
  explicit_model_data_authorization_required: '该任务需要显式模型数据授权（勾选「模型数据授权」后再提交）',
  invalid_json: '请求体不是合法 JSON',
  request_too_large: '请求体过大'
}

function resxMapError(error) {
  if (!error) return null
  const raw = String(error.message || error)
  return { message: RESX_ERROR_TEXT[raw] || raw, status: error.status }
}

function resxEnsureOk(result, fallback) {
  if (!result || result.ok === false) {
    const key = result && (result.message || result.error)
    throw new Error(String(key || fallback || '操作失败'))
  }
  return result
}

function resxStatusChip(status) {
  return h(Chip, { tone: RESX_STATUS_TONE[status] || 'idle' }, RESX_STATUS_TEXT[status] || status || '未知')
}

function resxRunStatusChip(status) {
  return h(Status, { tone: RESX_RUN_STATUS_TONE[status] || 'idle' }, RESX_RUN_STATUS_TEXT[status] || status || '未知')
}

function resxCitationChip(status) {
  return h(Chip, { tone: RESX_CITATION_TONE[status] || 'warn' }, RESX_CITATION_TEXT[status] || status || '未知')
}

function resxCitationTime(value) {
  if (!value) return ''
  const numeric = typeof value === 'number' ? value : Number(value)
  if (Number.isFinite(numeric) && numeric > 1000000000 && numeric < 10000000000000) {
    return fmtTime(numeric < 100000000000 ? numeric * 1000 : numeric)
  }
  return fmtTime(value)
}

function resxRunOutcome(run) {
  if (!run) return ''
  if (run.error) return String(run.error)
  const result = run.result
  if (!result || typeof result !== 'object') return ''
  if (result.ok === false) return String(result.msg || result.error || '执行未成功')
  if (typeof result.passed === 'boolean') {
    const counts = result.counts || {}
    let total = 0
    Object.keys(counts).forEach((key) => {
      total += Number(counts[key]) || 0
    })
    return (result.passed ? '双库核验通过' : '核验未全部通过') + '（通过 ' + (Number(counts.verified) || 0) + '/' + total + '）'
  }
  if (result.path) return '产物：' + String(result.path)
  if (result.summary && typeof result.summary === 'object') {
    const summary = result.summary
    return '图片 ' + (summary.total || 0) + ' 张 · 视觉问题 ' + (summary.visual_issues || 0) + ' · 数据问题 ' + (summary.data_issues || 0)
  }
  if (result.files) return '完成：' + result.files.join('、')
  return '完成'
}

function resxPreviewBlock(preview, onClose) {
  if (!preview || !preview.data) return null
  return h(
    'div',
    { className: 'ddj-item', style: { marginTop: 12 } },
    h(
      'div',
      { className: 'ddj-row', style: { justifyContent: 'space-between' } },
      h('strong', null, preview.title || '输出内容'),
      h(Btn, { variant: 'ghost', onClick: onClose }, '关闭')
    ),
    preview.path ? h('div', { className: 'ddj-muted' }, '输出：' + preview.path) : null,
    h(
      'pre',
      {
        style: {
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
          margin: '8px 0 0',
          fontFamily: 'inherit',
          fontSize: 12,
          maxHeight: 320,
          overflow: 'auto'
        }
      },
      preview.data || ''
    )
  )
}

function ResultsView() {
  const conclusions = useApi('/api/conclusions')
  const conclusionAudit = useApi('/api/audit/conclusions')
  const runs = useApi('/api/runs')
  const runEvents = useApi('/api/runs/events?limit=30')
  const citations = useApi('/api/audit/citations')

  const saveAction = useAction()
  const reconcileAction = useAction()
  const submitAction = useAction()
  const cancelAction = useAction()
  const retryAction = useAction()

  const [form, setForm] = useState({ id: '', statement: '', status: 'candidate', evidence: [] })
  const [formNotice, setFormNotice] = useState('')
  const [trace, setTrace] = useState({ id: '', loading: false, data: null, error: null })
  const [runType, setRunType] = useState('stats_report')
  const [forceCitation, setForceCitation] = useState(false)
  const [cloudAuthorized, setCloudAuthorized] = useState(false)
  const [runNotice, setRunNotice] = useState('')
  const [citationNotice, setCitationNotice] = useState('')

  function reloadConclusions() {
    conclusions.reload()
    conclusionAudit.reload()
  }

  function reloadRuns() {
    runs.reload()
    runEvents.reload()
  }

  function resourceView(resource, render) {
    if (resource.error) return h(ErrorBox, { error: resxMapError(resource.error), onRetry: resource.reload })
    if (!resource.data) return h(Spinner)
    return render(resource.data)
  }

  function resetForm() {
    setForm({ id: '', statement: '', status: 'candidate', evidence: [] })
  }

  function beginEdit(item) {
    setForm({
      id: item.id || '',
      statement: item.statement || '',
      status: item.status || 'candidate',
      evidence: (item.evidence || []).map((entry) => ({
        type: entry.type || 'analysis',
        ref: entry.ref || '',
        note: entry.note || ''
      }))
    })
    setFormNotice('正在修改结论 ' + String(item.id || '').slice(0, 8) + '…；保存后生成新的不可变归档快照。')
  }

  function updateEvidence(index, patch) {
    setForm((previous) => ({
      id: previous.id,
      statement: previous.statement,
      status: previous.status,
      evidence: previous.evidence.map((entry, position) =>
        position === index ? Object.assign({}, entry, patch) : entry
      )
    }))
  }

  function addEvidence() {
    setForm((previous) => ({
      id: previous.id,
      statement: previous.statement,
      status: previous.status,
      evidence: previous.evidence.concat([{ type: 'analysis', ref: '', note: '' }])
    }))
  }

  function removeEvidence(index) {
    setForm((previous) => ({
      id: previous.id,
      statement: previous.statement,
      status: previous.status,
      evidence: previous.evidence.filter((entry, position) => position !== index)
    }))
  }

  async function onSaveConclusion() {
    setFormNotice('')
    const evidence = form.evidence
      .filter((entry) => String(entry.ref || '').trim())
      .map((entry) => ({ type: entry.type, ref: String(entry.ref).trim(), note: String(entry.note || '').trim() }))
    const payload = { statement: form.statement, status: form.status, evidence: evidence }
    if (form.id) payload.id = form.id
    const result = await saveAction.run(async () => {
      const data = await ddjApi('/api/conclusions/upsert', { method: 'POST', body: payload })
      return resxEnsureOk(data, form.id ? '修改结论失败' : '保存结论失败')
    }, undefined)
    if (result) {
      setFormNotice(
        (form.id ? '结论已更新并归档' : '结论已保存并归档') +
          '：' + (result.conclusion && result.conclusion.id ? String(result.conclusion.id).slice(0, 8) + '…' : '') +
          '（保存记录不等于科学结论成立）'
      )
      resetForm()
      reloadConclusions()
    }
  }

  async function onReconcile() {
    setFormNotice('')
    const result = await reconcileAction.run(async () => {
      const data = await ddjApi('/api/conclusions/reconcile', { method: 'POST' })
      return resxEnsureOk(data, '结论库同步失败')
    }, undefined)
    if (result) {
      setFormNotice(
        '结论库已同步：' + (result.count || 0) + ' 条结论，修复归档 ' + (result.repaired || 0) + ' 条' +
          (result.index_path ? '；索引：' + result.index_path : '')
      )
      reloadConclusions()
    }
  }

  function openTrace(item) {
    if (trace.id === item.id) {
      setTrace({ id: '', loading: false, data: null, error: null })
      return
    }
    setTrace({ id: item.id, loading: true, data: null, error: null })
    ddjApi('/api/conclusions/trace?id=' + encodeURIComponent(item.id))
      .then((data) => {
        const checked = resxEnsureOk(data, '证据链读取失败')
        setTrace({ id: item.id, loading: false, data: checked, error: null })
      })
      .catch((error) => setTrace({ id: item.id, loading: false, data: null, error: error }))
  }

  function buildRunInput() {
    if (runType === 'citation_audit') return { force: forceCitation === true }
    if (runType === 'figure_audit') return { cloud_authorized: cloudAuthorized === true }
    if (runType === 'stats_report') return { cloud_authorized: cloudAuthorized === true }
    return { cloud_authorized: cloudAuthorized === true }
  }

  async function onSubmitRun() {
    setRunNotice('')
    const result = await submitAction.run(async () => {
      const data = await ddjApi('/api/runs/submit', {
        method: 'POST',
        body: { task_type: runType, input: buildRunInput() }
      })
      return resxEnsureOk(data, '提交运行失败')
    }, undefined)
    if (result) {
      const run = result.run || {}
      setRunNotice(
        result.existing
          ? '同类型核验已在队列/执行中，已复用运行 ' + String(run.run_id || '').slice(0, 8) + '…'
          : '已提交运行 ' + String(run.run_id || '').slice(0, 8) + '…（' + (RESX_RUN_STATUS_TEXT[run.status] || run.status || '') + '）；运行成功 ≠ 科学验收。'
      )
      reloadRuns()
    }
  }

  async function onCancelRun(run) {
    setRunNotice('')
    const result = await cancelAction.run(async () => {
      const data = await ddjApi('/api/runs/cancel', { method: 'POST', body: { run_id: run.run_id } })
      return resxEnsureOk(data, '取消运行失败')
    }, undefined)
    if (result) {
      setRunNotice('已请求取消运行 ' + String(run.run_id || '').slice(0, 8) + '…（取消不代表研究产物被接受）')
      reloadRuns()
    }
  }

  async function onRetryRun(run) {
    setRunNotice('')
    const result = await retryAction.run(async () => {
      const data = await ddjApi('/api/runs/retry', { method: 'POST', body: { run_id: run.run_id } })
      return resxEnsureOk(data, '重试运行失败')
    }, undefined)
    if (result) {
      const next = result.run || {}
      setRunNotice('已重试 ' + String(run.run_id || '').slice(0, 8) + '… → 新运行 ' + String(next.run_id || '').slice(0, 8) + '…')
      reloadRuns()
    }
  }




  const conclusionColumns = [
    { key: 'status', title: '状态', render: (item) => resxStatusChip(item.status) },
    {
      key: 'statement',
      title: '结论',
      render: (item) =>
        h(
          'div',
          { style: { maxWidth: 440 } },
          h('div', null, item.statement || '（未命名结论）'),
          h('div', { className: 'ddj-muted' }, '更新于 ' + (item.updated_at || item.created_at || '未记录'))
        )
    },
    {
      key: 'evidence',
      title: '证据',
      render: (item) => {
        const evidence = item.evidence || []
        const missing = evidence.some((entry) => entry.exists === false || entry.run_found === false)
        return h(
          'div',
          null,
          h('span', null, evidence.length + ' 项'),
          missing ? h('span', { style: { marginLeft: 6 } }, h(Chip, { tone: 'warn' }, '有缺失')) : null
        )
      }
    },
    {
      key: 'archive',
      title: '归档',
      render: (item) =>
        h(
          'span',
          { className: 'ddj-muted' },
          item.archive && item.archive.path ? short(item.archive.path, 40) : '未归档'
        )
    },
    {
      key: 'actions',
      title: '操作',
      render: (item) =>
        h(
          'div',
          { className: 'ddj-row' },
          h(Btn, { variant: 'ghost', onClick: () => openTrace(item) }, trace.id === item.id ? '收起证据链' : '查看证据链'),
          h(Btn, { variant: 'ghost', onClick: () => beginEdit(item) }, '修改')
        )
    }
  ]

  const traceBlock =
    trace.id && (trace.loading || trace.error || trace.data)
      ? h(
          'div',
          { className: 'ddj-list', style: { marginTop: 12 } },
          trace.loading
            ? h(Spinner)
            : trace.error
              ? h(ErrorBox, { error: resxMapError(trace.error) })
              : (() => {
                  const detail = trace.data.trace || {}
                  const record = trace.data.conclusion || {}
                  return h(
                    'div',
                    null,
                    h(
                      'div',
                      { className: 'ddj-row' },
                      h('strong', null, '完整证据链'),
                      resxStatusChip(record.status || detail.status),
                      h('span', { className: 'ddj-muted' }, detail.generated_at ? '生成于 ' + detail.generated_at : '')
                    ),
                    h('p', { className: 'ddj-muted' }, detail.conclusion || record.statement || ''),
                    h('p', null, detail.summary || ''),
                    (detail.steps || []).length
                      ? h(
                          'div',
                          { className: 'ddj-list' },
                          detail.steps.map((step) =>
                            h(
                              'div',
                              { key: step.number, className: 'ddj-item' },
                              h(
                                'div',
                                { className: 'ddj-row' },
                                h(Chip, null, step.label || '来源'),
                                h('span', null, step.source || '未命名来源'),
                                step.verifiable ? h(Chip, { tone: 'ok' }, '可核验') : h(Chip, { tone: 'warn' }, '不可核验')
                              ),
                              step.note ? h('div', { className: 'ddj-muted' }, step.note) : null,
                              h(
                                'div',
                                { className: 'ddj-muted' },
                                step.verification || '' + (step.sha256 ? ' · 指纹 ' + String(step.sha256).slice(0, 12) + '…' : '')
                              )
                            )
                          )
                        )
                      : h(Note, null, '尚未登记证据支点。'),
                    h(Note, { tone: 'warn' }, detail.status_note || ''),
                    h(
                      Note,
                      null,
                      '证据链审计只核验来源是否存在、指纹是否一致、运行是否成功；可核验不等于内容科学正确。'
                    )
                  )
                })()
        )
      : null

  const conclusionsBody = h(
    'div',
    null,
    h(
      'div',
      { className: 'ddj-row' },
      h(Btn, { onClick: onReconcile, disabled: reconcileAction.busy }, reconcileAction.busy ? '同步中…' : '同步结论库'),
      h(Btn, { variant: 'ghost', onClick: reloadConclusions }, '刷新')
    ),
    reconcileAction.error ? h(ErrorBox, { error: resxMapError(reconcileAction.error) }) : null,
    formNotice ? h(Note, { tone: 'ok' }, '✓ ' + formNotice) : null,
    resourceView(conclusions, (data) => {
      const items = data.conclusions || []
      const evidenceCount = items.reduce((total, item) => total + (item.evidence || []).length, 0)
      const gaps = items.filter(
        (item) =>
          !(item.evidence || []).length ||
          (item.evidence || []).some((entry) => entry.exists === false || entry.run_found === false)
      ).length
      return h(
        'div',
        { style: { marginTop: 10 } },
        h(
          'div',
          { className: 'ddj-row' },
          h(Chip, null, '结论 ' + items.length + ' 条'),
          h(Chip, { tone: 'ok' }, '已支持 ' + items.filter((item) => item.status === 'supported').length),
          h(Chip, null, '候选 ' + items.filter((item) => item.status === 'candidate').length),
          h(Chip, { tone: 'warn' }, '有争议 ' + items.filter((item) => item.status === 'contested').length),
          h(Chip, null, '已替代 ' + items.filter((item) => item.status === 'superseded').length),
          h(Chip, null, '证据支点 ' + evidenceCount),
          h(Chip, { tone: gaps ? 'warn' : 'ok' }, '待补证据 ' + gaps)
        ),
        h(Table, {
          columns: conclusionColumns,
          rows: items.slice().reverse(),
          empty: '尚无结论。先登记候选结论，再关联真实产物、文献或受控运行。'
        }),
        traceBlock,
        h(
          Note,
          null,
          '保存结论只生成可追溯记录与不可变归档快照，不证明结论正确；「已支持」仅表示登记证据当前可核验。'
        )
      )
    })
  )

  const formBody = h(
    'div',
    null,
    h(
      Field,
      { label: '结论文本', hint: '至少 8 个字符；简洁、可证伪，避免把待验证假设写成结论' },
      h(Textarea, {
        value: form.statement,
        rows: 4,
        placeholder: '输入一条需要管理的核心结论',
        onChange: (event) => setForm(Object.assign({}, form, { statement: event.target.value }))
      })
    ),
    h(
      Field,
      { label: '状态', hint: 'supported 需要至少一项可核验证据；contested 表示存在反证或替代解释' },
      h(Select, {
        value: form.status,
        options: RESX_STATUS_OPTIONS,
        onChange: (event) => setForm(Object.assign({}, form, { status: event.target.value }))
      })
    ),
    h(
      'div',
      { className: 'ddj-row', style: { marginTop: 6 } },
      h('strong', null, '证据支点'),
      h(Btn, { variant: 'ghost', onClick: addEvidence }, '＋ 添加证据支点')
    ),
    form.evidence.length
      ? form.evidence.map((evidenceItem, index) =>
          h(
            'div',
            { key: index, className: 'ddj-item', style: { marginTop: 6 } },
            h(
              'div',
              { className: 'ddj-row' },
              h(Select, {
                value: evidenceItem.type,
                options: RESX_EVIDENCE_TYPES,
                onChange: (event) => updateEvidence(index, { type: event.target.value })
              }),
              h(Input, {
                value: evidenceItem.ref,
                placeholder: RESX_EVIDENCE_HINT[evidenceItem.type] || '证据引用',
                style: { flex: '1 1 220px' },
                onChange: (event) => updateEvidence(index, { ref: event.target.value })
              }),
              h(Input, {
                value: evidenceItem.note,
                placeholder: '补充说明（可选）',
                style: { flex: '1 1 160px' },
                onChange: (event) => updateEvidence(index, { note: event.target.value })
              }),
              h(Btn, { variant: 'ghost', onClick: () => removeEvidence(index) }, '移除')
            )
          )
        )
      : h(Note, null, '尚未添加证据支点；候选结论可以无证据保存，但不能标记为「已有支持」。'),
    h(
      Note,
      { tone: 'warn' },
      '分析产物/项目产物须填工作区内真实存在且非空的相对路径；受控运行须填已成功的 run_id；文献记录只保留引用信息，仍需按文献工作流核验。'
    ),
    h(
      'div',
      { className: 'ddj-row', style: { marginTop: 10 } },
      h(Btn, { variant: 'primary', onClick: onSaveConclusion, disabled: saveAction.busy }, saveAction.busy ? '保存中…' : form.id ? '保存修改' : '保存结论'),
      form.id ? h(Btn, { variant: 'ghost', onClick: resetForm }, '取消修改') : null
    ),
    saveAction.error ? h(ErrorBox, { error: resxMapError(saveAction.error) }) : null,
    form.status === 'supported'
      ? h(Note, { tone: 'warn' }, '当前选择「已有支持」：后端要求所有登记证据均可核验，否则拒绝保存（fail-closed）。')
      : null
  )

  const auditBody = resourceView(conclusionAudit, (data) => {
    const summary = data.summary || {}
    const details = data.details || []
    return h(
      'div',
      null,
      h(
        'div',
        { className: 'ddj-row' },
        h(Chip, null, '结论 ' + (summary.total || 0)),
        h(Chip, { tone: summary.no_evidence ? 'warn' : 'ok' }, '无证据 ' + (summary.no_evidence || 0)),
        h(Chip, { tone: summary.stale_evidence ? 'warn' : 'ok' }, '证据失效 ' + (summary.stale_evidence || 0)),
        h(Chip, { tone: summary.supported_unsafe ? 'warn' : 'ok' }, 'supported 不安全 ' + (summary.supported_unsafe || 0))
      ),
      h(Table, {
        columns: [
          { key: 'statement', title: '结论', render: (item) => short(item.statement || '（未命名）', 60) },
          { key: 'status', title: '状态', render: (item) => resxStatusChip(item.status) },
          { key: 'evidence_count', title: '证据数', render: (item) => String(item.evidence_count || 0) },
          { key: 'issues', title: '问题', render: (item) => (item.issues || []).join('；') }
        ],
        rows: details,
        empty: '没有需要复核的结论问题'
      }),
      h(
        Note,
        null,
        '结论审计核验完整性、证据文件是否存在与 SHA-256 是否一致、supported 是否有可核验证据；审计通过不等于科学结论正确。'
      )
    )
  })

  const runColumns = [
    { key: 'task_type', title: '类型', render: (run) => (RESX_TASK_OPTIONS.find((option) => option.value === run.task_type) || { label: run.task_type }).label || run.task_type },
    { key: 'status', title: '状态', render: (run) => resxRunStatusChip(run.status) },
    {
      key: 'time',
      title: '时间',
      render: (run) =>
        h(
          'div',
          { className: 'ddj-muted' },
          h('div', null, '创建 ' + (run.created_at || '—')),
          run.finished_at ? h('div', null, '结束 ' + run.finished_at) : null
        )
    },
    {
      key: 'result',
      title: '结果',
      render: (run) => h('div', { className: 'ddj-muted', style: { maxWidth: 300 } }, short(resxRunOutcome(run), 140) || '—')
    },
    {
      key: 'actions',
      title: '操作',
      render: (run) => {
        const cancellable = ['queued', 'running', 'cancel_requested'].includes(run.status)
        const retryable = ['failed', 'cancelled', 'interrupted'].includes(run.status)
        return h(
          'div',
          { className: 'ddj-row' },
          cancellable ? h(Btn, { variant: 'ghost', disabled: cancelAction.busy, onClick: () => onCancelRun(run) }, '取消') : null,
          retryable ? h(Btn, { variant: 'ghost', disabled: retryAction.busy, onClick: () => onRetryRun(run) }, '重试') : null,
          h('span', { className: 'ddj-muted' }, short(run.run_id || '', 10))
        )
      }
    }
  ]

  const flagHint =
    runType === 'citation_audit'
      ? '强制核验会绕过 24 小时结果缓存并重新查询双库。'
      : runType === 'figure_audit'
        ? '勾选「云端视觉审计」会把图片交给视觉模型，可能产生费用；默认只做本地启发式审计。'
        : runType === 'codex_agent' || runType === 'conclusion_extract'
          ? '智能体任务需显式模型数据授权，且必须满足后端输入契约；直接提交通常会被契约校验拒绝。'
          : '统计报告只读取 结果文件/data|tables 下的 CSV 并生成描述统计。'

  const runsBody = h(
    'div',
    null,
    h(
      'div',
      { className: 'ddj-row', style: { alignItems: 'flex-end' } },
      h(
        Field,
        { label: '运行类型' },
        h(Select, {
          value: runType,
          options: RESX_TASK_OPTIONS,
          onChange: (event) => setRunType(event.target.value)
        })
      ),
      runType === 'citation_audit'
        ? h(
            'label',
            { className: 'ddj-row' },
            h('input', {
              type: 'checkbox',
              checked: forceCitation,
              onChange: (event) => setForceCitation(event.target.checked)
            }),
            h('span', null, '强制绕过缓存')
          )
        : null,
      runType === 'figure_audit' || runType === 'codex_agent' || runType === 'conclusion_extract'
        ? h(
            'label',
            { className: 'ddj-row' },
            h('input', {
              type: 'checkbox',
              checked: cloudAuthorized,
              onChange: (event) => setCloudAuthorized(event.target.checked)
            }),
            h('span', null, runType === 'figure_audit' ? '云端视觉审计' : '模型数据授权')
          )
        : null,
      h(
        Btn,
        { onClick: onSubmitRun, disabled: submitAction.busy, variant: 'primary' },
        submitAction.busy ? '提交中…' : '提交受控运行'
      )
    ),
    h(Note, null, flagHint),
    runNotice ? h(Note, { tone: 'ok' }, '✓ ' + runNotice) : null,
    submitAction.error
      ? h(ErrorBox, { error: resxMapError(submitAction.error) })
      : cancelAction.error
        ? h(ErrorBox, { error: resxMapError(cancelAction.error) })
        : retryAction.error
          ? h(ErrorBox, { error: resxMapError(retryAction.error) })
          : null,
    h(
      Note,
      { tone: 'warn' },
      '运行成功 ≠ 科学验收：运行只说明执行器完成并发回结果；结论仍需证据核验与科学复核。'
    ),
    h('h4', { style: { margin: '12px 0 6px' } }, '运行队列'),
    resourceView(runs, (data) =>
      h('div', null, h(Table, { columns: runColumns, rows: (data.runs || []).slice().reverse(), empty: '暂无受控运行记录' }))
    ),
    h('h4', { style: { margin: '14px 0 6px' } }, '运行事件链'),
    resourceView(runEvents, (data) => {
      const events = (data.events || []).slice().reverse()
      return h(
        'div',
        null,
        h(Table, {
          columns: [
            { key: 'type', title: '事件', render: (event) => h(Chip, null, RESX_EVENT_TEXT[event.type] || event.type) },
            { key: 'at', title: '时间', render: (event) => event.at || '—' },
            {
              key: 'run',
              title: '运行',
              render: (event) => h('span', { className: 'ddj-muted' }, short((event.payload && event.payload.run_id) || '', 12))
            },
            {
              key: 'hash',
              title: '哈希链',
              render: (event) => h('span', { className: 'ddj-muted' }, short(event.event_hash || '', 16))
            }
          ],
          rows: events.slice(0, 20),
          empty: '暂无运行事件'
        }),
        h(
          Note,
          null,
          '事件链为追加式哈希链（previous_hash / event_hash），只证明记录未被改写，不证明任务结果科学有效。'
        )
      )
    })
  )

  const citationsBody = resourceView(citations, (data) => {
    const counts = data.counts || {}
    const referenceCount = Number(data.reference_count || 0)
    const results = data.results || []
    const verdict = data.passed
      ? '✅ 全部引用通过双库核验'
      : data.status === 'needs_references'
        ? '尚未发现可核验引用'
        : '⚠️ 核验未全部通过'
    const extra = [
      data.stale ? '结果已过期，建议重新核验' : '',
      data.status === 'pending' ? '后端正在核验或排队' : ''
    ]
      .filter(Boolean)
      .join(' · ')
    return h(
      'div',
      null,
      h(
        'div',
        { className: 'ddj-row' },
        h(Btn, { variant: 'ghost', onClick: citations.reload }, '刷新')
      ),
      h('p', { className: 'ddj-muted', style: { margin: '6px 0 0' } }, '发起核验的唯一入口在「文献库 · 引用核验」；本页只显示只读摘要。'),
      h(
        'div',
        { className: 'ddj-row', style: { marginTop: 10 } },
        h(Chip, null, '引用 ' + referenceCount),
        h(Chip, { tone: referenceCount && (counts.verified || 0) === referenceCount ? 'ok' : undefined }, '通过 ' + (counts.verified || 0)),
        h(Chip, { tone: (counts.conflict || 0) > 0 ? 'warn' : undefined }, '冲突 ' + (counts.conflict || 0)),
        h(Chip, { tone: (counts.not_found || 0) > 0 ? 'warn' : undefined }, '未找到 ' + (counts.not_found || 0)),
        h(Chip, { tone: (counts.needs_review || 0) > 0 ? 'warn' : undefined }, '待审 ' + (counts.needs_review || 0)),
        h(Chip, { tone: (counts.unavailable || 0) > 0 ? 'warn' : undefined }, '来源不可用 ' + (counts.unavailable || 0)),
        h(Chip, null, '待完成 ' + (counts.pending || 0))
      ),
      h('p', { style: { margin: '8px 0 0' } }, verdict + (extra ? ' · ' + extra : '')),
      data.checked_at ? h('p', { className: 'ddj-muted', style: { margin: '4px 0 0' } }, '最近核验：' + resxCitationTime(data.checked_at)) : null,
      data.report_path ? h('p', { className: 'ddj-muted', style: { margin: '4px 0 0' } }, '报告：' + data.report_path) : null,
      citationNotice ? h(Note, { tone: 'ok' }, '✓ ' + citationNotice) : null,
      (data.coverage_issues || []).length
        ? h(
            'div',
            { style: { marginTop: 8 } },
            h('p', { className: 'ddj-muted', style: { margin: '0 0 4px' } }, '解析覆盖问题：'),
            h(
              'div',
              { className: 'ddj-row' },
              data.coverage_issues.slice(0, 12).map((issue, position) =>
                h(Chip, { key: position, tone: 'warn' }, (issue && (issue.path || issue.issue)) || String(issue))
              )
            )
          )
        : null,
      referenceCount
        ? h(
            'div',
            { className: 'ddj-list', style: { marginTop: 10 } },
            results.slice(0, 60).map((item, position) =>
              h(
                'div',
                { key: item.id || position, className: 'ddj-item' },
                h(
                  'div',
                  { className: 'ddj-row' },
                  resxCitationChip(item.status),
                  h('strong', null, short(item.title || item.raw || item.doi || item.id || '未命名引用', 110))
                ),
                h(
                  'div',
                  { className: 'ddj-muted', style: { marginTop: 4 } },
                  [
                    item.file ? item.file + (item.ordinal ? '#' + item.ordinal : '') : '',
                    item.doi ? 'DOI ' + item.doi : '',
                    item.pmid ? 'PMID ' + item.pmid : '',
                    item.year || ''
                  ]
                    .filter(Boolean)
                    .join(' · ')
                ),
                item.reason ? h('div', { className: 'ddj-muted' }, '原因：' + item.reason) : null,
                (item.sources || []).length
                  ? h(
                      'div',
                      { className: 'ddj-row', style: { marginTop: 4 } },
                      item.sources.map((source, sourceIndex) =>
                        h(
                          Chip,
                          { key: sourceIndex, tone: source.state === 'matched' ? 'ok' : 'warn' },
                          (source.provider || '来源') + '：' + (source.state || '未知')
                        )
                      )
                    )
                  : h('div', { className: 'ddj-muted' }, '无来源记录')
              )
            ),
            results.length > 60 ? h(Note, null, '仅显示前 60 条，共 ' + results.length + ' 条。') : null
          )
        : h(
            Empty,
            null,
            '尚未发现可核验引用（支持 手稿文书/、结果文件/manuscript/ 下的 md/txt/tex 与 .ris/.bib）'
          ),
      h(
        Note,
        { tone: 'warn' },
        '跨库通过 ≠ 论断成立：PubMed 与 Crossref 匹配只说明元数据一致；任一冲突、未找到、撤稿信号或来源不可用都不会判定为通过。'
      )
    )
  })

  return h(
    'div',
    { className: 'ddj-grid' },
    h(Card, { title: '结论与证据库', subtitle: '结论、证据与可复现性 · 保存记录不等于科学结论成立', wide: true }, conclusionsBody),
    h(Card, { title: form.id ? '修改结论' : '登记候选结论', subtitle: 'POST /api/conclusions/upsert' }, formBody),
    h(Card, { title: '结论全流程审计', subtitle: 'GET /api/audit/conclusions' }, auditBody),
    h(Card, { title: '受控运行队列', subtitle: 'GET/POST /api/runs* · 运行成功 ≠ 科学验收', wide: true }, runsBody),
    h(Card, { title: '引用核验（只读摘要）', subtitle: 'GET /api/audit/citations · 发起核验请到「文献库」', wide: true }, citationsBody)
  )
}

MODULES.push({
  id: 'results',
  label: '结果',
  order: 40,
  View: function ResultsViewExport() {
    return h(ResultsView)
  }
})
