/**
 * 知识库模块（order 60）：全局库 / 项目库分类浏览、检索、新增、摘要、备份、重建索引，
 * 以及交接班读取、写入与「标记已处理」。
 *
 * 数据契约（已用 curl 验证）：
 *   GET  /api/kb              -> { digest, index }            index 为 JSON 字符串（updated/entries）
 *   GET  /api/kb/project      -> { ok, project, lib }         lib 键：papers/data-dicts/sop/journals/
 *                                                             learnings/memory/lessons/audit/review/
 *                                                             risFiles/searchLogs
 *   GET  /api/kb/search       -> { entries }                  支持 q/type/scope
 *   POST /api/kb/add          -> { ok, path, scope }          type/scope 由后端归一
 *   POST /api/kb/backup       -> { ok, status }               status: backup | no-changes
 *   POST /api/kb/regenerate   -> { ok } | { ok:false, error, message }
 *   GET  /api/handoff         -> { ok, handoff:{ exists, path, meta, updated } }
 *   POST /api/handoff/write   -> { ok, path }                 body: { content }
 *   POST /api/handoff/clear   -> { ok }                       仅置 meta.processed=true，不删正文
 *   GET  /api/file/read       -> { ok, path, content }        path 必须是工作区或全局库内绝对路径
 */

const KBX_GLOBAL_TYPES = [
  { value: '', label: '全部' },
  { value: 'paper', label: '文献' },
  { value: 'data-dict', label: '数据字典' },
  { value: 'sop', label: 'SOP' },
  { value: 'journal', label: '期刊' },
  { value: 'learning', label: '笔记' },
  { value: 'lesson', label: '教训' },
  { value: 'project_memory', label: '项目记忆' },
  { value: 'handoff_trace', label: '交接痕迹' },
  { value: 'audit', label: '审计' },
  { value: 'review', label: '审稿' }
]

const KBX_PROJECT_CATEGORIES = [
  { key: 'papers', label: '文献' },
  { key: 'data-dicts', label: '数据字典' },
  { key: 'sop', label: 'SOP' },
  { key: 'journals', label: '期刊' },
  { key: 'learnings', label: '笔记' },
  { key: 'memory', label: '记忆' },
  { key: 'lessons', label: '教训' },
  { key: 'audit', label: '审计记录' },
  { key: 'review', label: '审稿意见' },
  { key: 'risFiles', label: 'RIS 文件' },
  { key: 'searchLogs', label: '检索日志' },
  { key: 'conclusions', label: '研究结论' }
]

const KBX_ADD_TYPES = [
  { value: 'learning', label: '学习笔记（默认 learnings/）' },
  { value: 'lesson', label: '教训（可写全局 lessons/）' },
  { value: 'paper', label: '文献（papers/）' },
  { value: 'sop', label: 'SOP（sop/）' },
  { value: 'journal', label: '期刊（journals/）' },
  { value: 'data-dict', label: '数据字典（data-dicts/）' },
  { value: 'audit', label: '审计记录（仅项目库 audit_records）' },
  { value: 'review', label: '审稿意见（仅项目库 review_comments）' }
]

const KBX_ERROR_TEXT = {
  no_workspace: '未绑定工作区，无法执行该操作',
  invalid_conclusion_store: '结论库数据格式异常',
  missing_name: '缺少名称字段'
}

const KBX_TYPE_TEXT = {
  paper: '文献',
  'data-dict': '数据字典',
  sop: 'SOP',
  journal: '期刊',
  learning: '笔记',
  lesson: '教训',
  project_memory: '项目记忆',
  handoff_trace: '交接痕迹',
  audit: '审计',
  review: '审稿'
}

function kbxMapError(error) {
  if (!error) return null
  const raw = String(error.message || error)
  return { message: KBX_ERROR_TEXT[raw] || raw, status: error.status }
}

function kbxEnsureOk(result, fallback) {
  if (!result || result.ok === false) {
    const key = result && (result.message || result.error)
    throw new Error(String(key || fallback || '操作失败'))
  }
  return result
}

