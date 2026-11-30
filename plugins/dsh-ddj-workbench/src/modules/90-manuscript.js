/**
 * 手稿模块：扫描 手稿文书/ 与 结果文件/manuscript/、文本/Markdown/DOCX 预览、全局作者库读写。
 * 数据来自 DSH Host 新增的本地路由 /ddj-host/*（不经过 /ddj-api 控制面代理）：
 *   GET  /ddj-host/fs/list?path=<相对项目根>  → { ok, workspace, entries:[{name,path,dir,size,mtime}] }
 *   GET  /ddj-host/fs/read?path=<相对路径>    → { ok, text, truncated }
 *   GET  /ddj-host/docx?path=<相对路径>       → { ok, html }（宿主无 docx 转换能力时返回 501）
 *   GET  /ddj-host/authors                    → { ok, authors:[...] }
 *   POST /ddj-host/authors { authors:[...] }  → { ok }
 * 页面只展示相对路径，不回显绝对家目录。
 * PDF/DOCX 等二进制格式点击后优先通过 DSH 右侧栏文档预览打开；面板内仅保留文本/Markdown 预览，并提供「关闭预览」。
 */

const MANUSCRIPT_ROOTS = ['手稿文书', '结果文件/manuscript']

async function manuscriptHostApi(path, init) {
  const options = Object.assign({}, init || {})
  options.headers = Object.assign({ accept: 'application/json' }, (init && init.headers) || {})
  if (options.body && typeof options.body !== 'string') {
    options.headers['content-type'] = 'application/json'
    options.body = JSON.stringify(options.body)
  }
  options.headers = Object.assign({ 'x-ddj-workbench': '1' }, options.headers || {})
  let response
  try {
    response = await fetch('/ddj-host' + path, options)
  } catch (error) {
    const network = new Error('无法访问本地宿主路由 /ddj-host（Host 插件未就绪，或 DSH 应用尚未重启）')
    network.status = 0
    throw network
  }
  const text = await response.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = { raw: text }
  }
  if (!response.ok) {
    const fallback =
      response.status === 404
        ? '宿主路由不存在（404）'
        : response.status === 501
          ? '宿主能力未实现（501）'
          : response.status === 503
            ? '宿主能力暂不可用（503）'
            : 'HTTP ' + response.status
    const error = new Error((data && (data.error || data.message || data.detail)) || fallback)
    error.status = response.status
    error.data = data
    throw error
  }
  return data
}

/** 后端控制面（带当前会话上下文，不依赖 Host 工作区缓存）优先；旧后端缺失路由时回退 /ddj-host。 */
async function manuscriptBackendApi(path, init) {
  const options = Object.assign({}, init || {})
  options.headers = Object.assign({ accept: 'application/json' }, (init && init.headers) || {})
  if (options.body && typeof options.body !== 'string') {
    options.headers['content-type'] = 'application/json'
    options.body = JSON.stringify(options.body)
  }
  options.headers = Object.assign({ 'x-ddj-workbench': '1' }, options.headers || {})
  let response
  try {
    response = await fetch('/ddj-api/api/manuscript' + path, options)
  } catch (error) {
    const network = new Error('无法访问叮咚鸡后端工作区文件接口')
    network.status = 0
    throw network
  }
  const text = await response.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = { raw: text }
  }
  if (!response.ok) {
    const error = new Error((data && (data.error || data.message || data.detail)) || 'HTTP ' + response.status)
    error.status = response.status
    error.data = data
    throw error
  }
  return data
}

async function manuscriptFileApi(path, init, hostPath) {
  try {
    return await manuscriptBackendApi(path, init)
  } catch (error) {
    const status = error && error.status
    if (status === 0 || status === 404 || status === 405 || status === 501) {
      return manuscriptHostApi(hostPath || path, init)
    }
    throw error
  }
}

function manuscriptFileKind(name) {
  const value = String(name || '').toLowerCase()
  if (/\.(md|markdown)$/.test(value)) return 'markdown'
  if (/\.(txt|tex|text)$/.test(value)) return 'text'
  if (/\.docx$/.test(value)) return 'docx'
  if (/\.pdf$/.test(value)) return 'pdf'
  return 'other'
}

