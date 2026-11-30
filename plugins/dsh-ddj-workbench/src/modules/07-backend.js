/**
 * 全局 · 运行环境（左侧栏）：控制面健康、凭据状态（脱敏）、能力清单、
 * 运行操作（备份 / 自检 / 审计链）、活动日志、打开项目文件夹。
 *
 * 2026-11-25 去冗余：原「后端管理」+ 原「API 库」（06-api.js 已删除）合并到本模块；
 * 设置里不再重复提供 备份/自检/API 状态/扩展工具，会话检查（语义已过期）彻底移除。
 *
 * 后端契约：
 *   GET  /api/status            -> 控制面快照
 *   GET  /api/pipeline/status   -> { ok, workspace, pipeline }
 *   GET  /api/state?slim=1      -> { chain: { chainOk, message, ... }, projectName, ... }（瘦身，~37KB）
 *   GET  /api/activity-log      -> { activities[] }
 *   GET  /api/inventory         -> { capabilities[], keys{keys_list,keys_loaded,db_pending}, apis{keys[],backend_ts,registration_guide}, mcp{} }
 *   GET  /ddj-host/health       -> Host 桥能力
 *   POST /api/rerun-check       -> 自检
 *   POST /api/backup/all        -> 备份（项目 + 知识库）
 *   POST /api/open-finder       -> 打开项目文件夹
 *   GET  /api/sponsor           -> { ok, enabled, title, note, links[{label,url}], qr[{label,file,url}] }
 *                                  （「支持叮咚鸡」打赏卡片：只在挂载时取一次，不参与任何轮询；失败静默）
 */