function kbxParseIndex(raw) {
  if (!raw) return { updated: '', entries: [] }
  if (typeof raw === 'object') {
    return {
      updated: raw.updated || '',
      entries: Array.isArray(raw.entries) ? raw.entries : []
    }
  }
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return { updated: '', entries: [] }
    return {
      updated: parsed.updated || '',
      entries: Array.isArray(parsed.entries) ? parsed.entries : []
    }
  } catch {
    return { updated: '', entries: [] }
  }
}

function kbxTypeLabel(type) {
  return KBX_TYPE_TEXT[type] || type || '未分类'
}

function kbxNotice(text) {
  return text ? h(Note, { tone: 'ok' }, '✓ ' + text) : null
}

function kbxPreviewBlock(preview, onClose) {
  if (!preview.path) return null
  return h(
    'div',
    { className: 'ddj-item', style: { marginTop: 12 } },
    h(
      'div',
      { className: 'ddj-row', style: { justifyContent: 'space-between' } },
      h('strong', null, '文件预览'),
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
        ? h(ErrorBox, { error: preview.error })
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
    h(Note, null, '预览由 /api/file/read 返回，超过 20000 字符会截断；工作区外路径会被后端拒绝。')
  )
}

function KbView({ initialScope, readOnly }) {
  // 2026-11-25 去冗余：左栏「全局知识库」只读（浏览 + 检索 + 预览），
  // 写入 / 备份 / 重建 / 写交接班 只在右栏「项目知识库」（initialScope='project'）出现。
  const writable = readOnly === false ? true : initialScope === 'project'
  const kb = useApi('/api/kb')
  const project = useApi('/api/kb/project')
  const handoff = useApi('/api/handoff')
  const pipeline = useApi('/api/pipeline/status')
  const addAction = useAction()
  const backupAction = useAction()
  const regenerateAction = useAction()
  const handoffWriteAction = useAction()
  const handoffClearAction = useAction()

  const [scope, setScope] = useState(initialScope === 'project' ? 'project' : 'global')
  const [typeFilter, setTypeFilter] = useState('')
  const [category, setCategory] = useState('papers')
  const [query, setQuery] = useState('')
  const [searchState, setSearchState] = useState({ loading: false, data: null, error: null, for: '' })
  const [preview, setPreview] = useState({ path: '', loading: false, content: '', error: null })
  const [addForm, setAddForm] = useState({ title: '', type: 'learning', scope: 'project', body: '' })
  const [addNotice, setAddNotice] = useState('')
  const [maintenanceNotice, setMaintenanceNotice] = useState('')
  const [handoffText, setHandoffText] = useState('')
  const [handoffNotice, setHandoffNotice] = useState('')
  const [handoffContent, setHandoffContent] = useState({ loading: false, content: '', error: null })

  const index = useMemo(() => kbxParseIndex(kb.data && kb.data.index), [kb.data])
  const allEntries = index.entries || []
  const globalEntries = useMemo(
    () => allEntries.filter((entry) => entry.scope !== 'project'),
    [allEntries]
  )
  const visibleGlobal = useMemo(() => {
    const list = typeFilter ? globalEntries.filter((entry) => entry.type === typeFilter) : globalEntries
    return list.slice().sort((a, b) => Number(b.mtime || 0) - Number(a.mtime || 0))
  }, [globalEntries, typeFilter])

  const lib = project.data && project.data.lib ? project.data.lib : null
  const projectName = (project.data && project.data.project) || ''
  const workspace = (pipeline.data && pipeline.data.workspace) || ''
  const handoffInfo = (handoff.data && handoff.data.handoff) || null
  const handoffPath = handoffInfo && handoffInfo.exists ? handoffInfo.path || '' : ''
  const handoffMeta = (handoffInfo && handoffInfo.meta) || {}

  useEffect(() => {
    if (!handoffPath) {
      setHandoffContent({ loading: false, content: '', error: null })
      return undefined
    }
    let alive = true
    setHandoffContent({ loading: true, content: '', error: null })
    ddjApi('/api/file/read?path=' + encodeURIComponent(handoffPath))
      .then((data) => {
        if (!alive) return
        const checked = kbxEnsureOk(data, '读取交接班正文失败')
        setHandoffContent({ loading: false, content: checked.content || '', error: null })
      })
      .catch((error) => {
        if (alive) setHandoffContent({ loading: false, content: '', error })
      })
    return () => {
      alive = false
    }
  }, [handoffPath])

  function readFile(path, label) {
    if (!path) return
    setPreview({ path: path, loading: true, content: '', error: null })
    ddjApi('/api/file/read?path=' + encodeURIComponent(path))
      .then((data) => {
        const checked = kbxEnsureOk(data, '读取' + (label || '文件') + '失败')
        setPreview({ path: path, loading: false, content: checked.content || '', error: null })
      })
      .catch((error) => setPreview({ path: path, loading: false, content: '', error }))
  }

  async function onSearch() {
    const text = query.trim()
    if (!text) {
      setSearchState({ loading: false, data: null, error: null, for: '' })
      return
    }
    setSearchState({ loading: true, data: null, error: null, for: text })
    try {
      const params = ['q=' + encodeURIComponent(text), 'scope=' + encodeURIComponent(scope)]
      if (typeFilter) params.push('type=' + encodeURIComponent(typeFilter))
      const data = await ddjApi('/api/kb/search?' + params.join('&'))
      // 后端 /api/kb/search 只返回 { entries }（无 ok 字段）：形状不对就明确报错，不当成"0 条结果"。
      if (!data || !Array.isArray(data.entries)) throw new Error('后端返回格式异常（缺少 entries 数组）')
      setSearchState({ loading: false, data: data, error: null, for: text })
    } catch (error) {
      setSearchState({ loading: false, data: null, error: error, for: text })
    }
  }

  function clearSearch() {
    setQuery('')
    setSearchState({ loading: false, data: null, error: null, for: '' })
  }

  async function onAdd() {
    setAddNotice('')
    const payload = {
      title: addForm.title,
      type: addForm.type,
      scope: addForm.scope,
      body: addForm.body,
      source: 'DSH 工作台'
    }
    const result = await addAction.run(async () => {
      const data = await ddjApi('/api/kb/add', { method: 'POST', body: payload })
      return kbxEnsureOk(data, '写入知识库失败')
    }, undefined)
    if (result) {
      const actualScope = result.scope === 'global' ? '全局' : '项目'
      setAddNotice('已写入：' + (result.path || '') + '（实际范围：' + actualScope + '）')
      setAddForm(Object.assign({}, addForm, { title: '', body: '' }))
      kb.reload()
      project.reload()
    }
  }

  async function onBackup() {
    setMaintenanceNotice('')
    const result = await backupAction.run(async () => {
      const data = await ddjApi('/api/kb/backup', { method: 'POST' })
      return kbxEnsureOk(data, '知识库备份失败')
    }, undefined)
    if (result) {
      setMaintenanceNotice(
        result.status === 'no-changes' ? '备份检查完成：知识库没有新变更需要提交' : '知识库已备份（全局库 git 提交完成）'
      )
    }
  }

  async function onRegenerate() {
    setMaintenanceNotice('')
    const result = await regenerateAction.run(async () => {
      const data = await ddjApi('/api/kb/regenerate', { method: 'POST' })
      return kbxEnsureOk(data, '重建知识库索引失败')
    }, undefined)
    if (result) {
      setMaintenanceNotice('知识库摘要已重建（_digest.md）')
      kb.reload()
    }
  }

  async function onHandoffWrite() {
    // 危险操作：后端会整篇覆盖 工程文件/交接班.md
    if (!window.confirm('写入交接班会整篇覆盖 工程文件/交接班.md（当前正文会被替换）。确定继续？')) return
    setHandoffNotice('')
    const result = await handoffWriteAction.run(async () => {
      const data = await ddjApi('/api/handoff/write', { method: 'POST', body: { content: handoffText } })
      return kbxEnsureOk(data, '写入交接班失败')
    }, undefined)
    if (result) {
      setHandoffNotice('交接班已写入（含管线快照与自动工作总结）：' + (result.path || ''))
      setHandoffText('')
      handoff.reload()
    }
  }

  async function onHandoffClear() {
    setHandoffNotice('')
    const result = await handoffClearAction.run(async () => {
      const data = await ddjApi('/api/handoff/clear', { method: 'POST' })
      if (!data || data.ok !== true) throw new Error('标记已处理失败：没有可标记的交接班记录')
      return data
    }, undefined)
    if (result) {
      setHandoffNotice('交接班已标记为已处理（只写入 meta.processed，不删除正文）')
      handoff.reload()
    }
  }

  function renderGlobalList() {
    if (!visibleGlobal.length) {
      return h(Empty, null, typeFilter ? '该分类下暂无全局条目' : '全局库暂无条目')
    }
    return h(
      'div',
      { className: 'ddj-list', style: { marginTop: 10 } },
      visibleGlobal.slice(0, 80).map((entry, position) =>
        h(
          'div',
          { key: entry.path || entry.title || position, className: 'ddj-item' },
          h(
            'div',
            { className: 'ddj-row' },
            h(Chip, null, kbxTypeLabel(entry.type)),
            h('strong', null, entry.title || '未命名条目'),
            h(Chip, { tone: 'ok' }, '全局')
          ),
          h(
            'div',
            { className: 'ddj-muted', style: { marginTop: 4 } },
            [
              entry.source ? '来源：' + entry.source : '',
              entry.tags && entry.tags.length ? '标签：' + entry.tags.slice(0, 4).join('、') : '',
              entry.mtime ? fmtTime(entry.mtime) : ''
            ]
              .filter(Boolean)
              .join(' · ')
          ),
          entry.path
            ? h(
                'div',
                { className: 'ddj-row', style: { marginTop: 6 } },
                h(Btn, { variant: 'ghost', onClick: () => readFile(entry.path, '条目') }, '预览文件')
              )
            : null
        )
      ),
      visibleGlobal.length > 80 ? h(Note, null, '仅显示前 80 条，共 ' + visibleGlobal.length + ' 条；可用检索缩小范围。') : null
    )
  }

  function projectCategoryItems() {
    if (category === 'conclusions') {
      if (!workspace) return []
      return [
        {
          name: 'research_conclusions.md',
          path: workspace.replace(/\/+$/, '') + '/工程文件/kb/research_conclusions.md'
        }
      ]
    }
    if (!lib) return []
    const items = lib[category]
    return Array.isArray(items) ? items : []
  }

  function renderProjectList() {
    if (project.error) return h(ErrorBox, { error: project.error, onRetry: project.reload })
    if (!project.data) return h(Spinner)
    const items = projectCategoryItems()
    const categoryLabel = (
      KBX_PROJECT_CATEGORIES.find((item) => item.key === category) || { label: category }
    ).label
    return h(
      'div',
      { style: { marginTop: 10 } },
      h('p', { className: 'ddj-muted', style: { margin: '0 0 8px' } }, '项目：' + (projectName || '未绑定') + ' · 分类：' + categoryLabel + ' · ' + items.length + ' 项'),
      category === 'conclusions'
        ? h(Note, null, '研究结论索引由「结果」页的「同步结论库」生成（工程文件/kb/research_conclusions.md）；若从未同步过，预览会提示文件不存在。')
        : null,
      items.length
        ? h(
            'div',
            { className: 'ddj-list' },
            items.map((item, position) =>
              h(
                'div',
                { key: item.path || item.name || position, className: 'ddj-item' },
                h(
                  'div',
                  { className: 'ddj-row' },
                  h('strong', null, item.name || short(item.path || '', 60)),
                  item.kind ? h(Chip, null, item.kind) : null
                ),
                h('div', { className: 'ddj-muted', style: { marginTop: 4 } }, short(item.path || '', 120)),
                item.path
                  ? h(
                      'div',
                      { className: 'ddj-row', style: { marginTop: 6 } },
                      h(Btn, { variant: 'ghost', onClick: () => readFile(item.path, categoryLabel) }, '预览文件')
                    )
                  : null
              )
            )
          )
        : h(Empty, null, '该分类暂无条目')
    )
  }

  function renderSearchResults() {
    if (searchState.loading) return h(Spinner)
    if (searchState.error) return h(ErrorBox, { error: kbxMapError(searchState.error) })
    const entries = (searchState.data && searchState.data.entries) || []
    if (!entries.length) return h(Empty, null, '没有命中「' + searchState.for + '」的条目')
    return h(
      'div',
      { style: { marginTop: 10 } },
      h('p', { className: 'ddj-muted', style: { margin: '0 0 8px' } }, '检索「' + searchState.for + '」命中 ' + entries.length + ' 条（后端 /api/kb/search）'),
      h(
        'div',
        { className: 'ddj-list' },
        entries.slice(0, 80).map((entry, position) =>
          h(
            'div',
            { key: entry.path || entry.title || position, className: 'ddj-item' },
            h(
              'div',
              { className: 'ddj-row' },
              h(Chip, null, kbxTypeLabel(entry.type)),
              h('strong', null, entry.title || '未命名条目'),
              entry.scope === 'global' ? h(Chip, { tone: 'ok' }, '全局') : h(Chip, null, entry.project || '项目')
            ),
            h(
              'div',
              { className: 'ddj-muted', style: { marginTop: 4 } },
              [entry.source, entry.doi ? 'DOI ' + entry.doi : '', entry.path ? short(entry.path, 100) : '']
                .filter(Boolean)
                .join(' · ')
            ),
            entry.path
              ? h(
                  'div',
                  { className: 'ddj-row', style: { marginTop: 6 } },
                  h(Btn, { variant: 'ghost', onClick: () => readFile(entry.path, '检索结果') }, '预览文件')
                )
              : null
          )
        )
      )
    )
  }

  const browseBody = h(
    'div',
    null,
    h(
      'div',
      { className: 'ddj-row' },
      h(Btn, { variant: scope === 'global' ? 'primary' : undefined, onClick: () => setScope('global') }, '全局库'),
      h(Btn, { variant: scope === 'project' ? 'primary' : undefined, onClick: () => setScope('project') }, '项目库'),
      h(
        'span',
        { className: 'ddj-muted' },
        scope === 'global' ? '全局条目 ' + globalEntries.length + ' 条' : '项目：' + (projectName || '未绑定')
      ),
      h(Btn, { variant: 'ghost', onClick: () => (scope === 'global' ? kb.reload() : project.reload()) }, '刷新')
    ),
    h(
      'div',
      { className: 'ddj-row', style: { marginTop: 8 } },
      h(Input, {
        value: query,
        placeholder: '搜索知识库（标题 / 标签 / 来源）',
        style: { flex: '1 1 240px' },
        onChange: (event) => setQuery(event.target.value),
        onKeyDown: (event) => {
          if (event.key === 'Enter') onSearch()
        }
      }),
      h(Btn, { onClick: onSearch, disabled: searchState.loading }, searchState.loading ? '检索中…' : '检索'),
      searchState.data ? h(Btn, { variant: 'ghost', onClick: clearSearch }, '清除检索') : null
    ),
    h(
      'div',
      { className: 'ddj-row', style: { marginTop: 10 } },
      (scope === 'global' ? KBX_GLOBAL_TYPES : KBX_PROJECT_CATEGORIES).map((item) => {
        const value = scope === 'global' ? item.value : item.key
        const active = scope === 'global' ? typeFilter === item.value : category === item.key
        return h(
          Btn,
          {
            key: value || 'all',
            variant: active ? 'primary' : 'ghost',
            onClick: () => {
              if (scope === 'global') {
                setTypeFilter(item.value)
              } else {
                setCategory(item.key)
              }
              if (searchState.data) clearSearch()
            }
          },
          item.label
        )
      })
    ),
    searchState.data || searchState.loading
      ? renderSearchResults()
      : scope === 'global'
        ? renderGlobalList()
        : renderProjectList(),
    kbxPreviewBlock(preview, () => setPreview({ path: '', loading: false, content: '', error: null }))
  )

  const addBody = h(
    'div',
    null,
    h(
      Field,
      { label: '标题', hint: '留空时后端记为「未命名笔记」' },
      h(Input, {
        value: addForm.title,
        placeholder: '条目标题',
        onChange: (event) => setAddForm(Object.assign({}, addForm, { title: event.target.value }))
      })
    ),
    h(
      Field,
      { label: '类型' },
      h(Select, {
        value: addForm.type,
        options: KBX_ADD_TYPES,
        onChange: (event) => setAddForm(Object.assign({}, addForm, { type: event.target.value }))
      })
    ),
    h(
      Field,
      { label: '写入范围', hint: '全局库只接受「教训 lesson」与扩展工具类写入；其它类型会被后端归入项目库' },
      h(Select, {
        value: addForm.scope,
        options: [
          { value: 'project', label: '项目库（工程文件/kb）' },
          { value: 'global', label: '全局库（~/ddj/kb）' }
        ],
        onChange: (event) => setAddForm(Object.assign({}, addForm, { scope: event.target.value }))
      })
    ),
    h(
      Field,
      { label: '正文' },
      h(Textarea, {
        value: addForm.body,
        rows: 5,
        placeholder: 'Markdown 正文；写入后自动重建知识库摘要',
        onChange: (event) => setAddForm(Object.assign({}, addForm, { body: event.target.value }))
      })
    ),
    h(
      'div',
      { className: 'ddj-row', style: { marginTop: 10 } },
      h(Btn, { variant: 'primary', onClick: onAdd, disabled: addAction.busy }, addAction.busy ? '写入中…' : '写入知识库')
    ),
    addAction.error ? h(ErrorBox, { error: kbxMapError(addAction.error) }) : null,
    kbxNotice(addNotice),
    h(Note, null, '新增只在本地写入 Markdown 并更新索引；知识库条目是工作记忆，不是已核验的科学结论。')
  )

  const maintenanceBody = h(
    'div',
    null,
    h(
      'div',
      { className: 'ddj-row' },
      h(Btn, { onClick: onBackup, disabled: backupAction.busy }, backupAction.busy ? '备份中…' : '备份知识库'),
      h(Btn, { onClick: onRegenerate, disabled: regenerateAction.busy }, regenerateAction.busy ? '重建中…' : '重建索引与摘要')
    ),
    backupAction.error ? h(ErrorBox, { error: kbxMapError(backupAction.error) }) : null,
    regenerateAction.error ? h(ErrorBox, { error: kbxMapError(regenerateAction.error) }) : null,
    kbxNotice(maintenanceNotice),
    h(Note, null, '备份 = 对 ~/ddj/kb 做 git 提交；重建索引 = 重写 _digest.md。两者都不会删除条目正文。')
  )

  const digestBody = h(
    'div',
    null,
    kb.error
      ? h(ErrorBox, { error: kb.error, onRetry: kb.reload })
      : !kb.data
        ? h(Spinner)
        : h(
            'div',
            null,
            h(
              'div',
              { className: 'ddj-row', style: { marginBottom: 8 } },
              h(Chip, null, '索引更新：' + (index.updated || '未知')),
              h(Chip, null, '索引条目 ' + allEntries.length + ' 条')
            ),
            h(
              'pre',
              {
                style: {
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                  margin: 0,
                  fontFamily: 'inherit',
                  fontSize: 12,
                  maxHeight: 380,
                  overflow: 'auto'
                }
              },
              kb.data.digest || '暂无摘要（可点击「重建索引与摘要」）'
            )
          ),
    h(Note, null, '摘要由后端按全局库 + 当前项目库 + 交接痕迹生成，只读展示；阅读顺序：先全局库 → 再交接班 → 最后项目库。')
  )

  const handoffCardBody = handoff.error
    ? h(ErrorBox, { error: handoff.error, onRetry: handoff.reload })
    : !handoff.data
      ? h(Spinner)
      : !handoffInfo || !handoffInfo.exists
        ? h(
            'div',
            null,
            h(Empty, null, '当前项目没有交接班记录'),
            h(Note, null, '写入交接班会生成 工程文件/交接班.md（含管线快照、自动工作总结与审计状态），供下一位接手者阅读。')
          )
        : h(
            'div',
            null,
            h(KV, {
              items: [
                { label: '记录文件', value: handoffInfo.path || '' },
                { label: '最近交接', value: handoffMeta.lastHandoffAt || handoffInfo.updated || '未记录' },
                { label: '交接次数', value: String(handoffMeta.handoffCount || 0) },
                {
                  label: '处理状态',
                  value: handoffMeta.processed
                    ? '已标记处理' + (handoffMeta.processedAt ? '（' + handoffMeta.processedAt + '）' : '')
                    : '待处理'
                },
                { label: '场景', value: handoffMeta.scenario || '未记录' },
                { label: '当前步骤', value: handoffMeta.currentStep || '未记录' },
                { label: '下一步', value: handoffMeta.nextStep || '未记录' },
                {
                  label: '缺失产物',
                  value:
                    handoffMeta.missingArtifacts && handoffMeta.missingArtifacts.length
                      ? handoffMeta.missingArtifacts.join('、')
                      : '无'
                },
                { label: '最近摘要', value: handoffMeta.lastHandoffContent || '未记录' }
              ]
            }),
            handoffMeta.plan && handoffMeta.plan.length
              ? h(
                  'div',
                  { className: 'ddj-row', style: { marginTop: 10 } },
                  handoffMeta.plan.map((step, position) =>
                    h(Chip, { key: position, tone: step.status === 'done' ? 'ok' : step.status === 'stale' ? 'warn' : undefined }, step.label + '：' + (step.status || '?'))
                  )
                )
              : null,
            handoffMeta.upcoming && handoffMeta.upcoming.length
              ? h('p', { className: 'ddj-muted', style: { margin: '8px 0 0' } }, '后续步骤：' + handoffMeta.upcoming.join('、'))
              : null,
            h('h4', { style: { margin: '14px 0 6px' } }, '交接班正文'),
            handoffContent.loading
              ? h(Spinner)
              : handoffContent.error
                ? h(ErrorBox, { error: kbxMapError(handoffContent.error) })
                : h(
                    'pre',
                    {
                      style: {
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'break-word',
                        margin: 0,
                        fontFamily: 'inherit',
                        fontSize: 12,
                        maxHeight: 360,
                        overflow: 'auto'
                      }
                    },
                    handoffContent.content || '（正文为空）'
                  ),
            h(
              'div',
              { className: 'ddj-row', style: { marginTop: 10 } },
              h(Btn, { onClick: handoff.reload }, '刷新交接班'),
              writable
                ? h(
                    Btn,
                    { onClick: onHandoffClear, disabled: handoffClearAction.busy || handoffMeta.processed === true },
                    handoffClearAction.busy ? '标记中…' : handoffMeta.processed ? '已标记处理' : '标记已处理'
                  )
                : null
            ),
            handoffClearAction.error ? h(ErrorBox, { error: kbxMapError(handoffClearAction.error) }) : null,
            h(Note, null, '「标记已处理」只更新文件头 meta.processed，不删除交接内容；接手者仍可阅读。')
          )

  const handoffWriteBody = h(
    'div',
    { style: { marginTop: 12 } },
    h(
      Field,
      { label: '本次交接说明', hint: '进展 / 待办 / 遗留问题；留空时后端写入「以管线状态快照为准」' },
      h(Textarea, {
        value: handoffText,
        rows: 4,
        placeholder: '例：已完成文献检索与筛选，纳入 12 篇；下一步做 Meta 分析……',
        onChange: (event) => setHandoffText(event.target.value)
      })
    ),
    h(
      'div',
      { className: 'ddj-row' },
      h(Btn, { variant: 'primary', onClick: onHandoffWrite, disabled: handoffWriteAction.busy }, handoffWriteAction.busy ? '写入中…' : '写入交接班')
    ),
    handoffWriteAction.error ? h(ErrorBox, { error: kbxMapError(handoffWriteAction.error) }) : null,
    kbxNotice(handoffNotice)
  )

  return h(
    'div',
    { className: 'ddj-grid' },
    h(Card, { title: '知识库', subtitle: '全局库 ~/ddj/kb 与项目库 工程文件/kb · 分类浏览、检索与文件预览', wide: true }, browseBody),
    writable
      ? h(Card, { title: '写入知识库', subtitle: 'POST /api/kb/add' }, addBody)
      : h(Note, null, '全局知识库为只读视图：写入 / 备份 / 重建 / 写交接班请到右栏「项目知识库」。'),
    writable ? h(Card, { title: '维护', subtitle: '备份与摘要重建' }, maintenanceBody) : null,
    h(Card, { title: '知识库摘要', subtitle: 'GET /api/kb 返回的 digest 字段（跨窗口记忆）', wide: true }, digestBody),
    h(
      Card,
      { title: writable ? '交接班' : '交接班（只读）', subtitle: writable ? '读取 / 写入 / 标记已处理（GET + POST /api/handoff*）' : '读取与处理状态（只读；写入在右栏「项目知识库」）', wide: true },
      handoffCardBody,
      writable ? handoffWriteBody : null
    )
  )
}

MODULES.push({
  id: 'kb',
  label: '知识库',
  order: 60,
  View: function KbViewExport(props) {
    return h(KbView, { initialScope: props && props.initialScope })
  }
})
