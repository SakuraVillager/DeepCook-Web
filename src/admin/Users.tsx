import { useRef, useState } from 'react'
import { dateTime, errorMessage, number, type AdminRequest, type ManagedUser } from './api'
import { Drawer, Icon, Notice, PageButton, useAdminGet } from './ui'

type Access = Pick<ManagedUser, 'id' | 'enabled' | 'dailyLimit' | 'usedToday'>
type Profile = Pick<ManagedUser, 'username' | 'displayName'>
type UserAction = 'edit' | 'delete'

function CreateUser({ request, onClose, onCreated }: {
  request: AdminRequest; onClose: () => void; onCreated: (user: ManagedUser) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  return <Drawer title="添加用户" onClose={() => { if (!saving) onClose() }} dialogRef={dialog}>
    <form className="access-form" onSubmit={async (event) => {
      event.preventDefault()
      if (saving) return
      if (password !== confirmation) {
        setError('两次输入的密码不一致。')
        return
      }
      setSaving(true)
      setError('')
      try {
        onCreated(await request<ManagedUser>('/users/create', { body: { username: username.trim(), password } }))
      } catch (failure) {
        setError(errorMessage(failure))
      } finally { setSaving(false) }
    }}>
      <label>用户名
        <input value={username} onChange={(event) => setUsername(event.target.value)} required minLength={3} maxLength={24}
          pattern="[a-zA-Z0-9_]{3,24}" title="3–24 位字母、数字或下划线" placeholder="3–24 位字母、数字或下划线"
          autoCapitalize="none" autoComplete="off" spellCheck={false} disabled={saving} />
      </label>
      <label>初始密码
        <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} required minLength={6} maxLength={128}
          autoComplete="new-password" disabled={saving} />
      </label>
      <label>确认密码
        <input type="password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} required minLength={6} maxLength={128}
          autoComplete="new-password" disabled={saving} />
      </label>
      {error && <Notice type="alert">{error}</Notice>}
      <button type="submit" className="button button--primary" disabled={saving}>{saving ? '创建中…' : '创建账号'}</button>
    </form>
  </Drawer>
}