function manuscriptKindLabel(kind) {
  return { markdown: 'Markdown', text: '纯文本', docx: 'DOCX', pdf: 'PDF' }[kind] || '其他'
}

function manuscriptSize(bytes) {
  const size = Number(bytes || 0)
  if (!size) return ''
  if (size < 1024) return size + ' B'
  if (size < 1024 * 1024) return (size / 1024).toFixed(1) + ' KB'
  return (size / 1024 / 1024).toFixed(1) + ' MB'
}

function manuscriptTime(value) {
  if (value === undefined || value === null || value === '') return ''
  if (typeof value === 'number') return fmtTime(new Date(value < 1e12 ? value * 1000 : value).toISOString())
  return fmtTime(value)
}

function manuscriptParent(current, root) {
  if (!current || current === root) return root
  const parts = String(current).split('/')
  parts.pop()
  const parent = parts.join('/')
  if (!parent || parent.length < root.length) return root
  return parent
}

/**
 * 两条列表路由的 entry 形状不同，这里只按后端真实形状取：
 *   /api/manuscript/list  → { name, dir, size, mtime }（**无 path**，相对路径由当前目录 + name 拼出）
 *   /ddj-host/fs/list     → { name, path, dir, size, mtime }
 */
function manuscriptEntryPath(entry, current) {
  if (entry && entry.path) return String(entry.path)
  const name = String((entry && entry.name) || '')
  return current ? current + '/' + name : name
}

function manuscriptIsDir(entry) {
  return !!(entry && entry.dir === true)
}

function manuscriptIsHostUnavailable(error) {
  const status = error && error.status
  return !status || status === 404 || status === 501 || status === 503
}

function sanitizeDocxHtml(html) {
  const source = String(html || '')
  if (!source) return ''
  if (typeof DOMParser === 'undefined') return ''
  const doc = new DOMParser().parseFromString(source, 'text/html')
  doc.querySelectorAll('script,style,link,base,iframe,object,embed,form,meta').forEach((node) => node.remove())
  const walk = [doc.body, ...doc.body.querySelectorAll('*')]
  for (const el of walk) {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase()
      if (name.startsWith('on') || name === 'srcdoc') {
        el.removeAttribute(attr.name)
        continue
      }
      if ((name === 'href' || name === 'src' || name === 'xlink:href') && /^\s*(javascript|vbscript|data:text\/html)/i.test(attr.value)) {
        el.removeAttribute(attr.name)
      }
    }
  }
  return doc.body.innerHTML
}

