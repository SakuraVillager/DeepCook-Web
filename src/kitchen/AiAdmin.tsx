import { useEffect, useState } from 'react'
import { accountPagePath } from './account-routes'
import { readAiAccounts, readAiAdmin, saveAiAccount, type AiAccount, type AiAdminData } from './ai-api'
import { RequestError } from './api'
import { useKitchen } from './context'
import { Empty } from './ui'

const format = new Intl.NumberFormat('zh-CN')
const message = (error: unknown) =>
  error instanceof Error ? error.message : '暂时无法连接后台。'

function AccountRow({ accountId, user, onSaved }: {
  accountId: string
  user: AiAccount
  onSaved: (user: AiAccount) => void
}) {
  const [enabled, setEnabled] = useState(user.enabled)
  const [limit, setLimit] = useState(String(user.dailyLimit))
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const valid = /^\d+$/.test(limit) && Number(limit) >= 1 && Number(limit) <= 200

  return <form className="k-admin-account" onSubmit={async (event) => {
    event.preventDefault()
    if (!valid || saving) return
    setSaving(true)
    setNotice('')
    try {
      const saved = await saveAiAccount(accountId, { id: user.id, enabled, dailyLimit: Number(limit) })
      onSaved(saved)
      setNotice('已保存')
    } catch (error) {
      setNotice(message(error))
    } finally {
      setSaving(false)
    }
  }}>
    <div><strong>{user.username}</strong><small>今日已发起 {format.format(user.usedToday)} 次</small></div>
    <label><input type="checkbox" checked={enabled} disabled={saving} onChange={(event) => { setNotice(''); setEnabled(event.target.checked) }} />允许对话</label>
    <label>每日次数<input type="number" min="1" max="200" step="1" required value={limit} disabled={saving} onChange={(event) => { setNotice(''); setLimit(event.target.value) }} /></label>
    <button type="submit" className="btn btn--ghost" disabled={saving || !valid || (enabled === user.enabled && Number(limit) === user.dailyLimit)}>{saving ? '保存中' : '保存'}</button>
    {notice && <p role="status">{notice}</p>}
  </form>
}

function AccountAccess({ accountId, refresh }: { accountId: string; refresh: number }) {
  const [users, setUsers] = useState<AiAccount[]>([])
  const [text, setText] = useState('')
  const [search, setSearch] = useState('')
  const [pages, setPages] = useState([''])
  const [next, setNext] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const after = pages.at(-1) ?? ''

  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort('timeout'), 12000)
    setLoading(true)
    setError('')
    void readAiAccounts(accountId, search, after, controller.signal).then((data) => {
      if (controller.signal.aborted) return
      setUsers(data.users)
      setNext(data.next)
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted || controller.signal.reason === 'timeout') setError(message(failure))
    }).finally(() => {
      window.clearTimeout(timer)
      if (!controller.signal.aborted || controller.signal.reason === 'timeout') setLoading(false)
    })
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [accountId, search, after, refresh])

  return <section className="k-admin-card" aria-labelledby="admin-accounts-title">
    <h2 id="admin-accounts-title">账号权限</h2>
    <p>新注册账号默认关闭。每天北京时间零点重置对话次数。</p>
    <form className="k-admin-search" onSubmit={(event) => {
      event.preventDefault()
      setSearch(text.trim().toLowerCase())
      setPages([''])
    }}>
      <input type="search" aria-label="搜索用户名" value={text} onChange={(event) => setText(event.target.value)} maxLength={24} pattern="[a-zA-Z0-9_]*" placeholder="按用户名搜索" />
      <button type="submit" className="btn btn--ghost">搜索</button>
    </form>
    {error ? <p role="alert">{error}</p> : loading ? <p role="status">正在读取账号…</p> : users.length ?
      users.map((user) => <AccountRow key={user.id} accountId={accountId} user={user} onSaved={(saved) => setUsers((current) => current.map((entry) => entry.id === saved.id ? saved : entry))} />)
      : <p>没有符合条件的账号。</p>}
    {(next || pages.length > 1) && <div className="k-admin-pages">
      <button type="button" className="btn btn--ghost" disabled={loading || pages.length === 1} onClick={() => setPages((current) => current.slice(0, -1))}>上一页</button>
      <button type="button" className="btn btn--ghost" disabled={loading || !next} onClick={() => { if (next) setPages((current) => [...current, next]) }}>下一页</button>
    </div>}
  </section>
}