function ManageUser({ user, action, request, onClose, onDone }: {
  user: ManagedUser; action: UserAction; request: AdminRequest; onClose: () => void
  onDone: (profile?: Pick<ManagedUser, 'username' | 'displayName' | 'activeSessions'>) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [username, setUsername] = useState(user.username)
  const [displayName, setDisplayName] = useState(user.displayName ?? '')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const removing = action === 'delete'
  const valid = removing ? confirmation.trim() === user.username : /^[a-zA-Z0-9_]{3,24}$/.test(username.trim()) && (!password || password.length >= 6)
  return <Drawer title={removing ? '删除账号' : '编辑账号'} onClose={() => { if (!busy) onClose() }} dialogRef={dialog}>
    <form className="access-form" onSubmit={async (event) => {
      event.preventDefault()
      if (busy || !valid) return
      setBusy(true)
      setError('')
      try {
        if (removing) {
          await request('/users/delete', { body: { id: user.id } })
          onDone()
        } else {
          const result = await request<Profile & { sessionsRevoked: boolean }>('/users/update', {
            body: { id: user.id, username: username.trim(), displayName, password },
          })
          onDone({ username: result.username, displayName: result.displayName, activeSessions: result.sessionsRevoked ? 0 : user.activeSessions })
        }
      } catch (failure) { setError(errorMessage(failure)) }
      finally { setBusy(false) }
    }}>
      {removing ? <>
        <Notice type="alert">将永久删除 @{user.username} 及关联的评分、评论、作业、个人同步数据和图片。</Notice>
        <label>输入用户名 {user.username} 确认
          <input value={confirmation} required maxLength={24} disabled={busy} autoComplete="off" onChange={(event) => setConfirmation(event.target.value)} />
        </label>
      </> : <>
        <label>用户名
          <input value={username} required minLength={3} maxLength={24} pattern="[a-zA-Z0-9_]{3,24}"
            disabled={busy} autoComplete="off" onChange={(event) => setUsername(event.target.value)} />
        </label>
        <label>昵称
          <input value={displayName} maxLength={12} disabled={busy} autoComplete="off" onChange={(event) => setDisplayName(event.target.value)} />
        </label>
        <label>新密码
          <input type="password" value={password} minLength={6} maxLength={128} disabled={busy} autoComplete="new-password"
            placeholder="留空则保留当前密码" onChange={(event) => setPassword(event.target.value)} />
        </label>
        {password && <Notice>保存新密码后，用户需要重新登录。</Notice>}
      </>}
      {error && <Notice type="alert">{error}</Notice>}
      <div className="record-actions">
        <button type="submit" className={`button ${removing ? 'button--danger' : 'button--primary'}`} disabled={busy || !valid}>
          {busy ? '正在提交…' : removing ? '确认删除账号' : '保存账号'}
        </button>
        <button type="button" className="button" disabled={busy} onClick={onClose}>取消</button>
      </div>
    </form>
  </Drawer>
}

function UserDetail({ user, request, canManage, onClose, onSave, onAction }: {
  user: ManagedUser; request: AdminRequest; canManage: boolean; onClose: () => void
  onSave: (access: Access) => void; onAction: (action: UserAction) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [enabled, setEnabled] = useState(user.enabled)
  const [limit, setLimit] = useState(String(user.dailyLimit))
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const valid = /^\d+$/.test(limit) && Number(limit) >= 1 && Number(limit) <= 200
  return <Drawer title="账号详情" onClose={() => { if (!saving) onClose() }} dialogRef={dialog}>
    <div className="profile-heading"><span className="avatar">{user.username.slice(0, 1).toUpperCase()}</span><div><h3>{user.displayName || user.username}</h3><span className="muted">@{user.username}</span></div></div>
    <dl className="record-details user-fields">
      <div><dt>账号 ID</dt><dd className="mono">{user.id}</dd></div>
      <div><dt>角色</dt><dd>{user.administrator ? '管理员' : '用户'}</dd></div>
      <div><dt>注册时间</dt><dd>{dateTime.format(new Date(user.createdAt * 1000))}</dd></div>
      <div><dt>有效应用会话</dt><dd>{number.format(user.activeSessions)}</dd></div>
    </dl>
    {canManage && <div className="record-actions">
      <button type="button" className="button" disabled={saving} onClick={() => onAction('edit')}>编辑账号</button>
      {!user.administrator && <button type="button" className="button button--danger" disabled={saving} onClick={() => onAction('delete')}>删除账号</button>}
    </div>}
    <form className="access-form" onSubmit={async (event) => {
      event.preventDefault()
      if (!valid || saving) return
      setSaving(true)
      setNotice('')
      setError('')
      try {
        const access = await request<Access>('/users', { body: { id: user.id, enabled, dailyLimit: Number(limit) } })
        onSave({ id: access.id, enabled: access.enabled, dailyLimit: access.dailyLimit, usedToday: access.usedToday })
        setNotice('AI 权限已保存。')
      } catch (problem) {
        setError(errorMessage(problem))
      } finally { setSaving(false) }
    }}>
      <h3>AI 访问权限</h3>
      <label className="check"><input type="checkbox" checked={enabled} disabled={saving} onChange={(event) => { setEnabled(event.target.checked); setNotice('') }} />允许使用小厨</label>
      <label>每日对话次数
        <input type="number" min="1" max="200" step="1" required value={limit} disabled={saving} onChange={(event) => { setLimit(event.target.value); setNotice('') }} />
      </label>
      <div className="account-usage">
        <span>今日已用 {number.format(user.usedToday)} / {number.format(user.dailyLimit)} 次</span>
        <progress aria-label="今日对话额度" value={Math.min(user.usedToday, user.dailyLimit)} max={user.dailyLimit} />
      </div>
      <button type="submit" className="button button--primary" disabled={saving || !valid || (enabled === user.enabled && Number(limit) === user.dailyLimit)}>{saving ? '保存中…' : '保存权限'}</button>
      {notice && <Notice>{notice}</Notice>}{error && <Notice type="alert">{error}</Notice>}
    </form>
  </Drawer>
}

export function Users({ request }: { request: AdminRequest }) {
  const [input, setInput] = useState('')
  const [search, setSearch] = useState('')
  const [pages, setPages] = useState([''])
  const [selected, setSelected] = useState<ManagedUser | null>(null)
  const [creating, setCreating] = useState(false)
  const [action, setAction] = useState<UserAction>()
  const [notice, setNotice] = useState('')
  const [saved, setSaved] = useState<Record<string, Access>>({})
  const query = new URLSearchParams({ search, after: pages.at(-1) ?? '' })
  const { data, loading, error, refresh } = useAdminGet<{ users: ManagedUser[]; next: string | null; canManage?: boolean }>(request, '/users?' + query)
  const users = data?.users.map((user) => ({ ...user, ...saved[user.id] })) ?? []
  const current = selected && { ...selected, ...saved[selected.id] }
  return <>
    <section className="users-workspace" aria-label="注册账号">
      <form className="data-filters" onSubmit={(event) => { event.preventDefault(); setSearch(input.trim()); setPages(['']) }}>
        <label className="field-icon"><Icon name="search" /><input type="search" aria-label="搜索用户名或昵称" placeholder="搜索用户名或昵称" value={input} maxLength={64} onChange={(event) => setInput(event.target.value)} /></label>
        <button type="submit" className="button">搜索</button>
        {search && <button type="button" className="button button--subtle" onClick={() => { setInput(''); setSearch(''); setPages(['']) }}>清除</button>}
        <button type="button" className="icon-button users-refresh" aria-label="刷新用户" title="刷新用户" disabled={loading} onClick={() => { setSaved({}); refresh() }}><Icon name="refresh" /></button>
        <button type="button" className="button button--primary" onClick={() => setCreating(true)}>添加用户</button>
      </form>
      {notice && <Notice>{notice}</Notice>}
      {loading && <Notice>正在读取用户…</Notice>}
      {error && <Notice type="alert">{error}</Notice>}
      {data && <>
        <div className="table-scroll"><table className="grid-table users-table">
          <thead><tr>{['账号', '角色', '注册时间', 'AI 权限', '今日次数', '有效会话', '管理'].map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
          <tbody>{users.map((user) => <tr key={user.id}>
            <th scope="row"><div className="user-cell"><span className="avatar">{user.username.slice(0, 1).toUpperCase()}</span><div><strong>{user.displayName || user.username}</strong><small>@{user.username}</small></div></div></th>
            <td>{user.administrator ? '管理员' : '用户'}</td><td>{dateTime.format(new Date(user.createdAt * 1000))}</td>
            <td><span className={`badge ${user.enabled ? 'badge--green' : ''}`}>{user.enabled ? '已开通' : '未开通'}</span></td>
            <td className="mono">{number.format(user.usedToday)} / {number.format(user.dailyLimit)}</td>
            <td>{number.format(user.activeSessions)}</td>
            <td><button type="button" className="button" onClick={() => setSelected(user)} aria-label={`管理 ${user.username}`}>管理</button></td>
          </tr>)}
          {!users.length && <tr><td colSpan={7} className="empty-row">没有匹配的账号。</td></tr>}</tbody>
        </table></div>
        <div className="grid-footer"><span>本页 {number.format(users.length)} 个账号</span><div>
          <PageButton direction="left" disabled={pages.length === 1} onClick={() => setPages((current) => current.slice(0, -1))} />
          <span>第 {pages.length} 页</span>
          <PageButton direction="right" disabled={!data.next} onClick={() => { if (data.next) setPages((current) => [...current, data.next!]) }} />
        </div></div>
      </>}
    </section>
    {creating && <CreateUser request={request} onClose={() => setCreating(false)} onCreated={(user) => {
      setCreating(false)
      setInput(user.username)
      setSearch(user.username)
      setPages([''])
      refresh()
      setSelected(user)
    }} />}
    {current && !action && <UserDetail key={current.id} user={current} request={request} canManage={Boolean(data?.canManage)}
      onClose={() => setSelected(null)} onAction={setAction} onSave={(access) => setSaved((current) => ({ ...current, [access.id]: access }))} />}
    {current && action && <ManageUser user={current} action={action} request={request} onClose={() => setAction(undefined)} onDone={(profile) => {
      setAction(undefined)
      if (profile) {
        setSelected({ ...current, ...profile })
        setInput(profile.username)
        setSearch(profile.username)
        setNotice('账号已保存。')
      } else {
        setSelected(null)
        setNotice('账号已删除。')
      }
      setPages([''])
      refresh()
    }} />}
  </>
}
