/**
 * 绘图模块：Python/R 绘图栈体检、CSV 出图、历史图库、图片审计与统计报告。
 * 对标扩展 main.js 的 renderPlot；接口：/api/plot/check|generate|list|figures|img、/api/audit/figures、/api/stats/report。
 */

const PLOT_FORM_DEFAULT = {
  csv: '',
  type: 'scatter',
  x: '',
  y: '',
  group: '',
  title: '',
  name: 'figure',
  format: 'png',
  style: 'nature',
  palette: 'viridis',
  width: '3.5',
  height: '2.6',
  dpi: '300',
}

const PLOT_TYPE_META = [
  { value: 'scatter', label: '散点 + 趋势', hint: '散点 + 线性趋势线；需要 x、y 列。' },
  { value: 'line', label: '折线图', hint: '折线图；x、y 必填，分组列可选。' },
  { value: 'hist', label: '直方图', hint: '直方图；仅需 y 列（或 x 列）。' },
  { value: 'box', label: '箱线图 + 显著性', hint: '箱线图 + Mann-Whitney 显著性标注；需要 y 与分组列。' },
  { value: 'bar', label: '均值 ± SD 柱状图', hint: '均值 ± SD 柱状图；需要 x、y 列，分组列可选。' },
  { value: 'volcano', label: '火山图', hint: '火山图；x = log2FC、y = pvalue，阈值 |FC| > 1、p < 0.05。' },
]

function plotTypeMeta(type) {
  return PLOT_TYPE_META.find((item) => item.value === type) || PLOT_TYPE_META[0]
}

function plotImageMime(name) {
  const value = String(name || '').toLowerCase()
  if (/\.png$/.test(value)) return 'image/png'
  if (/\.jpe?g$/.test(value)) return 'image/jpeg'
  if (/\.webp$/.test(value)) return 'image/webp'
  if (/\.gif$/.test(value)) return 'image/gif'
  return ''
}

/* 解析 ddj_plot_check.py 文本：状态 + Python/R 包数量 + 缺失包。 */
function plotParseCheckText(text) {
  const lines = String(text || '').split(/\r?\n/)
  const result = { status: '', python: { ok: 0, total: 0 }, r: { ok: 0, total: 0 }, missing: [] }
  const header = /体检\s*\[([A-Za-z]+)\]/.exec(String(text || ''))
  if (header) result.status = header[1]
  let section = ''
  for (const line of lines) {
    const trimmed = line.trim()
    if (/^\[Python\]/.test(trimmed)) {
      section = 'python'
      continue
    }
    if (/^\[R\]/.test(trimmed)) {
      section = 'r'
      continue
    }
    const matched = /^\[\s*(OK|DOWN|FAIL|MISSING)\s*\]\s*([^:]+):\s*(.+)$/.exec(trimmed)
    if (!matched || !section) continue
    const bucket = result[section]
    bucket.total += 1
    if (matched[1] === 'OK') bucket.ok += 1
    else result.missing.push(matched[2].trim())
  }
  return result
}


