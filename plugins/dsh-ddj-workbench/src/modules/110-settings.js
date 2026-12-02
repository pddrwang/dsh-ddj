/**
 * 设置模块：只保留「偏好」与「工作区绑定」。
 *
 * 2026-11-25 去冗余：原模块把后端状态、审计链、API 配置、扩展工具、备份、自检、会话检查都塞在设置里，
 * 与「运行环境」（07-backend）大面积重复。现在：
 *   - 状态/健康/备份/自检/凭据/能力清单 → 运行环境
 *   - 扩展工具增删 → 技能 / MCP
 *   - 会话检查（旧 VSCode 令牌口径，恒 false）语义已过期，按钮彻底删除
 *
 * 后端契约：
 *   GET  /api/preferences   -> { ok, preferences: { theme, lang, ... } }
 *   POST /api/preferences   -> body { key, value }（一次一个键）
 *   POST /api/set-context   -> body { path } -> { status: 'ok', context_path, project }
 *   GET  /api/pipeline/status -> { ok, workspace, pipeline }（仅用于显示当前项目/步骤）
 */
MODULES.push({
  id: 'settings',
  label: '设置',
  order: 110,
  View: function SettingsView() {
    const [tick, setTick] = useState(0)
    const [state, setState] = useState({ loading: true, data: null, error: null })
    const [form, setForm] = useState({ theme: 'auto', lang: 'zh', workspace: '' })
    const saveAction = useAction()
    const workspaceAction = useAction()

    useEffect(() => {
      let alive = true
      setState((prev) => ({ loading: true, data: prev.data, error: null }))
      Promise.all([ddjApi('/api/preferences'), ddjApi('/api/pipeline/status').catch(() => null)])
        .then(([prefs, pipeline]) => {
          if (!alive) return
          const preferences = (prefs && prefs.preferences) || {}
          setState({
            loading: false,
            error: null,
            data: {
              preferences: preferences,
              projectName: String((pipeline && pipeline.pipeline && pipeline.pipeline.project) || (pipeline && pipeline.workspace) || ''),
              workspace: (pipeline && pipeline.workspace) || '',
              pipeline: (pipeline && pipeline.pipeline) || null,
            },
          })
        })
        .catch((error) => {
          if (alive) setState({ loading: false, data: null, error })
        })
      return () => {
        alive = false
      }
    }, [tick])

    useEffect(() => {
      if (!state.data) return
      const preferences = state.data.preferences || {}
      setForm((prev) => ({
        theme: preferences.theme || prev.theme || 'auto',
        lang: preferences.lang || prev.lang || 'zh',
        workspace: prev.workspace || state.data.workspace || '',
      }))
    }, [state.data])

    if (state.loading && !state.data) return h(Spinner)
    if (state.error) return h(ErrorBox, { error: state.error, onRetry: () => setTick((value) => value + 1) })

    const data = state.data || {}
    const pipeline = data.pipeline || {}
    const steps = pipeline.steps || []
    const current = steps.find((step) => step.id === pipeline.current_step)
    const done = steps.filter((step) => step.status === 'done').length

    const setField = (key, value) => setForm((prev) => Object.assign({}, prev, { [key]: value }))
    const savePreferences = () =>
      void saveAction.run(async () => {
        await ddjApi('/api/preferences', { method: 'POST', body: { key: 'theme', value: form.theme } })
        await ddjApi('/api/preferences', { method: 'POST', body: { key: 'lang', value: form.lang } })
        setTick((value) => value + 1)
        return true
      }, '偏好已保存')

    const bindWorkspace = () =>
      void workspaceAction.run(async () => {
        const target = String(form.workspace || '').trim()
        if (!target) throw new Error('请填写工作区路径')
        const response = await ddjApi('/api/set-context', { method: 'POST', body: { path: target, source: 'settings-bind' } })
        setTick((value) => value + 1)
        return response
      }, '工作区已绑定')

    return h(
      'div',
      { className: 'ddj-grid' },
      h(
        Card,
        {
          title: '偏好设置',
          subtitle: '主题与语言；写入本地后端偏好文件，保存后立即重新读取',
          actions: h(Btn, { variant: 'primary', onClick: savePreferences, disabled: saveAction.busy }, saveAction.busy ? '保存中…' : '保存偏好'),
        },
        h(
          Field,
          { label: '主题', hint: '深色 / 浅色 / 自动（跟随系统）' },
          h(Select, {
            value: form.theme,
            onChange: (event) => setField('theme', event.target.value),
            options: [
              { value: 'dark', label: '深色' },
              { value: 'light', label: '浅色' },
              { value: 'auto', label: '自动' },
            ],
          }),
        ),
        h(
          Field,
          { label: '语言', hint: '保存后供扩展与移动端读取；本 DSH 面板固定中文' },
          h(Select, {
            value: form.lang,
            onChange: (event) => setField('lang', event.target.value),
            options: [
              { value: 'zh', label: '中文' },
              { value: 'en', label: 'English' },
            ],
          }),
        ),
        saveAction.error ? h(ErrorBox, { error: saveAction.error }) : null,
        saveAction.note ? h(Note, null, saveAction.note) : null,
      ),
      h(
        Card,
        { title: '绑定工作区', subtitle: '后端以该目录为项目上下文（支持 ~ 开头路径）；状态与运维见「运行环境」' },
        h(
          'p',
          { className: 'ddj-muted', style: { margin: '0 0 4px' } },
          '当前项目：' + (data.projectName || '未绑定') + (current ? ' · 当前步骤：' + current.label + '（' + done + '/' + steps.length + '）' : ''),
        ),
        h(
          Field,
          { label: '工作区路径' },
          h(Input, {
            value: form.workspace,
            placeholder: '/path/to/project、C:\\path\\to\\project 或 ~/project',
            onChange: (event) => setField('workspace', event.target.value),
          }),
        ),
        h('div', { className: 'ddj-row' }, h(Btn, { variant: 'primary', onClick: bindWorkspace, disabled: workspaceAction.busy }, workspaceAction.busy ? '绑定中…' : '绑定工作区')),
        workspaceAction.error ? h(ErrorBox, { error: workspaceAction.error }) : null,
        workspaceAction.note ? h(Note, { tone: 'ok' }, workspaceAction.note) : null,
        h(Note, null, '默认智能体、后端健康、审计链、API 凭据、扩展工具、备份与自检都已移到「运行环境」或「技能 / MCP」。'),
      ),
    )
  },
})
