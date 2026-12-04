import { useState } from 'react'
import { errorMessage, number, type AdminRequest, type UsageData, type UsageRow } from './api'
import { Icon, Notice, useAdminGet } from './ui'

type Range = 7 | 14 | 30
type Source = 'actual' | 'demo'
type Series = { label: string; color: string; value: (row: UsageRow) => number }

const requestSeries: Series[] = [
  { label: '完成', color: 'green', value: (row) => row.completed },
  { label: '失败', color: 'red', value: (row) => row.failed },
  { label: '中止', color: 'yellow', value: (row) => row.cancelled },
  { label: '未结算', color: 'slate', value: (row) => Math.max(0, row.requests - row.completed - row.failed - row.cancelled) },
]
const tokenSeries: Series[] = [
  { label: '输入 Token', color: 'mint', value: (row) => row.input_tokens },
  { label: '输出 Token', color: 'teal', value: (row) => row.output_tokens },
]
const compact = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 })

function periodRows(data: UsageData, range: Range) {
  const end = Date.parse(data.today + 'T00:00:00Z')
  const recorded = new Map(data.usage.map((row) => [row.day, row]))
  return Array.from({ length: range }, (_, index) => {
    const day = new Date(end - (range - index - 1) * 86_400_000).toISOString().slice(0, 10)
    return recorded.get(day) ?? { day, requests: 0, completed: 0, failed: 0,
      cancelled: 0, usage_reported: 0, input_tokens: 0, output_tokens: 0 }
  })
}

function UsageChart({ title, total, rows, series }: { title: string; total: number; rows: UsageRow[]; series: Series[] }) {
  const [selected, setSelected] = useState<string>()
  const [hovered, setHovered] = useState<string>()
  const point = rows.find((row) => row.day === (hovered ?? selected)) ?? rows.at(-1)
  const peak = Math.max(...rows.map((row) => series.reduce((sum, item) => sum + item.value(row), 0)), 1)
  const scale = 10 ** Math.floor(Math.log10(peak / 4))
  const step = Math.max(1, Math.ceil(peak / (4 * scale)) * scale)
  const points = [4, 3, 2, 1, 0].map((value) => value * step)
  const labelIndex = new Set([0, Math.floor((rows.length - 1) / 3), Math.floor((rows.length - 1) * 2 / 3), rows.length - 1])
  return <section className="panel trend-card" aria-label={title}>
    <div className="trend-head"><h2>{title}</h2><strong>{number.format(total)}</strong></div>
    <div className="trend-legend">{series.map(({ label, color }) => <span key={label}><i className={`series-${color}`} />{label}</span>)}</div>
    <div className="chart">
      <div className="chart-y" aria-hidden="true">{points.map((y) => <span key={y}>{compact.format(y)}</span>)}</div>
      <div className="chart-body">
        <div className="chart-grid" aria-hidden="true">{points.map((y) => <i key={y} />)}</div>
        <div className="chart-bars" onPointerLeave={() => setHovered(undefined)}>
          {rows.map((row, index) => <div className="bar-slot" key={row.day}>
            <button type="button" className={`bar-button${point?.day === row.day ? ' is-active' : ''}`}
              aria-label={`${row.day}，${series.map((item) => `${item.label} ${number.format(item.value(row))}`).join('，')}`}
              onPointerEnter={() => setHovered(row.day)} onFocus={() => setHovered(row.day)} onBlur={() => setHovered(undefined)}
              onClick={() => setSelected(row.day)}>
              {series.map((item) => <i className={`series-${item.color}`} key={item.label} style={{ height: `${item.value(row) / points[0]! * 100}%` }} />)}
            </button>
            {labelIndex.has(index) && <time dateTime={row.day} aria-hidden="true">{row.day.slice(5).replace('-', '/')}</time>}
          </div>)}
        </div>
      </div>
    </div>
    {point && <div className="chart-detail">
      <time dateTime={point.day}>{point.day}</time>
      {series.map((item) => <span key={item.label}>{item.label} <b>{number.format(item.value(point))}</b></span>)}
    </div>}
  </section>
}