MODULES.push({
  id: 'plots',
  label: '绘图',
  order: 70,
  View: function PlotsView() {
    const figures = useApi('/api/plot/figures')
    const samples = useApi('/api/plot/list')
    const [form, setForm] = useState(PLOT_FORM_DEFAULT)
    const [checkResult, setCheckResult] = useState(null)
    const [withSamples, setWithSamples] = useState(false)
    const [generateResult, setGenerateResult] = useState(null)
    const [auditResult, setAuditResult] = useState(null)
    const [statsResult, setStatsResult] = useState(null)
    const [aiConfirm, setAiConfirm] = useState(false)
    const [preview, setPreview] = useState(null)
    const checkAction = useAction()
    const generateAction = useAction()
    const auditAction = useAction()
    const statsAction = useAction()
    const sampleAction = useAction()

    function setField(key, value) {
      setForm((prev) => Object.assign({}, prev, { [key]: value }))
    }

    async function runCheck() {
      const result = await checkAction.run(() => ddjApi('/api/plot/check', { method: 'POST', body: {} }), '')
      if (result) setCheckResult(result)
    }

    async function renderSamples() {
      const result = await sampleAction.run(() => ddjApi('/api/plot/check', { method: 'POST', body: { render: true } }), '')
      if (result) {
        setCheckResult(result)
        samples.reload()
      }
    }

    async function runGenerate() {
      const result = await generateAction.run(() => ddjApi('/api/plot/generate', { method: 'POST', body: form }), '')
      if (result) {
        setGenerateResult(result)
        if (result.ok) figures.reload()
      }
    }

    async function runAudit(withAi) {
      setAiConfirm(false)
      const path = withAi ? '/api/audit/figures?ai=1' : '/api/audit/figures'
      const result = await auditAction.run(() => ddjApi(path), '')
      if (result) setAuditResult(result)
    }

    async function runStats() {
      const result = await statsAction.run(() => ddjApi('/api/stats/report', { method: 'POST', body: {} }), '')
      if (result) setStatsResult(result)
    }

    function openFigure(file) {
      if (file.thumb) {
        setPreview({ name: file.name, src: file.thumb, path: file.path, note: '缩略图预览（后端生成）；原图保存在项目 结果文件/figures/。' })
      } else {
        setPreview({
          name: file.name,
          path: file.path,
          note: /pdf|svg/i.test(file.ext || '') ? 'PDF / SVG 无法在面板内预览，请用本地查看器打开原文件。' : '预览不可用（缺少缩略图）。',
        })
      }
    }

    async function openSample(name) {
      setPreview({ name, note: '读取中…', src: '' })
      try {
        const data = await ddjApi('/api/plot/img?name=' + encodeURIComponent(name))
        if (data && data.ok && data.base64) {
          const mime = plotImageMime(name)
          if (mime) setPreview({ name, src: 'data:' + mime + ';base64,' + data.base64, note: '内置样例图（/tmp/ddj_plot_samples）。' })
          else setPreview({ name, note: '该格式无法在面板内预览。' })
        } else {
          setPreview({ name, note: (data && (data.error || data.message)) || '读取样例图失败。' })
        }
      } catch (error) {
        setPreview({ name, note: '读取样例图失败：' + String((error && error.message) || error) })
      }
    }

    const checkSummary = checkResult && checkResult.text ? plotParseCheckText(checkResult.text) : null
    const figureFiles = (figures.data && figures.data.files) || []
    const sampleFiles = (samples.data && samples.data.files) || []
    const typeMeta = plotTypeMeta(form.type)

    const figureGrid = (files, onOpen) =>
      files.length
        ? h(
            'div',
            { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 10, marginTop: 10 } },
            files.map((file) =>
              h(
                'button',
                {
                  key: file.path || file.name,
                  type: 'button',
                  onClick: () => onOpen(file),
                  title: file.path || file.name,
                  style: {
                    display: 'block',
                    textAlign: 'left',
                    padding: 8,
                    border: '1px solid var(--dsw-alias-border-l1)',
                    borderRadius: 10,
                    background: 'var(--dsw-alias-bg-layer-2)',
                    color: 'var(--dsw-alias-label-primary)',
                    font: 'inherit',
                    cursor: 'pointer',
                  },
                },
                file.thumb
                  ? h('img', {
                      src: file.thumb,
                      alt: file.name,
                      style: { width: '100%', height: 96, objectFit: 'contain', borderRadius: 6, background: 'var(--dsw-alias-bg-base)' },
                    })
                  : h('div', { className: 'ddj-muted', style: { height: 96, display: 'flex', alignItems: 'center', justifyContent: 'center' } }, file.ext || '图'),
                h('div', { style: { marginTop: 6, fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, file.name),
              ),
            ),
          )
        : h(Empty, null, '暂无历史图 — 生成的图片会自动存入 结果文件/figures/')

    return h(
      'div',
      { className: 'ddj-grid' },
      h(
        Card,
        {
          title: '绘图栈体检',
          subtitle: '体检 Python 8 包 + R 16 包版本与整套出图栈（ddj-plot-check）。',
          wide: true,
          // 2026-11-25：两个按钮都 POST /api/plot/check，合并为一个（可选勾选顺带渲染样例）
          actions: h(
            'div',
            { className: 'ddj-card-actions' },
            h('label', { className: 'ddj-muted', style: { display: 'inline-flex', alignItems: 'center', gap: 4, marginRight: 6, cursor: 'pointer' }, title: '勾选后同时在内置样例目录渲染示例图（1–2 分钟）' },
              h('input', { type: 'checkbox', checked: !!withSamples, onChange: (event) => setWithSamples(event.target.checked) }),
              '含样例渲染',
            ),
            h(Btn, { onClick: () => (withSamples ? renderSamples() : runCheck()), disabled: checkAction.busy || sampleAction.busy }, checkAction.busy || sampleAction.busy ? '体检中…' : withSamples ? '体检并渲染样例' : '体检绘图栈'),
          ),
        },
        checkResult
          ? h(
              'div',
              null,
              h(
                'div',
                { className: 'ddj-row' },
                h(Chip, { tone: checkResult.ok ? 'ok' : 'warn' }, '状态 ' + (checkSummary && checkSummary.status ? checkSummary.status : checkResult.ok ? 'OK' : 'DOWN')),
                checkResult.code !== undefined ? h(Chip, null, '退出码 ' + checkResult.code) : null,
                checkSummary ? h(Chip, { tone: checkSummary.python.ok === checkSummary.python.total ? 'ok' : 'warn' }, 'Python ' + checkSummary.python.ok + '/' + checkSummary.python.total) : null,
                checkSummary ? h(Chip, { tone: checkSummary.r.ok === checkSummary.r.total ? 'ok' : 'warn' }, 'R ' + checkSummary.r.ok + '/' + checkSummary.r.total) : null,
              ),
              checkSummary && checkSummary.missing.length ? h(Note, { tone: 'warn' }, '缺失包：' + checkSummary.missing.join('、')) : null,
              h(
                'details',
                { style: { marginTop: 8 } },
                h('summary', { className: 'ddj-muted' }, '原始体检输出'),
                h(
                  'pre',
                  {
                    style: {
                      margin: '8px 0 0',
                      padding: '10px 12px',
                      maxHeight: 260,
                      overflow: 'auto',
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                      fontSize: 12,
                      border: '1px solid var(--dsw-alias-border-l1)',
                      borderRadius: 8,
                      background: 'var(--dsw-alias-bg-base)',
                    },
                  },
                  String(checkResult.text || checkResult.error || ''),
                ),
              ),
            )
          : h('p', { className: 'ddj-muted' }, '尚未体检 — 点击“体检绘图栈”读取本机 Python / R 绘图依赖。'),
        checkAction.error ? h(ErrorBox, { error: checkAction.error }) : null,
        sampleAction.error ? h(ErrorBox, { error: sampleAction.error }) : null,
      ),
      h(
        Card,
        {
          title: '数据出图',
          subtitle: 'CSV → 期刊风格图片，默认 300 DPI；生成结果存入项目 结果文件/figures/。',
          wide: true,
        },
        h(
          'div',
          { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0 14px' } },
          h(
            Field,
            { label: 'CSV 路径', hint: '须为真实存在的绝对路径（后端不会展开 ~）' },
            h(Input, { value: form.csv, placeholder: '/path/to/data.csv', onChange: (event) => setField('csv', event.target.value) }),
          ),
          h(
            Field,
            { label: '图类型' },
            h(Select, {
              value: form.type,
              options: PLOT_TYPE_META.map((item) => ({ value: item.value, label: item.label })),
              onChange: (event) => setField('type', event.target.value),
            }),
          ),
          h(Field, { label: 'X 列', hint: typeMeta.value === 'volcano' ? '火山图填 log2FC 列' : '列名与 CSV 表头一致' }, h(Input, { value: form.x, onChange: (event) => setField('x', event.target.value) })),
          h(Field, { label: 'Y 列', hint: typeMeta.value === 'volcano' ? '火山图填 pvalue 列' : '列名与 CSV 表头一致' }, h(Input, { value: form.y, onChange: (event) => setField('y', event.target.value) })),
          h(Field, { label: '分组列', hint: '可选；box 必填' }, h(Input, { value: form.group, onChange: (event) => setField('group', event.target.value) })),
          h(Field, { label: '标题' }, h(Input, { value: form.title, onChange: (event) => setField('title', event.target.value) })),
          h(Field, { label: '文件名', hint: '不含扩展名，非法字符会被替换' }, h(Input, { value: form.name, onChange: (event) => setField('name', event.target.value) })),
          h(
            Field,
            { label: '格式' },
            h(Select, { value: form.format, options: ['png', 'pdf', 'svg'], onChange: (event) => setField('format', event.target.value) }),
          ),
          h(
            Field,
            { label: '期刊样式' },
            h(Select, {
              value: form.style,
              options: ['nature', 'science', 'ieee', 'grid', 'retina', 'default'],
              onChange: (event) => setField('style', event.target.value),
            }),
          ),
          h(
            Field,
            { label: '配色' },
            h(Select, {
              value: form.palette,
              options: [
                { value: 'viridis', label: 'viridis' },
                { value: 'colorblind', label: '色盲友好（colorblind）' },
                { value: 'default', label: 'default' },
              ],
              onChange: (event) => setField('palette', event.target.value),
            }),
          ),
          h(
            Field,
            { label: '尺寸', hint: '单栏 3.5×2.6 in；双栏 7×4.5 in' },
            h(
              'div',
              { className: 'ddj-row' },
              h(Btn, { variant: form.width === '3.5' ? 'primary' : 'ghost', onClick: () => { setField('width', '3.5'); setField('height', '2.6') } }, '单栏 3.5in'),
              h(Btn, { variant: form.width === '7' ? 'primary' : 'ghost', onClick: () => { setField('width', '7'); setField('height', '4.5') } }, '双栏 7in'),
            ),
          ),
          h(Field, { label: 'DPI', hint: '默认 300' }, h(Input, { type: 'number', value: form.dpi, onChange: (event) => setField('dpi', event.target.value) })),
        ),
        h('p', { className: 'ddj-muted', style: { marginTop: 8 } }, typeMeta.hint),
        h(
          'div',
          { className: 'ddj-row', style: { marginTop: 10 } },
          h(Btn, { variant: 'primary', onClick: runGenerate, disabled: generateAction.busy || !form.csv.trim() }, generateAction.busy ? '生成中…' : '生成图片（存至 结果文件/figures/）'),
          h('span', { className: 'ddj-muted' }, 'X/Y 列名需与 CSV 表头一致；成功 != 科学正确，图注与统计仍需人工核验。'),
        ),
        generateResult
          ? h(
              'div',
              { style: { marginTop: 10 } },
              generateResult.ok
                ? h(Note, null, '生成成功：' + (generateResult.path || '') + '（历史图库已刷新）')
                : h(Note, { tone: 'warn' }, '生成失败：' + (generateResult.msg || generateResult.error || '未知原因')),
            )
          : null,
        generateAction.error ? h(ErrorBox, { error: generateAction.error }) : null,
      ),
      h(
        Card,
        {
          title: '历史图库',
          subtitle: '扫描项目 结果文件/figures/；PNG / JPEG / WebP 有缩略图，PDF / SVG 需本地查看器。',
          wide: true,
          actions: h(Btn, { variant: 'ghost', onClick: figures.reload, disabled: figures.loading }, figures.loading ? '刷新中…' : '刷新图库'),
        },
        figures.error ? h(ErrorBox, { error: figures.error, onRetry: figures.reload }) : figureGrid(figureFiles, openFigure),
      ),
      preview
        ? h(
            Card,
            {
              title: '图片预览' + (preview.name ? '：' + preview.name : ''),
              wide: true,
              actions: h(Btn, { variant: 'ghost', onClick: () => setPreview(null) }, '关闭预览'),
            },
            preview.src
              ? h('img', {
                  src: preview.src,
                  alt: preview.name || '预览',
                  style: { maxWidth: '100%', maxHeight: 520, display: 'block', margin: '0 auto', borderRadius: 8 },
                })
              : null,
            h('p', { className: 'ddj-muted', style: { marginTop: 8 } }, preview.note || ''),
            h('p', { className: 'ddj-muted', style: { marginTop: 4, fontSize: 12, wordBreak: 'break-all' } }, preview.path || ''),
          )
        : null,
      h(
        Card,
        {
          title: '图片审计',
          subtitle: 'PIL 启发式 + 数据源一致性；AI 语义审计默认不发起，需显式授权。',
          wide: true,
          actions: h(
            'div',
            { className: 'ddj-card-actions' },
            h(Btn, { onClick: () => runAudit(false), disabled: auditAction.busy }, auditAction.busy ? '审计中…' : '本地审计'),
            h(Btn, { variant: 'ghost', onClick: () => setAiConfirm(true), disabled: auditAction.busy || aiConfirm }, 'AI 语义审计（显式授权）'),
          ),
        },
        h(
          Note,
          { tone: 'warn' },
          '图片审计 ≠ 科学正确：算法只能发现空白、纯色、模糊、贴边裁切、图片被替换或数据源缺失等工程问题，不能证明图表统计方法、图注与结论正确。AI 语义审计会调用线上视觉模型并产生费用，默认不发起，单批最多 30 张。',
        ),
        aiConfirm
          ? h(
              'div',
              { className: 'ddj-item', style: { marginTop: 10 } },
              h(Note, { tone: 'warn' }, '确认仅为本次审计显式授权 AI 语义检查（会调用线上视觉模型）；审计结果同样不等于科学验收。'),
              h(
                'div',
                { className: 'ddj-row', style: { marginTop: 8 } },
                h(Btn, { variant: 'primary', onClick: () => runAudit(true), disabled: auditAction.busy }, auditAction.busy ? '审计中…' : '确认发起 AI 审计'),
                h(Btn, { variant: 'ghost', onClick: () => setAiConfirm(false) }, '取消'),
              ),
            )
          : null,
        auditResult
          ? h(
              'div',
              { style: { marginTop: 10 } },
              (() => {
                const summary = auditResult.summary || {}
                return h(
                  'div',
                  { className: 'ddj-row' },
                  h(Chip, { tone: summary.visual_issues ? 'warn' : 'ok' }, '视觉 ' + (summary.visual_issues || 0) + '/' + (summary.total || 0)),
                  h(Chip, { tone: summary.data_issues ? 'warn' : 'ok' }, '数据 ' + (summary.data_issues || 0) + '/' + (summary.total || 0)),
                  h(Chip, { tone: summary.ai_issues ? 'warn' : 'ok' }, 'AI ' + (summary.ai_issues || 0) + '/' + (summary.ai_checked || 0)),
                )
              })(),
              h(Table, {
                columns: [
                  { key: 'name', title: '图片', render: (row) => h('span', { style: { wordBreak: 'break-all' } }, row.name) },
                  {
                    key: 'visual',
                    title: '视觉检查',
                    render: (row) =>
                      row.visual && row.visual.ok
                        ? h(Status, { tone: 'ok' }, '通过')
                        : h(Status, { tone: 'warn' }, short(((row.visual && row.visual.issues) || []).join('；') || '有问题', 90)),
                  },
                  {
                    key: 'data',
                    title: '数据源一致性',
                    render: (row) =>
                      h(
                        Status,
                        { tone: row.data && row.data.status === 'ok' ? 'ok' : 'warn' },
                        short((row.data && row.data.detail) || (row.data && row.data.status) || '未检查', 110),
                      ),
                  },
                  {
                    key: 'ai',
                    title: 'AI 语义',
                    render: (row) =>
                      row.ai ? h(Status, { tone: row.ai.ok ? 'ok' : 'warn' }, row.ai.ok ? '通过' : short((row.ai.issues || []).join('；') || '有疑点', 90)) : h('span', { className: 'ddj-muted' }, '未检查'),
                  },
                ],
                rows: (auditResult.figures || []).slice(0, 60),
                empty: '结果文件/figures/ 下没有可审计的 PNG / JPEG / WebP 图片',
              }),
              (auditResult.figures || []).length > 60 ? h('p', { className: 'ddj-muted' }, '+ 其余 ' + ((auditResult.figures || []).length - 60) + ' 张未展开') : null,
            )
          : h('p', { className: 'ddj-muted', style: { marginTop: 8 } }, '尚未审计图片。请先点“本地审计”。'),
        auditAction.error ? h(ErrorBox, { error: auditAction.error }) : null,
      ),
      h(
        Card,
        {
          title: '统计报告',
          subtitle: '扫描 结果文件/data/*.csv 与 结果文件/tables/*.csv，输出数值列描述统计到 结果文件/tables/stats_report.md。',
          wide: true,
          actions: h(Btn, { onClick: runStats, disabled: statsAction.busy }, statsAction.busy ? '生成中…' : '生成统计报告'),
        },
        statsResult
          ? h(
              'div',
              null,
              statsResult.ok
                ? h(Note, null, '报告已生成：' + (statsResult.path || ''))
                : h(Note, { tone: 'warn' }, '未生成：' + (statsResult.msg || statsResult.error || '统计执行失败或没有可用数值列')),
              Array.isArray(statsResult.files) && statsResult.files.length
                ? h('div', { className: 'ddj-row', style: { marginTop: 6 } }, statsResult.files.map((file) => h(Chip, { key: file }, file)))
                : null,
              statsResult.preview
                ? h(
                    'details',
                    { style: { marginTop: 8 } },
                    h('summary', { className: 'ddj-muted' }, '报告预览（前 800 字符）'),
                    h(
                      'pre',
                      {
                        style: {
                          margin: '8px 0 0',
                          padding: '10px 12px',
                          maxHeight: 320,
                          overflow: 'auto',
                          whiteSpace: 'pre-wrap',
                          wordBreak: 'break-word',
                          fontSize: 12,
                          border: '1px solid var(--dsw-alias-border-l1)',
                          borderRadius: 8,
                          background: 'var(--dsw-alias-bg-base)',
                        },
                      },
                      String(statsResult.preview),
                    ),
                  )
                : null,
            )
          : h(
              'p',
              { className: 'ddj-muted', style: { marginTop: 8 } },
              '描述统计（行数、均值、中位数、标准差、最小 / 最大值）不等于完整统计分析；正式报告仍需人工核对变量类型、缺失值与统计假设。',
            ),
        statsAction.error ? h(ErrorBox, { error: statsAction.error }) : null,
      ),
      h(
        Card,
        {
          title: '内置样例图库',
          subtitle: '读取 /tmp/ddj_plot_samples（由“体检并渲染样例”生成）；点击按需加载 base64 预览。',
          wide: true,
          actions: h(Btn, { variant: 'ghost', onClick: samples.reload, disabled: samples.loading }, samples.loading ? '刷新中…' : '刷新样例'),
        },
        samples.error
          ? h(ErrorBox, { error: samples.error, onRetry: samples.reload })
          : sampleFiles.length
            ? h(
                'div',
                { className: 'ddj-row', style: { marginTop: 8 } },
                sampleFiles.map((name) =>
                  h(
                    Btn,
                    { key: name, variant: 'ghost', onClick: () => openSample(name), title: '点击预览 ' + name },
                    name,
                  ),
                ),
              )
            : h(Empty, null, '暂无内置样例 — 可先点上方“体检并渲染样例（1–2 分钟）”生成'),
      ),
    )
  },
})