function AdminDashboard({ accountId }: { accountId: string }) {
  const [data, setData] = useState<AiAdminData | null>(null)
  const [limit, setLimit] = useState('')
  const [paused, setPaused] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [status, setStatus] = useState(0)
  const { go } = useKitchen()

  function update(summary: AiAdminData) {
    setData(summary)
    setLimit(String(summary.dailyLimit))
    setPaused(summary.paused)
  }

  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort('timeout'), 12000)
    setLoading(true)
    setError('')
    void readAiAdmin(accountId, controller.signal).then((summary) => {
      if (!controller.signal.aborted) { update(summary); setStatus(0) }
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted || controller.signal.reason === 'timeout') {
        setError(message(failure))
        setStatus(failure instanceof RequestError ? failure.status : 0)
      }
    }).finally(() => {
      window.clearTimeout(timer)
      if (!controller.signal.aborted || controller.signal.reason === 'timeout') setLoading(false)
    })
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [accountId, refresh])

  if (status === 403 || status === 401) {
    return <Empty title={status === 403 ? '后台仅限管理员访问' : '请用管理员账号登录'} text={error}>
      <button type="button" className="btn" onClick={() => go(status === 401 ? accountPagePath('login', '/admin') : '/profile')}>{status === 401 ? '去登录' : '返回我的厨房'}</button>
    </Empty>
  }

  const today = data?.usage.find((row) => row.day === data.today)
  const metrics = data && [
    ['注册账号', data.database.accounts], ['评分', data.database.ratings],
    ['评论', data.database.comments], ['作业', data.database.assignments],
    ['公开作业图片', data.database.publicPhotos], ['私有图片', data.database.privatePhotos],
    ['主数据库文件大小', `${(data.database.bytes / (1024 * 1024)).toFixed(2)} MiB`],
  ] as const
  const settingsChanged = data && (paused !== data.paused || Number(limit) !== data.dailyLimit)
  const validLimit = data && /^\d+$/.test(limit) && Number(limit) >= 1 && Number(limit) <= data.maximumDailyLimit

  return <div className="k-admin">
    <div className="k-admin-top">
      <div className="k-heading">
        <div className="k-heading__row"><h1>运营后台</h1></div>
      </div>
      <button type="button" className="btn btn--ghost" disabled={loading || saving} onClick={() => { setNotice(''); setRefresh((value) => value + 1) }}>{loading ? '读取中…' : '刷新数据'}</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {data && <>
      <div className="k-admin-grid">
        <section className="k-admin-card" aria-labelledby="admin-gateway-title">
          <h2 id="admin-gateway-title">AI 网关</h2>
          <p>{!data.configured ? '尚未配置智谱密钥，聊天暂不可用。' : data.paused ? '网关已暂停。' : `网关已开放 · ${data.model}`}</p>
          <dl className="k-admin-metrics">
            <div><dt>今日对话次数</dt><dd>{format.format(today?.requests ?? 0)} / {format.format(data.dailyLimit)}</dd></div>
            <div><dt>今日已知 Token</dt><dd>{format.format((today?.input_tokens ?? 0) + (today?.output_tokens ?? 0))}</dd></div>
          </dl>
          <form className="k-admin-settings" onSubmit={async (event) => {
            event.preventDefault()
            if (saving || !settingsChanged || !validLimit) return
            setSaving(true)
            setNotice('')
            try {
              update(await readAiAdmin(accountId, AbortSignal.timeout(12000), { paused, dailyLimit: Number(limit) }))
              setNotice('网关设置已保存。')
            } catch (failure) {
              setNotice(message(failure))
            } finally {
              setSaving(false)
            }
          }}>
            <label><input type="checkbox" checked={paused} disabled={saving} onChange={(event) => { setNotice(''); setPaused(event.target.checked) }} />暂停新对话</label>
            <label>全站每日次数<input type="number" min="1" max={data.maximumDailyLimit} step="1" required value={limit} disabled={saving} onChange={(event) => { setNotice(''); setLimit(event.target.value) }} /></label>
            <button type="submit" className="btn" disabled={saving || loading || !settingsChanged || !validLimit}>{saving ? '保存中' : '保存设置'}</button>
          </form>
          {notice && <p role="status">{notice}</p>}
        </section>
        <section className="k-admin-card" aria-labelledby="admin-database-title">
          <h2 id="admin-database-title">数据库概况</h2>
          <dl className="k-admin-metrics">
            {metrics?.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{typeof value === 'number' ? format.format(value) : value}</dd></div>)}
          </dl>
        </section>
      </div>
      <AccountAccess accountId={accountId} refresh={refresh} />
      <section className="k-admin-card" aria-labelledby="admin-usage-title">
        <h2 id="admin-usage-title">最近 30 天用量</h2>
        {data.usage.length ? <>
          <p>Token 统计来自智谱返回的用量；中断或异常时可能只收到部分数据，实际费用以智谱账单为准。</p>
          <div className="k-admin-table" data-lenis-prevent>
            <table>
              <thead><tr>{['日期', '请求', '完成', '失败', '中断', '有 Token 记录的请求', '输入 Token', '输出 Token'].map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
              <tbody>{data.usage.map((row) => <tr key={row.day}>
                <th scope="row">{row.day}</th>
                {[row.requests, row.completed, row.failed, row.cancelled, row.usage_reported, row.input_tokens, row.output_tokens].map((value, index) => <td key={index}>{format.format(value)}</td>)}
              </tr>)}</tbody>
            </table>
          </div>
        </> : <p>暂无对话记录。</p>}
      </section>
    </>}
  </div>
}

export function AiAdmin() {
  const { account, go } = useKitchen()
  if (!account.ready) return <Empty title="正在读取会话" text="" />
  if (!account.account || account.expired) return <Empty title="请用管理员账号登录" text="">
    <button type="button" className="btn" onClick={() => go(accountPagePath('login', '/admin'))}>去登录</button>
  </Empty>
  return <AdminDashboard key={account.account.id} accountId={account.account.id} />
}