function Gateway({ data, request, onUpdate }: { data: UsageData; request: AdminRequest; onUpdate: (value: UsageData) => void }) {
  const [paused, setPaused] = useState(data.paused)
  const [limit, setLimit] = useState(String(data.dailyLimit))
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const used = data.usage.find((row) => row.day === data.today)?.requests ?? 0
  const valid = /^\d+$/.test(limit) && Number(limit) >= 1 && Number(limit) <= data.maximumDailyLimit
  return <section className="panel gateway">
    <div className="gateway-info">
      <h2>网关设置</h2>
      <div className="gateway-state"><span className={`badge ${data.configured && !data.paused ? 'badge--green' : ''}`}>{!data.configured ? '待配置密钥' : data.paused ? '已暂停' : '运行中'}</span>
        {data.model && <code>{data.model}</code>}<span className="muted">今日 {number.format(used)} / {number.format(data.dailyLimit)} 次</span></div>
    </div>
    <form onSubmit={async (event) => {
      event.preventDefault()
      if (!valid || saving) return
      setSaving(true)
      setNotice('')
      setError('')
      try {
        const updated = await request<UsageData>('/settings', { body: { paused, dailyLimit: Number(limit) } })
        setNotice('设置已保存。')
        onUpdate(updated)
      } catch (problem) {
        setError(errorMessage(problem))
      } finally { setSaving(false) }
    }}>
      <label className="check"><input type="checkbox" checked={paused} onChange={(event) => setPaused(event.target.checked)} disabled={saving} />暂停新请求</label>
      <label className="field-inline">全站每日次数<input type="number" min="1" max={data.maximumDailyLimit} value={limit} required onChange={(event) => setLimit(event.target.value)} disabled={saving} /></label>
      <button type="submit" className="button button--primary" disabled={saving || !valid || (paused === data.paused && Number(limit) === data.dailyLimit)}>{saving ? '保存中…' : '保存'}</button>
      {notice && <Notice>{notice}</Notice>}{error && <Notice type="alert">{error}</Notice>}
    </form>
  </section>
}

function ModelConnection({ data, request, onUpdate }: { data: UsageData; request: AdminRequest; onUpdate: (value: UsageData) => void }) {
  const config = data.connection
  const [endpoint, setEndpoint] = useState(config.endpoint)
  const [model, setModel] = useState(config.model)
  const [apiKey, setApiKey] = useState('')
  const [operation, setOperation] = useState<'test' | 'save'>()
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const address = endpoint.trim()
  const changedEndpoint = address !== config.endpoint
  const preset = config.providers.find((provider) => provider.endpoint === address)
  const canTest = /^https:\/\//i.test(address) && Boolean(model.trim()) && Boolean(apiKey.trim() || (!changedEndpoint && config.hasKey))
  const canSave = canTest && (changedEndpoint || model.trim() !== config.model || Boolean(apiKey.trim()))

  function clearMessage() {
    setError('')
    setNotice('')
  }

  async function connect(action: 'test' | 'save') {
    if (operation || (action === 'test' ? !canTest : !canSave)) return
    setOperation(action)
    clearMessage()
    const options = {
      body: { endpoint: address, model: model.trim(), apiKey: apiKey.trim() },
      timeoutMs: 32_000,
    }
    try {
      if (action === 'test') {
        await request('/provider/check', options)
        setNotice('连接成功，模型可以回复。')
      } else {
        const updated = await request<UsageData>('/provider', options)
        onUpdate(updated)
        setEndpoint(updated.connection.endpoint)
        setApiKey('')
        setNotice('连接设置已保存，新请求将使用此配置。')
      }
    } catch (problem) {
      setError(errorMessage(problem))
    } finally {
      setOperation(undefined)
    }
  }

  return <section className="panel provider-panel">
    <div className="panel-head"><h2>模型服务连接</h2><span className="badge">{config.hasKey ? '密钥已设置' : '未配置密钥'}</span></div>
    <form className="provider-form" autoComplete="off" onSubmit={(event) => {
      event.preventDefault()
      void connect('save')
    }}>
      <label>服务商预设<select value={preset?.endpoint ?? ''} disabled={Boolean(operation)} onChange={(event) => {
        const selected = config.providers.find((item) => item.endpoint === event.target.value)
        setEndpoint(selected?.endpoint ?? '')
        setModel(selected?.endpoint === config.endpoint ? config.model : selected?.defaultModel ?? '')
        setApiKey('')
        clearMessage()
      }}>
        <option value="">自定义</option>
        {config.providers.map((option) => <option key={option.endpoint} value={option.endpoint}>{option.label}</option>)}
      </select></label>
      <label className="provider-endpoint">服务端端点<input type="url" value={endpoint} required maxLength={512}
        disabled={Boolean(operation)} spellCheck={false} autoCapitalize="none" placeholder="https://api.example.com/v1"
        onChange={(event) => { setEndpoint(event.target.value); clearMessage() }} /></label>
      <label>模型 ID<input type="text" value={model} onChange={(event) => { setModel(event.target.value); clearMessage() }} disabled={Boolean(operation)} required maxLength={96} spellCheck={false} /></label>
      <label className="provider-key">API Key<input type="password" value={apiKey} onChange={(event) => { setApiKey(event.target.value); clearMessage() }} disabled={Boolean(operation)}
        required={changedEndpoint} maxLength={512} autoComplete="off" placeholder={changedEndpoint ? '填入新端点的密钥' : config.hasKey ? '留空保留现有密钥' : '填入 API Key'} /></label>
      <div className="provider-actions">
        <button type="button" className="button" disabled={!canTest || Boolean(operation)} onClick={(event) => {
          if (event.currentTarget.form?.reportValidity()) void connect('test')
        }}>{operation === 'test' ? '测试中…' : '测试连接'}</button>
        <button type="submit" className="button button--primary" disabled={!canSave || Boolean(operation)}>{operation === 'save' ? '验证并保存中…' : '保存连接'}</button>
      </div>
      {notice && <Notice>{notice}</Notice>}{error && <Notice type="alert">{error}</Notice>}
    </form>
  </section>
}