MODULES.push({
  id: 'backend',
  label: '运行环境',
  order: 7,
  View: function RuntimeView() {
    const status = useApi('/api/status')
    const pipeline = useApi('/api/pipeline/status')
    const state = useApi('/api/state?slim=1')
    const inventory = useApi('/api/inventory')
    const activity = useApi('/api/activity-log?limit=30')
    const action = useAction()
    const [host, setHost] = useState({ loading: true, data: null, error: null })
    // 「支持叮咚鸡」：挂载时取一次（点「刷新」会重新取）；故意不放进任何 setInterval。
    const [sponsor, setSponsor] = useState(null)
    const [sponsorTick, setSponsorTick] = useState(0)
    const [selfCheck, setSelfCheck] = useState(null)
    const [backup, setBackup] = useState(null)

    const loadHost = () => {
      fetch('/ddj-host/health')
        .then((response) => response.json())
        .then((data) => setHost({ loading: false, data, error: null }))
        .catch((error) => setHost({ loading: false, data: null, error }))
    }
    useEffect(() => {
      loadHost()
    }, [])

    useEffect(() => {
      let alive = true
      // 打赏信息取不到不影响主界面：静默失败（不 console、不占位、不弹错）
      ddjApi('/api/sponsor', { timeoutMs: 8000, retry: 0 })
        .then((data) => {
          if (alive) setSponsor(data || null)
        })
        .catch(() => {})
      return () => {
        alive = false
      }
    }, [sponsorTick])

    const runSelfCheck = () =>
      void action.run(async () => {
        const result = await ddjApi('/api/rerun-check', { method: 'POST', body: {} })
        setSelfCheck(result)
        return result
      }, '自检完成')
    const runBackup = () =>
      void action.run(async () => {
        const result = await ddjApi('/api/backup/all', { method: 'POST', body: {} })
        setBackup(result)
        status.reload()
        return result
      }, '备份完成')
    const workspacePath = String((pipeline.data && pipeline.data.workspace) || '')
    const openFinder = () =>
      void action.run(async () => {
        if (!workspacePath) throw new Error('尚未绑定项目工作区，无法打开文件夹')
        return ddjApi('/api/open-finder', { method: 'POST', body: { path: workspacePath } })
      }, '已请求打开项目文件夹')

    const snapshot = status.data || {}
    const audit = state.data || {}
    const chain = audit.chain || {}
    const activities = (activity.data && activity.data.activities) || []
    const inv = inventory.data || {}
    const apisPart = inv.apis || {}
    const keysPart = inv.keys || {}
    const entries = apisPart.keys || []
    const keyNames = keysPart.keys_list || []
    const capabilities = inv.capabilities || []
    const configured = entries.filter((item) => item.set || item.configured)

    // 「支持叮咚鸡」卡片：enabled=false / ok=false / 链接与二维码都为空 → 整卡不渲染（不留占位）
    const sponsorData = sponsor && sponsor.ok !== false && sponsor.enabled !== false ? sponsor : null
    const sponsorLinks = sponsorData && Array.isArray(sponsorData.links)
      ? sponsorData.links.filter((item) => item && typeof item.url === 'string' && /^https?:\/\//i.test(item.url))
      : []
    const sponsorQr = sponsorData && Array.isArray(sponsorData.qr)
      ? sponsorData.qr.filter((item) => item && typeof item.url === 'string' && item.url)
      : []
    const sponsorCard = sponsorData && (sponsorLinks.length || sponsorQr.length)
      ? h(
          Card,
          { title: String(sponsorData.title || '支持叮咚鸡'), subtitle: '自愿打赏 · 不影响功能、优先级与技术支持' },
          sponsorData.note ? h('p', { className: 'ddj-muted', style: { margin: '0 0 8px' } }, String(sponsorData.note)) : null,
          sponsorLinks.length
            ? h(
                'div',
                { className: 'ddj-row', style: { flexWrap: 'wrap', gap: 6 } },
                sponsorLinks.map((item, index) =>
                  h(
                    'a',
                    {
                      key: 'sponsor-link-' + index,
                      className: 'ddj-btn ddj-btn-ghost',
                      href: item.url,
                      target: '_blank',
                      rel: 'noreferrer noopener',
                      style: { textDecoration: 'none' },
                    },
                    String(item.label || item.url),
                  ),
                ),
              )
            : null,
          sponsorQr.length
            ? h(
                'div',
                { style: { display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: sponsorLinks.length ? 10 : 0 } },
                sponsorQr.map((item, index) =>
                  h(
                    'figure',
                    { key: 'sponsor-qr-' + index, style: { margin: 0, textAlign: 'center' } },
                    h('img', {
                      src: item.url,
                      alt: String(item.label || '打赏二维码'),
                      width: 110,
                      height: 110,
                      loading: 'lazy',
                      style: { width: 110, height: 110, objectFit: 'contain', borderRadius: 8, background: 'var(--dsw-alias-bg-layer-2)' },
                    }),
                    h('figcaption', { className: 'ddj-muted', style: { marginTop: 4, fontSize: 10 } }, String(item.label || '')),
                  ),
                ),
              )
            : null,
        )
      : null

    return h(
      'div',
      { className: 'ddj-grid' },
      h(
        Card,
        {
          title: '控制面健康',
          subtitle: '本机控制面（回环）是项目数据的唯一入口；页面所有读写都经它',
          wide: true,
          actions: h(React.Fragment, null, h(Btn, { variant: 'ghost', onClick: () => { status.reload(); pipeline.reload(); state.reload(); inventory.reload(); activity.reload(); loadHost(); setSponsorTick((value) => value + 1) } }, '刷新'), h(Btn, { variant: 'primary', onClick: runSelfCheck, disabled: action.busy }, action.busy ? '执行中…' : '重新自检')),
        },
        status.loading ? h(Spinner) : status.error ? h(ErrorBox, { error: status.error, onRetry: status.reload }) : h(KV, {
          items: [
            { label: '项目工作区', value: workspacePath || '—' },
            { label: '项目', value: String((pipeline.data && pipeline.data.pipeline && pipeline.data.pipeline.project) || (state.data && state.data.projectName) || '—') },
            { label: '场景', value: String((pipeline.data && pipeline.data.pipeline && pipeline.data.pipeline.scenario) || '—') },
            { label: '当前步骤', value: String((pipeline.data && pipeline.data.pipeline && pipeline.data.pipeline.current_step) || '—') },
            { label: '审计链', value: chain.chainOk === undefined ? '—' : chain.chainOk ? '校验通过' : String(chain.message || '存在不一致') },
            { label: 'Host 桥', value: host.loading ? '检查中…' : host.data ? '已注册（' + (host.data.features || []).length + ' 项能力）' : '未就绪' },
          ],
        }),
        host.data ? h('p', { className: 'ddj-muted' }, 'Host 能力：' + (host.data.features || []).join('、')) : host.error ? h(Note, { tone: 'warn' }, '/ddj-host 未就绪；更新插件后需重启应用。') : null,
        selfCheck ? h('pre', { style: { marginTop: 10, maxHeight: '30vh', overflow: 'auto', whiteSpace: 'pre-wrap', fontSize: 12 } }, JSON.stringify(selfCheck, null, 2)) : null,
      ),
      h(
        Card,
        { title: '凭据状态（脱敏）', subtitle: '来自 /api/inventory；只显示是否已配置与掩码，不显示明文（凭据文件 ~/ddj/api_keys.json，权限应为 0600）', wide: true },
        inventory.loading ? h(Spinner) : inventory.error ? h(ErrorBox, { error: inventory.error, onRetry: inventory.reload }) : entries.length
          ? h(Table, {
              columns: [
                { key: 'name', title: '名称' },
                { key: 'state', title: '状态', render: (row) => (row.set || row.configured ? h(Status, { tone: 'ok' }, '已配置') : h(Status, { tone: 'idle' }, '未配置')) },
                { key: 'masked', title: '掩码', render: (row) => String(row.masked || row.mask || '—') },
              ],
              rows: entries,
            })
          : h(Empty, null, '后端未返回 API 清单'),
        h('p', { className: 'ddj-muted' }, `${configured.length} / ${entries.length} 已配置 · 密钥库已加载 ${keysPart.keys_loaded || 0} 个 · 待接入数据库 ${keysPart.db_pending || 0} 个。轮换密钥请在本机维护 api_keys.json。`),
        keyNames.length ? h('div', { className: 'ddj-row' }, keyNames.map((name) => h(Chip, { key: typeof name === 'string' ? name : JSON.stringify(name) }, typeof name === 'string' ? name : String(name.name || name.key || '')))) : null,
        apisPart.backend_ts ? h('p', { className: 'ddj-muted' }, '后端时间戳：' + String(apisPart.backend_ts)) : null,
      ),
      h(
        Card,
        { title: '能力清单', subtitle: '来自 /api/inventory.capabilities（宿主能力探测，只读）', wide: true },
        capabilities.length
          ? h('div', { className: 'ddj-row' }, capabilities.slice(0, 24).map((item) => h(Chip, { key: String(item.id || item.name) }, `${item.id || item.name}${item.level ? ' · ' + item.level : ''}`)))
          : h(Empty, null, '后端未返回能力清单'),
        h(Note, null, 'MCP 与扩展工具的增删在「技能 / MCP」页；这里只做只读展示。'),
      ),
      h(
        Card,
        { title: '运行操作', subtitle: '备份会写出项目与知识库快照；打开文件夹使用系统访达' },
        h('div', { className: 'ddj-row' }, h(Btn, { variant: 'primary', onClick: runBackup, disabled: action.busy }, '全部备份'), h(Btn, { variant: 'ghost', onClick: openFinder, disabled: action.busy }, '打开项目文件夹')),
        backup ? h(Note, { tone: 'ok' }, '备份结果：' + JSON.stringify(backup.results || backup).slice(0, 500)) : null,
        h(Note, null, '备份与自检只在「运行环境」保留一处；设置页不再重复。后端不可用时页面会显示连接错误，不要在本页重启服务进程。'),
      ),
      h(
        Card,
        { title: '最近活动', subtitle: '控制面活动日志（含本次页面读取记录）' },
        activity.loading ? h(Spinner) : activity.error ? h(Note, { tone: 'warn' }, '读取失败：' + apiFailureText(activity.error)) : activities.length
          ? h('div', { className: 'ddj-list' }, activities.slice(0, 20).map((item, index) => h('div', { key: index, className: 'ddj-item' }, h('div', { className: 'ddj-row', style: { justifyContent: 'space-between' } }, h('b', null, String(item.action || '')), h('span', { className: 'ddj-muted' }, String(item.time || ''))), h('p', { className: 'ddj-muted', style: { margin: '4px 0 0' } }, [item.module, item.detail].filter(Boolean).join(' · ')))))
          : h(Empty, null, '暂无活动记录'),
      ),
      action.error ? h(ErrorBox, { error: action.error }) : null,
      action.note ? h(Note, { tone: 'ok' }, action.note) : null,
      sponsorCard,
    )
  },
})
