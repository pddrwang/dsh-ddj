/**
 * 全局 · 技能与 MCP 管理（左侧栏全局控制）。
 * 技能：~/ddj/skills 目录（Host /ddj-host/global/skills 只读列表）。
 * MCP/扩展工具：/api/ext-tools（注册/移除）、/api/mcp/check（体检）。
 */
function globalHostApi(path, init) {
  const options = Object.assign({ headers: { accept: 'application/json' } }, init || {})
  if (options.body && typeof options.body !== 'string') {
    options.headers['content-type'] = 'application/json'
    options.body = JSON.stringify(options.body)
  }
  options.headers = Object.assign({ 'x-ddj-workbench': '1' }, options.headers || {})
  return fetch('/ddj-host' + path, options).then(async (response) => {
    const text = await response.text()
    let data = null
    try {
      data = text ? JSON.parse(text) : null
    } catch {
      data = { raw: text }
    }
    if (!response.ok) {
      const error = new Error((data && (data.error || data.message)) || `HTTP ${response.status}`)
      error.status = response.status
      throw error
    }
    return data
  })
}

MODULES.push({
  id: 'skills',
  label: '技能 / MCP',
  order: 5,
  View: function SkillsView() {
    const [skills, setSkills] = useState({ loading: true, error: null, data: null })
    const extTools = useApi('/api/ext-tools')
    const action = useAction()
    const [check, setCheck] = useState(null)
    const [form, setForm] = useState({ name: '', kind: 'mcp', desc: '', url: '' })

    const loadSkills = () => {
      setSkills((prev) => Object.assign({}, prev, { loading: true, error: null }))
      globalHostApi('/global/skills')
        .then((data) => setSkills({ loading: false, error: null, data }))
        .catch((error) => setSkills({ loading: false, error, data: null }))
    }
    useEffect(() => {
      loadSkills()
    }, [])

    const runCheck = () =>
      void action.run(async () => {
        const result = await ddjApi('/api/mcp/check', { method: 'POST', body: { fast: true } })
        setCheck(result)
        return result
      }, 'MCP 体检完成')

    const addTool = () =>
      void action.run(async () => {
        if (!form.name.trim()) throw new Error('工具名称必填')
        const result = await ddjApi('/api/ext-tools/register', {
          method: 'POST',
          body: { name: form.name.trim(), kind: form.kind, desc: form.desc.trim(), url: form.url.trim() || undefined },
        })
        if (result && result.ok === false) throw new Error(result.message || result.error || '注册失败')
        setForm({ name: '', kind: 'mcp', desc: '', url: '' })
        extTools.reload()
        return result
      }, '扩展工具已注册')

    const removeTool = (name) => {
      if (!window.confirm(`移除扩展工具「${name}」？这只影响本机注册表，不会卸载外部程序。`)) return
      void action.run(async () => {
        const result = await ddjApi('/api/ext-tools/remove', { method: 'POST', body: { name } })
        if (result && result.ok === false) throw new Error(result.message || result.error || '移除失败')
        extTools.reload()
        return result
      }, '已移除')
    }

    // 后端形状固定：/api/ext-tools → { ok, tools[] }
    const tools = (extTools.data && extTools.data.tools) || []
    const skillList = (skills.data && skills.data.skills) || []
    const withSkill = skillList.filter((item) => item.hasSkillMd).length
    return h(
      'div',
      { className: 'ddj-grid' },
      h(
        Card,
        { title: '技能库', subtitle: `~/ddj/skills · ${skillList.length} 个条目（${withSkill} 个含 SKILL.md）`, wide: true, actions: h(Btn, { variant: 'ghost', onClick: loadSkills, disabled: skills.loading }, '重新扫描') },
        skills.loading ? h(Spinner) : skills.error ? h(Note, { tone: 'warn' }, '技能目录读取失败：' + String(skills.error.message || skills.error) + '（/ddj-host 需要 Host 插件已加载并重启过应用）') : skillList.length
          ? h(
              'div',
              { className: 'ddj-list' },
              skillList.slice(0, 200).map((item) =>
                h(
                  'div',
                  { key: item.name, className: 'ddj-item' },
                  h('div', { className: 'ddj-row', style: { justifyContent: 'space-between' } }, h('b', null, item.name), item.hasSkillMd ? h(Chip, { tone: 'ok' }, 'SKILL.md') : h(Chip, { tone: 'warn' }, '缺少 SKILL.md')),
                  item.description ? h('p', { className: 'ddj-muted', style: { margin: '4px 0 0' } }, item.description) : null,
                ),
              ),
              skillList.length > 200 ? h('p', { className: 'ddj-muted' }, '仅展示前 200 项。') : null,
            )
          : h(Empty, null, '技能目录为空'),
        h(Note, null, '技能目录只读展示；增删技能请直接维护 ~/ddj/skills（宿主路由不提供写入）。'),
      ),
      h(
        Card,
        { title: 'MCP 与扩展工具', subtitle: '动态注册表与体检；外部连接器由本机自行维护', wide: true, actions: h(Btn, { variant: 'primary', onClick: runCheck, disabled: action.busy }, action.busy ? '体检中…' : 'MCP 体检') },
        extTools.loading ? h(Spinner) : extTools.error ? h(ErrorBox, { error: extTools.error, onRetry: extTools.reload }) : tools.length
          ? h(
              'div',
              { className: 'ddj-list' },
              tools.map((tool) =>
                h(
                  'div',
                  { key: tool.name, className: 'ddj-item' },
                  h('div', { className: 'ddj-row', style: { justifyContent: 'space-between' } }, h('b', null, tool.name), h(Chip, null, String(tool.kind || 'tool'))),
                  h('p', { className: 'ddj-muted', style: { margin: '4px 0' } }, String(tool.desc || tool.description || '') || '（无说明）'),
                  tool.url ? h('p', { className: 'ddj-muted', style: { margin: '0 0 6px', wordBreak: 'break-all' } }, tool.url) : null,
                  h(Btn, { variant: 'ghost', onClick: () => removeTool(tool.name) }, '移除'),
                ),
              ),
            )
          : h(Empty, null, '还没有动态注册的扩展工具。'),
        h(
          'div',
          { style: { marginTop: 12, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0 12px' } },
          h(Field, { label: '名称' }, h(Input, { value: form.name, placeholder: '例如 my-mcp', onChange: (event) => setForm({ ...form, name: event.target.value }) })),
          h(Field, { label: '类型' }, h(Select, { value: form.kind, options: ['mcp', 'skill', 'cli'].map((value) => ({ value, label: value })), onChange: (event) => setForm({ ...form, kind: event.target.value }) })),
          h(Field, { label: '说明' }, h(Input, { value: form.desc, onChange: (event) => setForm({ ...form, desc: event.target.value }) })),
          h(Field, { label: '地址（可选）' }, h(Input, { value: form.url, onChange: (event) => setForm({ ...form, url: event.target.value }) })),
        ),
        h('div', { className: 'ddj-row' }, h(Btn, { variant: 'primary', onClick: addTool, disabled: action.busy || !form.name.trim() }, '注册工具')),
        check ? h('pre', { style: { marginTop: 10, maxHeight: '40vh', overflow: 'auto', whiteSpace: 'pre-wrap', fontSize: 12, border: '1px solid var(--dsw-alias-border-l1)', borderRadius: 8, padding: 10 } }, String(check.text || check.code || JSON.stringify(check, null, 2))) : null,
        action.error ? h(ErrorBox, { error: action.error }) : null,
        action.note ? h(Note, { tone: 'ok' }, action.note) : null,
      ),
    )
  },
})