MODULES.push({
  id: 'manuscript',
  label: '手稿',
  order: 90,
  View: function ManuscriptView() {
    const [dirs, setDirs] = useState(() =>
      MANUSCRIPT_ROOTS.map((root) => ({ root, current: root, entries: [], loading: true, error: null, notice: '' })),
    )
    const [hostIssue, setHostIssue] = useState('')
    const [preview, setPreview] = useState(null)
    const previewSeq = useRef(0)
    const [authorState, setAuthorState] = useState({ loading: true, error: null, list: [] })
    const [authorNote, setAuthorNote] = useState('')
    const [authorBusy, setAuthorBusy] = useState(false)
    const [authorApplyNote, setAuthorApplyNote] = useState('')
    const [authorApplyBusy, setAuthorApplyBusy] = useState(false)

    function noteHostIssue(error) {
      if (manuscriptIsHostUnavailable(error)) {
        setHostIssue(String((error && error.message) || error || '宿主路由不可用'))
      }
    }

    async function loadDir(index, relative) {
      setDirs((prev) => prev.map((dir, at) => (at === index ? Object.assign({}, dir, { loading: true, error: null, notice: '', current: relative }) : dir)))
      try {
        const data = await manuscriptFileApi('/list?path=' + encodeURIComponent(relative), null, '/fs/list?path=' + encodeURIComponent(relative))
        const entries = Array.isArray(data && data.entries) ? data.entries : []
        setDirs((prev) =>
          prev.map((dir, at) =>
            at === index
              ? { root: dir.root, current: relative, loading: false, error: null, notice: data && data.ok === false ? String(data.error || '目录不可读') : '', entries }
              : dir,
          ),
        )
        if (hostIssue) setHostIssue('')
      } catch (error) {
        noteHostIssue(error)
        setDirs((prev) => prev.map((dir, at) => (at === index ? Object.assign({}, dir, { loading: false, entries: [], error }) : dir)))
      }
    }

    async function loadAuthors() {
      setAuthorState((prev) => Object.assign({}, prev, { loading: true, error: null }))
      try {
        const data = await manuscriptHostApi('/authors')
        const list = Array.isArray(data && data.authors) ? data.authors : Array.isArray(data && data.items) ? data.items : []
        setAuthorState({ loading: false, error: null, list: list.map((author) => Object.assign({ corresponding: false }, author)) })
        if (hostIssue) setHostIssue('')
      } catch (error) {
        noteHostIssue(error)
        setAuthorState({ loading: false, error, list: [] })
      }
    }

    function retryAll() {
      setHostIssue('')
      loadDir(0, MANUSCRIPT_ROOTS[0])
      loadDir(1, MANUSCRIPT_ROOTS[1])
      loadAuthors()
    }

    useEffect(() => {
      loadDir(0, MANUSCRIPT_ROOTS[0])
      loadDir(1, MANUSCRIPT_ROOTS[1])
      loadAuthors()
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    async function openFile(entry, current) {
      const requestId = (previewSeq.current += 1)
      const path = manuscriptEntryPath(entry, current)
      const name = String(entry.name || path.split('/').pop())
      const kind = manuscriptFileKind(name)
      const basePreview = { path, name, kind, loading: false, text: '', truncated: false, html: '', error: null, docxFailed: false, nativeOnly: kind === 'pdf' || kind === 'other', openedInSidebar: false, sidebarError: null }
      // PDF / DOCX 直接交给 DSH 右侧栏文档预览（比面板内转换更接近原件，也支持分页/搜索）。
      if (kind !== 'markdown' && kind !== 'text') {
        try {
          runtime.openFilePreview(path)
          setPreview(Object.assign({}, basePreview, { openedInSidebar: true }))
          return
        } catch (error) {
          setPreview(Object.assign({}, basePreview, { loading: kind === 'docx', sidebarError: error }))
          if (kind !== 'docx') return
        }
      }
      setPreview(Object.assign({}, basePreview, { loading: true }))
      if (kind === 'pdf' || kind === 'other') {
        setPreview((prev) => Object.assign({}, prev, { loading: false }))
        return
      }
      try {
        if (kind === 'docx') {
          try {
            const data = await manuscriptFileApi('/docx?path=' + encodeURIComponent(path), null, '/docx?path=' + encodeURIComponent(path))
            if (requestId !== previewSeq.current) return
            if (data && typeof data.html === 'string' && data.html) {
              setPreview((prev) => Object.assign({}, prev, { loading: false, html: data.html }))
            } else {
              throw new Error('DOCX 解析未返回可用 HTML')
            }
          } catch (error) {
            noteHostIssue(error)
            setPreview((prev) => Object.assign({}, prev, { loading: false, error, docxFailed: true }))
          }
        } else {
          const data = await manuscriptFileApi('/read?path=' + encodeURIComponent(path), null, '/fs/read?path=' + encodeURIComponent(path))
          if (requestId !== previewSeq.current) return
          if (data && data.ok === false) throw new Error(data.error || '读取失败')
          setPreview((prev) =>
            Object.assign({}, prev, {
              loading: false,
              text: String((data && data.text) || ''),
              truncated: !!(data && data.truncated),
            }),
          )
        }
      } catch (error) {
        if (requestId !== previewSeq.current) return
        noteHostIssue(error)
        setPreview((prev) => Object.assign({}, prev, { loading: false, error }))
      }
    }

    function updateAuthor(index, key, value) {
      setAuthorState((prev) =>
        Object.assign({}, prev, {
          list: prev.list.map((author, at) => (at === index ? Object.assign({}, author, { [key]: value }) : author)),
        }),
      )
    }

    function addAuthor() {
      setAuthorState((prev) =>
        Object.assign({}, prev, {
          list: prev.list.concat([{ name: '', affiliation: '', orcid: '', contribution: '', corresponding: false }]),
        }),
      )
      setAuthorNote('')
    }

    function removeAuthor(index) {
      setAuthorState((prev) => Object.assign({}, prev, { list: prev.list.filter((author, at) => at !== index) }))
      setAuthorNote('未保存的修改会在点击“保存作者库”后生效。')
    }

    async function saveAuthors() {
      const list = authorState.list.map((author) => ({
        name: String(author.name || '').trim(),
        affiliation: String(author.affiliation || '').trim(),
        orcid: String(author.orcid || '').trim(),
        contribution: String(author.contribution || '').trim(),
        corresponding: author.corresponding === true,
      }))
      const invalid = list.find((author) => !author.name || !author.affiliation)
      if (invalid) {
        setAuthorNote('保存失败：每位作者至少需要“姓名”和“单位”（后端会校验作者库格式）。')
        return
      }
      setAuthorBusy(true)
      setAuthorNote('')
      try {
        const data = await manuscriptHostApi('/authors', { method: 'POST', body: { authors: list } })
        if (!data || data.ok !== true) throw new Error((data && (data.error || data.message)) || '作者库保存失败')
        setAuthorNote('作者库已保存到本机全局投稿资料。写入手稿前请人工确认署名顺序、通讯作者与贡献声明。')
        loadAuthors()
      } catch (error) {
        noteHostIssue(error)
        setAuthorNote('保存失败：' + String((error && error.message) || error))
      } finally {
        setAuthorBusy(false)
      }
    }

    function currentAuthorsForApply() {
      return authorState.list
        .map((author) => ({
          name: String(author.name || '').trim(),
          affiliation: String(author.affiliation || '').trim(),
          orcid: String(author.orcid || '').trim(),
          contribution: String(author.contribution || '').trim(),
          corresponding: author.corresponding === true,
        }))
        .filter((author) => author.name && author.affiliation)
    }

    async function openWithSystemApp(path) {
      setAuthorApplyNote('')
      try {
        const data = await manuscriptHostApi('/open', { method: 'POST', body: { path } })
        if (!data || data.ok !== true) throw new Error((data && (data.error || data.message)) || '系统打开失败')
        setAuthorApplyNote('已交给系统应用打开：' + path)
      } catch (error) {
        noteHostIssue(error)
        setAuthorApplyNote('系统打开失败：' + String((error && error.message) || error))
      }
    }

    async function applyAuthorsToPreview() {
      if (!preview || !preview.path) return
      const authors = currentAuthorsForApply()
      if (!authors.length) {
        setAuthorApplyNote('作者库为空或缺少“姓名/单位”；请先在下方维护并保存作者库。')
        return
      }
      const names = authors.map((author, index) => `${index + 1}. ${author.name}${author.corresponding ? '（通讯作者）' : ''}`).join('\n')
      if (!window.confirm(`将以下作者写入「${preview.path}」？\n\n${names}\n\n写入前会自动备份原文件；署名顺序与贡献仍需全体作者确认。`)) return
      setAuthorApplyBusy(true)
      setAuthorApplyNote('')
      try {
        const data = await manuscriptHostApi('/authors/apply', { method: 'POST', body: { path: preview.path, authors } })
        if (!data || data.ok !== true) throw new Error((data && (data.error || data.message)) || '写入失败')
        setAuthorApplyNote(`已写入手稿：${data.path || preview.path}；备份：${data.backup || '（未返回备份路径）'}`)
        setPreview(null)
        await loadDir(0, dirs[0].current)
        await loadDir(1, dirs[1].current)
      } catch (error) {
        noteHostIssue(error)
        setAuthorApplyNote('写入手稿失败：' + String((error && error.message) || error))
      } finally {
        setAuthorApplyBusy(false)
      }
    }

    const entryRow = (entry, index, current) => {
      const isDir = manuscriptIsDir(entry)
      const name = String(entry.name || '')
      const path = manuscriptEntryPath(entry, current)
      const meta = isDir ? '目录' : [manuscriptKindLabel(manuscriptFileKind(name)), manuscriptSize(entry.size), manuscriptTime(entry.mtime)].filter(Boolean).join(' · ')
      return h(
        'button',
        {
          key: path || name || index,
          type: 'button',
          className: 'ddj-item',
          title: path,
          onClick: () => (isDir ? loadDir(index, path) : openFile(entry, current)),
          style: {
            display: 'flex',
            width: '100%',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 10,
            textAlign: 'left',
            font: 'inherit',
            color: 'var(--dsw-alias-label-primary)',
            cursor: 'pointer',
            marginBottom: 6,
          },
        },
        h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, (isDir ? '▸ ' : '') + name),
        h('span', { className: 'ddj-muted', style: { fontSize: 11, whiteSpace: 'nowrap', flexShrink: 0 } }, meta),
      )
    }

    const rootList = (dir, index) => {
      const sorted = (dir.entries || []).slice().sort((left, right) => {
        const leftDir = manuscriptIsDir(left) ? 0 : 1
        const rightDir = manuscriptIsDir(right) ? 0 : 1
        if (leftDir !== rightDir) return leftDir - rightDir
        return String(left.name || '').localeCompare(String(right.name || ''), 'zh-Hans-CN')
      })
      return h(
        'div',
        { key: dir.root, style: { marginBottom: 16 } },
        h(
          'div',
          { className: 'ddj-row', style: { justifyContent: 'space-between' } },
          h('strong', null, dir.root.replace(/\/$/, '') + '/'),
          h('span', { className: 'ddj-muted', style: { fontSize: 11 } }, sorted.length + ' 项'),
        ),
        h(
          'div',
          { className: 'ddj-row', style: { margin: '6px 0' } },
          h(Btn, { variant: 'ghost', onClick: () => loadDir(index, manuscriptParent(dir.current, dir.root)), disabled: dir.current === dir.root || dir.loading }, '上一级'),
          h(Btn, { variant: 'ghost', onClick: () => loadDir(index, dir.current), disabled: dir.loading }, dir.loading ? '读取中…' : '刷新'),
          h('span', { className: 'ddj-muted', style: { fontSize: 11, wordBreak: 'break-all' } }, dir.current),
        ),
        dir.loading
          ? h(Spinner)
          : dir.error
            ? h(Note, { tone: 'warn' }, '目录读取失败：' + String(dir.error.message || dir.error))
            : sorted.length
              ? h('div', null, sorted.slice(0, 200).map((entry, at) => entryRow(entry, index, dir.current)))
              : h(Empty, null, dir.notice || '目录为空'),
        sorted.length > 200 ? h('p', { className: 'ddj-muted', style: { fontSize: 11 } }, '仅展示前 200 项，请进入子目录查看。') : null,
      )
    }

    const previewBody = () => {
      if (!preview) return h(Empty, null, '点击左侧文件预览（Markdown / 纯文本 / DOCX）')
      if (preview.loading) return h(Spinner)
      const editable = preview.kind === 'markdown' || preview.kind === 'text'
      const closePreview = h(Btn, { variant: 'ghost', title: '关闭预览面板', onClick: () => setPreview(null) }, '× 关闭预览')
      const toolbar = h(
        'div',
        { className: 'ddj-row', style: { marginBottom: 8, flexWrap: 'wrap' } },
        h(Chip, null, manuscriptKindLabel(preview.kind)),
        h(Btn, { variant: 'ghost', onClick: () => void openWithSystemApp(preview.path) }, '用系统应用打开'),
        editable
          ? h(Btn, { variant: 'primary', disabled: authorApplyBusy, onClick: () => void applyAuthorsToPreview() }, authorApplyBusy ? '写入中…' : '写入手稿署名')
          : null,
        preview.truncated ? h(Chip, { tone: 'warn' }, '内容已截断') : null,
        !preview.openedInSidebar && preview.kind !== 'markdown' && preview.kind !== 'text'
          ? h(Btn, {
              variant: 'ghost',
              onClick: () => {
                try {
                  runtime.openFilePreview(preview.path)
                  setPreview((prev) => Object.assign({}, prev, { openedInSidebar: true, loading: false, sidebarError: null }))
                } catch (error) {
                  setPreview((prev) => Object.assign({}, prev, { sidebarError: error }))
                }
              },
            }, '在右侧栏预览')
          : null,
        closePreview,
      )
      if (preview.openedInSidebar) {
        return h(
          'div',
          null,
          toolbar,
          h(Note, { tone: 'ok' }, '已在 DSH 右侧栏打开该文件的文档预览；面板内不再重复渲染。'),
          preview.sidebarError ? h(Note, { tone: 'warn' }, '右侧栏打开记录：' + String(preview.sidebarError.message || preview.sidebarError)) : null,
          h('div', { className: 'ddj-row' }, h(Btn, { onClick: () => { try { runtime.openFilePreview(preview.path) } catch (error) { setPreview((prev) => Object.assign({}, prev, { sidebarError: error })) } } }, '再次在右侧栏打开')),
          h('p', { className: 'ddj-muted' }, '若右侧栏已关闭，点“再次在右侧栏打开”即可恢复；也可以随时关闭本预览。'),
        )
      }
      if (preview.docxFailed) {
        return h(
          'div',
          null,
          toolbar,
          preview.sidebarError ? h(Note, { tone: 'warn' }, '右侧栏预览打开失败：' + String(preview.sidebarError.message || preview.sidebarError)) : null,
          h(Note, { tone: 'warn' }, '面板内 DOCX 预览不可用：' + String((preview.error && (preview.error.message || preview.error)) || '宿主未提供 docx 转换能力')),
          h('p', { className: 'ddj-muted' }, '请用系统应用打开该文件（在访达中定位后打开）：' + preview.path),
          h(Note, null, 'DOCX 转换依赖本机 mammoth / macOS textutil；转换成功也不代表稿件内容或投稿材料已通过科学审查。'),
        )
      }
      if (preview.error) {
        return h(
          'div',
          null,
          toolbar,
          h(ErrorBox, { error: preview.error }),
          h('p', { className: 'ddj-muted' }, '请用系统应用打开该文件：' + preview.path),
        )
      }
      if (preview.nativeOnly) {
        return h(
          'div',
          null,
          toolbar,
          h(Note, { tone: 'warn' }, manuscriptKindLabel(preview.kind) + ' 不在面板内预览。'),
          h('p', { className: 'ddj-muted' }, '请用系统应用打开该文件：' + preview.path),
        )
      }
      if (preview.html) {
        return h(
          'div',
          null,
          toolbar,
          h('div', {
            dangerouslySetInnerHTML: { __html: sanitizeDocxHtml(preview.html) },
            style: {
              maxHeight: '60vh',
              overflow: 'auto',
              border: '1px solid var(--dsw-alias-border-l1)',
              borderRadius: 8,
              padding: '10px 14px',
              fontSize: 13,
              lineHeight: 1.65,
              wordBreak: 'break-word',
            },
          }),
          h(Note, null, 'DOCX 已由本机转换器转为语义 HTML（图片内联）；版式与 Word / WPS 可能略有差异，投稿前请以原件为准。'),
        )
      }
      return h(
        'div',
        null,
        toolbar,
        h(
          'pre',
          {
            style: {
              margin: 0,
              padding: '10px 12px',
              maxHeight: '60vh',
              overflow: 'auto',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              fontSize: 12,
              lineHeight: 1.6,
              border: '1px solid var(--dsw-alias-border-l1)',
              borderRadius: 8,
              background: 'var(--dsw-alias-bg-base)',
            },
          },
          preview.text,
        ),
        h(Note, null, preview.kind === 'markdown' ? 'Markdown 按原文展示，不做渲染，避免样式掩盖真实内容。' : '纯文本预览；写入或修改请回到本机编辑器。'),
      )
    }

    const authorsEditor = () => {
      if (authorState.loading) return h(Spinner)
      if (authorState.error) return h(ErrorBox, { error: authorState.error, onRetry: loadAuthors })
      return h(
        'div',
        null,
        h(
          'p',
          { className: 'ddj-muted' },
          '全局作者库保存在本机投稿资料目录（不在项目内）。字段：姓名、单位、ORCID、贡献声明、通讯作者标记；保存前请人工确认，作者库不会自动写入手稿，也不会向期刊提交稿件。',
        ),
        authorState.list.length
          ? h(
              'div',
              { className: 'ddj-list', style: { marginTop: 8 } },
              authorState.list.map((author, index) =>
                h(
                  'div',
                  { key: index, className: 'ddj-item' },
                  h(
                    'div',
                    { className: 'ddj-row', style: { justifyContent: 'space-between' } },
                    h('strong', null, '作者 ' + String(index + 1).padStart(2, '0')),
                    h(
                      'div',
                      { className: 'ddj-row' },
                      h(
                        'label',
                        { className: 'ddj-row', style: { cursor: 'pointer', gap: 6 } },
                        h('input', {
                          type: 'checkbox',
                          checked: author.corresponding === true,
                          onChange: (event) => updateAuthor(index, 'corresponding', event.target.checked),
                        }),
                        h('span', { className: 'ddj-muted', style: { fontSize: 12 } }, '通讯作者'),
                      ),
                      h(Btn, { variant: 'ghost', onClick: () => removeAuthor(index) }, '删除'),
                    ),
                  ),
                  h(
                    'div',
                    { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0 12px' } },
                    h(Field, { label: '姓名' }, h(Input, { value: author.name || '', onChange: (event) => updateAuthor(index, 'name', event.target.value) })),
                    h(Field, { label: '单位' }, h(Input, { value: author.affiliation || '', onChange: (event) => updateAuthor(index, 'affiliation', event.target.value) })),
                    h(Field, { label: 'ORCID' }, h(Input, { value: author.orcid || '', placeholder: '0000-0000-0000-0000', onChange: (event) => updateAuthor(index, 'orcid', event.target.value) })),
                    h(Field, { label: '贡献声明' }, h(Input, { value: author.contribution || '', placeholder: '如：概念构思、数据分析、论文撰写', onChange: (event) => updateAuthor(index, 'contribution', event.target.value) })),
                  ),
                ),
              ),
            )
          : h(Empty, null, '作者库为空 — 点“新增作者”开始维护'),
        h(
          'div',
          { className: 'ddj-row', style: { marginTop: 10 } },
          h(Btn, { variant: 'ghost', onClick: addAuthor, disabled: authorBusy }, '新增作者'),
          h(Btn, { variant: 'primary', onClick: saveAuthors, disabled: authorBusy }, authorBusy ? '保存中…' : '保存作者库'),
        ),
        authorNote ? h(Note, { tone: /失败/.test(authorNote) ? 'warn' : null }, authorNote) : null,
      )
    }

    return h(
      'div',
      { className: 'ddj-grid' },
      hostIssue
        ? h(
            Card,
            { title: '宿主本地能力未就绪', wide: true, tone: 'warn' },
            h(Note, { tone: 'warn' }, '/ddj-host/* 路由暂不可用：' + hostIssue),
            h('p', { className: 'ddj-muted' }, '/ddj-host/* 由 DSH Host 插件注册，插件安装或更新后需要重启 DSH 应用才会生效。重启后点“重试全部”；在此之前手稿与作者库操作不可用，不会修改任何文件。'),
            h('div', { className: 'ddj-row' }, h(Btn, { onClick: retryAll }, '重试全部')),
          )
        : null,
      h(
        Card,
        {
          title: '手稿文件',
          subtitle: '只读取「手稿文书」与「结果文件/manuscript」，不复制、不自动审查或修改文件；目录可逐级进入。',
          wide: true,
          actions: h(Btn, { variant: 'ghost', onClick: retryAll, disabled: dirs.some((dir) => dir.loading) }, '重新扫描'),
        },
        authorApplyNote ? h(Note, { tone: /失败|为空/.test(authorApplyNote) ? 'warn' : 'ok' }, authorApplyNote) : null,
        h('div', { className: 'ddj-split' }, h('div', null, dirs.map((dir, index) => rootList(dir, index))), h('div', null, h('strong', null, '预览'), h('div', { style: { marginTop: 8 } }, previewBody()))),
      ),
      h(
        Card,
        {
          title: '全局作者库',
          subtitle: '维护姓名、单位、ORCID、贡献声明与通讯作者标记；写入前人工确认。',
          wide: true,
          actions: h(Btn, { variant: 'ghost', onClick: loadAuthors, disabled: authorState.loading }, '重新读取'),
        },
        authorsEditor(),
      ),
      h(
        Card,
        { title: '投稿边界', wide: true },
        h(
          Note,
          { tone: 'warn' },
          '“投稿管理”不会自动向期刊提交稿件。作者库与手稿文件均为本机数据；面板内预览只读，DOCX 转换结果仅供人工初审，最终以原件为准。',
        ),
        h(Note, null, '扫描范围仅限 手稿文书/ 与 结果文件/manuscript/；页面只展示相对路径，不显示绝对家目录。'),
      ),
    )
  },
})
