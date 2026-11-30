/**
 * 文献模块（order 50）：文献表、检索日志、RIS 导出入口、引用核验摘要。
 *
 * 数据契约（已用 curl 验证）：
 *   GET  /api/literature/list -> { ok, entries:[ { title, authors, year, journal, doi, source, abstract?, body? } ] }
 *        说明：后端把 RIS 记录与 工程文件/kb/papers/*.md 合并；目前不返回 PMID 字段。
 *   GET  /api/export/ris      -> { status:'reserved', message }  预留接口，尚未实现真实导出。
 *   GET  /api/audit/citations -> { ok, passed, status, reference_count, coverage_issues,
 *                                  counts:{verified,conflict,not_found,needs_review,unavailable,pending},
 *                                  report_path, checked_at, stale, results:[ {title,doi,pmid,status,...} ] }
 *   POST /api/audit/citations -> { force:true } 提交受控核验运行（返回最新状态 + queued/existing）。
 *   GET  /api/kb/project      -> lib.risFiles / lib.searchLogs（绝对路径），供 /api/file/read 读取。
 *   GET  /api/file/read?path= -> { ok, path, content }（仅限工作区或全局库内文件，最多 20000 字符）
 *   /api/literature/search_log 不存在（404），检索日志走 /api/kb/project + /api/file/read。
 */

const LITX_CITATION_TEXT = {
  verified: '通过',
  conflict: '冲突',
  not_found: '未找到',
  needs_review: '待审',
  unavailable: '来源不可用',
  pending: '待完成'
}

const LITX_CITATION_TONE = {
  verified: 'ok',
  conflict: 'warn',
  not_found: 'warn',
  needs_review: 'warn',
  unavailable: 'warn',
  pending: 'idle'
}

const LITX_ERROR_TEXT = {
  no_workspace: '未绑定工作区',
  citation_path_outside_project: '引用文件路径越界，已拒绝'
}

function litxMapError(error) {
  if (!error) return null
  const raw = String(error.message || error)
  return { message: LITX_ERROR_TEXT[raw] || raw, status: error.status }
}

function litxEnsureOk(result, fallback) {
  if (!result || result.ok === false) {
    const key = result && (result.message || result.error)
    throw new Error(String(key || fallback || '操作失败'))
  }
  return result
}

function litxAuthorsText(value) {
  if (Array.isArray(value)) return value.filter(Boolean).join(', ')
  return String(value || '')
}

function litxCitationTime(value) {
  if (!value) return ''
  const numeric = typeof value === 'number' ? value : Number(value)
  if (Number.isFinite(numeric) && numeric > 1000000000 && numeric < 10000000000000) {
    return fmtTime(numeric < 100000000000 ? numeric * 1000 : numeric)
  }
  return fmtTime(value)
}

function litxCitationChip(status) {
  return h(Chip, { tone: LITX_CITATION_TONE[status] || 'warn' }, LITX_CITATION_TEXT[status] || status || '未知')
}

function litxPreviewBlock(preview, onClose, hint) {
  if (!preview.path) return null
  return h(
    'div',
    { className: 'ddj-item', style: { marginTop: 12 } },
    h(
      'div',
      { className: 'ddj-row', style: { justifyContent: 'space-between' } },
      h('strong', null, '文件内容'),
      h(
        'div',
        { className: 'ddj-row' },
        h('span', { className: 'ddj-muted' }, short(preview.path, 72)),
        h(Btn, { variant: 'ghost', onClick: onClose }, '关闭')
      )
    ),
    preview.loading
      ? h(Spinner)
      : preview.error
        ? h(ErrorBox, { error: litxMapError(preview.error) })
        : h(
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
            preview.content || '（空文件）'
          ),
    hint ? h(Note, null, hint) : null
  )
}