export function Usage({ request }: { request: AdminRequest }) {
  const { data, error, loading, refresh } = useAdminGet<UsageData>(request, '')
  const [override, setOverride] = useState<UsageData>()
  const [range, setRange] = useState<Range>(7)
  const [source, setSource] = useState<Source>()
  const summary = override ?? data
  const demoRows = summary?.demoUsage ?? []
  const initialSource = summary?.usage.some((row) => row.requests > 0) ? 'actual' : 'demo'
  const showDemo = demoRows.length > 0 && (source ?? initialSource) === 'demo'
  const rows = showDemo ? demoRows : summary ? periodRows(summary, range) : []
  const chartPeriod = showDemo ? 'demo' : range
  const sum = (field: Exclude<keyof UsageRow, 'day'>) => rows.reduce((total, row) => total + row[field], 0)
  const requests = sum('requests')
  const completed = sum('completed')
  const tokens = sum('input_tokens') + sum('output_tokens')
  return <div className="usage-workspace">
    <div className="toolbar-actions">
      {showDemo && <span className="badge usage-source">演示数据 · {demoRows.length} 天</span>}
      {demoRows.length > 0 && <div className="segments" aria-label="用量数据来源">
        <button type="button" aria-pressed={!showDemo} onClick={() => setSource('actual')}>真实用量</button>
        <button type="button" aria-pressed={showDemo} onClick={() => setSource('demo')}>演示数据</button>
      </div>}
      {!showDemo && <div className="segments" aria-label="用量时间范围">{([7, 14, 30] as const).map((days) => <button type="button" key={days} aria-pressed={range === days} onClick={() => setRange(days)}>{days} 天</button>)}</div>}
      <button className="icon-button" type="button" aria-label="刷新用量" title="刷新用量" disabled={loading} onClick={() => { setOverride(undefined); refresh() }}><Icon name="refresh" /></button>
    </div>
    {error && <Notice type="alert">{error}</Notice>}
    {loading && !summary && <Notice>正在读取用量…</Notice>}
    {summary && <>
      <div className="metrics">
        <article className="panel"><span>请求次数</span><strong>{number.format(requests)}</strong><small>获准提交给模型</small></article>
        <article className="panel"><span>成功完成</span><strong>{number.format(completed)}</strong><small>{requests ? `${(completed / requests * 100).toFixed(1)}% 的请求` : '暂无请求'}</small></article>
        <article className="panel"><span>已记录 Token</span><strong>{number.format(tokens)}</strong><small>{number.format(sum('usage_reported'))} 条请求返回用量</small></article>
        <article className="panel"><span>失败与中止</span><strong>{number.format(sum('failed') + sum('cancelled'))}</strong><small>{number.format(sum('failed'))} 次失败 · {number.format(sum('cancelled'))} 次中止</small></article>
      </div>
      <div className="trend-layout">
        <UsageChart key={`requests-${chartPeriod}`} title="请求趋势" total={requests} rows={rows} series={requestSeries} />
        <UsageChart key={`tokens-${chartPeriod}`} title="Token 趋势" total={tokens} rows={rows} series={tokenSeries} />
      </div>
      <Gateway data={summary} request={request} onUpdate={setOverride} />
      <ModelConnection data={summary} request={request} onUpdate={setOverride} />
      <section className="panel">
        <div className="panel-head"><h2>每日明细</h2><span className="muted">中止请求的 Token 可能不完整</span></div>
        <div className="table-scroll"><table className="grid-table numeric-table">
          <thead><tr>{['日期', '请求', '完成', '失败', '中止', '输入 Token', '输出 Token'].map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
          <tbody>{[...rows].reverse().map((row) => <tr key={row.day}>
            <th scope="row">{row.day}</th>{[row.requests, row.completed, row.failed, row.cancelled, row.input_tokens, row.output_tokens].map((count, index) => <td key={index}>{number.format(count)}</td>)}
          </tr>)}</tbody>
        </table></div>
      </section>
    </>}
  </div>
}