function LiteratureView() {
  const literature = useApi('/api/literature/list')
  const project = useApi('/api/kb/project')
  const citations = useApi('/api/audit/citations')
  const risAction = useAction()
  const citationAction = useAction()

  const [query, setQuery] = useState('')
  const [selectedTitle, setSelectedTitle] = useState('')
  const [logPreview, setLogPreview] = useState({ path: '', loading: false, content: '', error: null })
  const [risPreview, setRisPreview] = useState({ path: '', loading: false, content: '', error: null })
  const [risResult, setRisResult] = useState(null)
  const [citationNotice, setCitationNotice] = useState('')

  const lib = project.data && project.data.lib ? project.data.lib : {}
  const risFiles = Array.isArray(lib.risFiles) ? lib.risFiles : []
  const searchLogs = Array.isArray(lib.searchLogs) ? lib.searchLogs : []
  const entries = (literature.data && literature.data.entries) || []

  // 引用核验逐条结果里可能带 PMID；按 DOI 关联到文献表（后端文献列表本身不返回 PMID）。
  const pmidByDoi = useMemo(() => {
    const map = {}
    const results = (citations.data && citations.data.results) || []
    for (const item of results) {
      const doi = String(item.doi || '').toLowerCase()
      if (doi && item.pmid) map[doi] = String(item.pmid)
    }
    return map
  }, [citations.data])

  const filtered = useMemo(() => {
    const text = query.trim().toLowerCase()
    if (!text) return entries
    return entries.filter((entry) =>
      [entry.title, litxAuthorsText(entry.authors), entry.year, entry.journal, entry.doi, entry.source, entry.pmid]
        .some((value) => String(value || '').toLowerCase().includes(text))
    )
  }, [entries, query])

  const selected = filtered.find((entry) => entry.title === selectedTitle) || filtered[0] || null
  const withDoi = entries.filter((entry) => entry.doi).length
  const withYear = entries.filter((entry) => entry.year).length

  function readFile(path, kind) {
    if (!path) return
    const setter = kind === 'log' ? setLogPreview : setRisPreview
    setter({ path: path, loading: true, content: '', error: null })
    ddjApi('/api/file/read?path=' + encodeURIComponent(path))
      .then((data) => {
        const checked = litxEnsureOk(data, '读取文件失败')
        setter({ path: path, loading: false, content: checked.content || '', error: null })
      })
      .catch((error) => setter({ path: path, loading: false, content: '', error: error }))
  }

  async function onRisExport() {
    setRisResult(null)
    const result = await risAction.run(async () => {
      const data = await ddjApi('/api/export/ris')
      return data || {}
    }, undefined)
    if (result) setRisResult(result)
  }

  async function onCitationVerify() {
    setCitationNotice('')
    const result = await citationAction.run(async () => {
      const data = await ddjApi('/api/audit/citations', { method: 'POST', body: { force: true } })
      return litxEnsureOk(data, '提交引用核验失败')
    }, undefined)
    if (result) {
      const queued = result.queued || (result.run && result.run.run_id)
      setCitationNotice(
        result.existing
          ? '该结论的引用核验运行已在队列/执行中，已复用现有运行。'
          : queued
            ? '已提交引用核验运行 ' + String(queued).slice(0, 8) + '…；完成后请刷新或到「结果」页查看逐条结果。'
            : '引用核验状态已刷新。'
      )
      citations.reload()
    }
  }

  const tableColumns = [
    {
      key: 'title',
      title: '标题',
      render: (entry) => h('div', { style: { maxWidth: 420 } }, entry.title || '未命名文献')
    },
    { key: 'authors', title: '作者', render: (entry) => short(litxAuthorsText(entry.authors) || '—', 60) },
    { key: 'year', title: '年份', render: (entry) => entry.year || '—' },
    { key: 'doi', title: 'DOI', render: (entry) => h('span', { className: 'ddj-muted' }, entry.doi || '—') },
    {
      key: 'pmid',
      title: 'PMID',
      render: (entry) => {
        const doi = String(entry.doi || '').toLowerCase()
        return (doi && pmidByDoi[doi]) || entry.pmid || '—'
      }
    },
    { key: 'source', title: '来源', render: (entry) => h('span', { className: 'ddj-muted' }, short(entry.source || '—', 48)) },
    {
      key: 'actions',
      title: '操作',
      render: (entry) =>
        h(Btn, { variant: 'ghost', onClick: () => setSelectedTitle(entry.title || '') }, selected && selected.title === entry.title ? '查看中' : '查看')
    }
  ]

  const listBody = h(
    'div',
    null,
    h(
      'div',
      { className: 'ddj-row' },
      h(Chip, null, '文献 ' + entries.length + ' 条'),
      h(Chip, null, '含 DOI ' + withDoi + ' 条'),
      h(Chip, null, '含年份 ' + withYear + ' 条'),
      h(Chip, null, 'RIS 文件 ' + risFiles.length + ' 个'),
      h(Chip, null, '检索日志 ' + searchLogs.length + ' 份'),
      h(Btn, { variant: 'ghost', onClick: literature.reload }, '刷新')
    ),
    h(
      'div',
      { className: 'ddj-row', style: { marginTop: 10 } },
      h(Input, {
        value: query,
        placeholder: '按标题 / 作者 / 年份 / DOI / 来源过滤',
        style: { flex: '1 1 260px' },
        onChange: (event) => setQuery(event.target.value)
      }),
      query ? h(Btn, { variant: 'ghost', onClick: () => setQuery('') }, '清除') : null,
      h('span', { className: 'ddj-muted' }, '命中 ' + filtered.length + ' 条')
    ),
    literature.error
      ? h(ErrorBox, { error: literature.error, onRetry: literature.reload })
      : !literature.data
        ? h(Spinner)
        : h(
            'div',
            { style: { marginTop: 10 } },
            h(Table, { columns: tableColumns, rows: filtered.slice(0, 120), empty: '暂无文献（后端合并 RIS 与 工程文件/kb/papers，不伪造数据）' }),
            filtered.length > 120 ? h(Note, null, '仅显示前 120 条，共 ' + filtered.length + ' 条；请用过滤框缩小范围。') : null,
            selected
              ? h(
                  'div',
                  { className: 'ddj-item', style: { marginTop: 12 } },
                  h('div', { className: 'ddj-row' }, h('strong', null, selected.title || '未命名文献')),
                  h(
                    'div',
                    { className: 'ddj-muted', style: { marginTop: 4 } },
                    [
                      litxAuthorsText(selected.authors),
                      selected.year,
                      selected.journal,
                      selected.doi ? 'DOI ' + selected.doi : '',
                      selected.source
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  ),
                  selected.abstract || selected.body
                    ? h(
                        'pre',
                        {
                          style: {
                            whiteSpace: 'pre-wrap',
                            wordBreak: 'break-word',
                            margin: '8px 0 0',
                            fontFamily: 'inherit',
                            fontSize: 12,
                            maxHeight: 260,
                            overflow: 'auto'
                          }
                        },
                        selected.abstract || selected.body
                      )
                    : h(Note, null, '该条目没有摘要正文。')
                )
              : null,
            h(
              Note,
              null,
              '文献列表由 RIS 记录与知识库 papers 合并；PMID 优先取引用核验逐条结果（按 DOI 关联），列表接口本身不返回 PMID 时显示 —。'
            )
          )
  )

  const risBody = h(
    'div',
    null,
    h(
      'div',
      { className: 'ddj-row' },
      h(Btn, { onClick: onRisExport, disabled: risAction.busy }, risAction.busy ? '请求中…' : '调用 RIS 导出接口'),
      h(Btn, { variant: 'ghost', onClick: project.reload }, '刷新文件列表')
    ),
    risAction.error ? h(ErrorBox, { error: litxMapError(risAction.error) }) : null,
    risResult
      ? h(
          'div',
          { className: 'ddj-item', style: { marginTop: 10 } },
          h('div', { className: 'ddj-row' }, h(Chip, { tone: 'warn' }, 'status: ' + (risResult.status || 'unknown'))),
          h('p', { className: 'ddj-muted', style: { margin: '6px 0 0' } }, risResult.message || '接口未返回说明'),
          h(Note, { tone: 'warn' }, '该接口当前为预留状态（GET /api/export/ris），不会生成真实 RIS 文件，本页不伪造导出结果。')
        )
      : h(Note, null, '导出接口为预留实现；可用路径：直接预览项目内已有的 RIS 文件。'),
    h('h4', { style: { margin: '12px 0 6px' } }, '项目内 RIS 文件'),
    project.error
      ? h(ErrorBox, { error: project.error, onRetry: project.reload })
      : !project.data
        ? h(Spinner)
        : risFiles.length
          ? h(
              'div',
              { className: 'ddj-list' },
              risFiles.slice(0, 30).map((file, position) =>
                h(
                  'div',
                  { key: file.path || position, className: 'ddj-item' },
                  h('div', { className: 'ddj-row' }, h('strong', null, file.name || short(file.path || '', 60)), file.kind ? h(Chip, null, file.kind) : null),
                  h('div', { className: 'ddj-muted', style: { marginTop: 4 } }, short(file.path || '', 120)),
                  h(
                    'div',
                    { className: 'ddj-row', style: { marginTop: 6 } },
                    h(Btn, { variant: 'ghost', onClick: () => readFile(file.path, 'ris') }, '预览 RIS')
                  )
                )
              )
            )
          : h(Empty, null, '项目内未发现 .ris 文件（后端在 结果文件/ 与 工程文件/ 下递归查找）'),
    litxPreviewBlock(risPreview, () => setRisPreview({ path: '', loading: false, content: '', error: null }), 'RIS 预览同样经 /api/file/read，最多 20000 字符。')
  )

  const logBody = h(
    'div',
    null,
    project.error
      ? h(ErrorBox, { error: project.error, onRetry: project.reload })
      : !project.data
        ? h(Spinner)
        : searchLogs.length
          ? h(
              'div',
              { className: 'ddj-list' },
              searchLogs.map((file, position) =>
                h(
                  'div',
                  { key: file.path || position, className: 'ddj-item' },
                  h('div', { className: 'ddj-row' }, h('strong', null, file.name || short(file.path || '', 60)), file.kind ? h(Chip, null, file.kind) : null),
                  h('div', { className: 'ddj-muted', style: { marginTop: 4 } }, short(file.path || '', 120)),
                  h(
                    'div',
                    { className: 'ddj-row', style: { marginTop: 6 } },
                    h(Btn, { variant: 'ghost', onClick: () => readFile(file.path, 'log') }, '读取检索日志')
                  )
                )
              )
            )
          : h(
              Empty,
              null,
              '未发现检索日志：后端在 结果文件/literature/ 下查找 search_log*.md（/api/literature/search_log 不存在，已确认 404）'
            ),
    litxPreviewBlock(logPreview, () => setLogPreview({ path: '', loading: false, content: '', error: null }), '检索日志是原始记录，不证明检索完备；发现与筛选数量需人工核对。')
  )

  const citationData = citations.data || null
  const citationBody = citations.error
    ? h(ErrorBox, { error: citations.error, onRetry: citations.reload })
    : !citations.data
      ? h(Spinner)
      : h(
          'div',
          null,
          (() => {
            const counts = citationData.counts || {}
            const referenceCount = Number(citationData.reference_count || 0)
            const verdict = citationData.passed
              ? '✅ 全部引用通过双库核验'
              : citationData.status === 'needs_references'
                ? '尚未发现可核验引用'
                : '⚠️ 核验未全部通过'
            const extra = [
              citationData.stale ? '结果已过期，建议重新核验' : '',
              citationData.status === 'pending' ? '后端正在核验或排队' : ''
            ]
              .filter(Boolean)
              .join(' · ')
            return h(
              'div',
              null,
              h(
                'div',
                { className: 'ddj-row' },
                h(Chip, null, '引用 ' + referenceCount),
                h(Chip, { tone: (counts.verified || 0) === referenceCount && referenceCount > 0 ? 'ok' : undefined }, '通过 ' + (counts.verified || 0)),
                h(Chip, { tone: (counts.conflict || 0) > 0 ? 'warn' : undefined }, '冲突 ' + (counts.conflict || 0)),
                h(Chip, { tone: (counts.not_found || 0) > 0 ? 'warn' : undefined }, '未找到 ' + (counts.not_found || 0)),
                h(Chip, { tone: (counts.needs_review || 0) > 0 ? 'warn' : undefined }, '待审 ' + (counts.needs_review || 0)),
                h(Chip, { tone: (counts.unavailable || 0) > 0 ? 'warn' : undefined }, '来源不可用 ' + (counts.unavailable || 0)),
                h(Chip, null, '待完成 ' + (counts.pending || 0))
              ),
              h('p', { style: { margin: '8px 0 0' } }, verdict + (extra ? ' · ' + extra : '')),
              citationData.checked_at ? h('p', { className: 'ddj-muted', style: { margin: '4px 0 0' } }, '最近核验：' + litxCitationTime(citationData.checked_at)) : null,
              citationData.report_path ? h('p', { className: 'ddj-muted', style: { margin: '4px 0 0' } }, '报告：' + citationData.report_path) : null,
              referenceCount
                ? h(
                    'div',
                    { className: 'ddj-row', style: { marginTop: 6 } },
                    ((citationData.results || []).slice(0, 8) || []).map((item, position) =>
                      h(
                        'span',
                        { key: item.id || position, className: 'ddj-row' },
                        litxCitationChip(item.status),
                        h('span', { className: 'ddj-muted' }, short(item.title || item.doi || item.id || '未命名引用', 42))
                      )
                    ),
                    (citationData.results || []).length > 8
                      ? h('span', { className: 'ddj-muted' }, '…共 ' + citationData.results.length + ' 条，详见「结果」页')
                      : null
                  )
                : null,
              (citationData.coverage_issues || []).length
                ? h(
                    'div',
                    { style: { marginTop: 8 } },
                    h('p', { className: 'ddj-muted', style: { margin: '0 0 4px' } }, '解析覆盖问题：'),
                    h(
                      'div',
                      { className: 'ddj-row' },
                      citationData.coverage_issues.slice(0, 8).map((issue, position) =>
                        h(Chip, { key: position, tone: 'warn' }, (issue && (issue.path || issue.issue)) || String(issue))
                      )
                    )
                  )
                : null,
              h(
                'div',
                { className: 'ddj-row', style: { marginTop: 10 } },
                h(Btn, { onClick: onCitationVerify, disabled: citationAction.busy }, citationAction.busy ? '提交中…' : '重新核验（PubMed × Crossref）'),
                h(Btn, { variant: 'ghost', onClick: citations.reload }, '刷新摘要')
              ),
              citationAction.error ? h(ErrorBox, { error: litxMapError(citationAction.error) }) : null,
              citationNotice ? h(Note, { tone: 'ok' }, '✓ ' + citationNotice) : null
            )
          })(),
          h(
            Note,
            { tone: 'warn' },
            '跨库通过 ≠ 论断成立：PubMed 与 Crossref 匹配只说明文献元数据一致，不证明研究论断正确。逐条核验结果、来源状态与报告路径见「结果」页。'
          )
        )

  return h(
    'div',
    { className: 'ddj-grid' },
    h(Card, { title: '文献表', subtitle: '由 RIS 与知识库 papers 合并（GET /api/literature/list）', wide: true }, listBody),
    h(Card, { title: 'RIS 导出', subtitle: 'GET /api/export/ris（预留接口）+ 项目内 RIS 文件预览' }, risBody),
    h(Card, { title: '检索日志', subtitle: '工程文件/kb 与 结果文件/literature 下的 search_log*.md' }, logBody),
    h(Card, { title: '引用核验摘要', subtitle: '入口：GET/POST /api/audit/citations · 详细逐条结果在「结果」页', wide: true }, citationBody)
  )
}

MODULES.push({
  id: 'literature',
  label: '文献',
  order: 50,
  View: function LiteratureViewExport() {
    return h(LiteratureView)
  }
})
