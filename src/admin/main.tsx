import { StrictMode, useCallback, useEffect, useLayoutEffect, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { AdminError, adminRequest, errorMessage, type AdminRequest } from './api'
import { Database, DataGrid } from './Database'
import { Usage } from './Usage'
import { Users } from './Users'
import { Icon, Notice } from './ui'
import './style.css'

const sections = [
  { id: 'database', title: '数据库', icon: 'database' },
  { id: 'usage', title: 'AI 用量', icon: 'chart' },
  { id: 'chat', title: '聊天记录', icon: 'chat' },
  { id: 'users', title: '用户管理', icon: 'users' },
] as const
type Section = (typeof sections)[number]['id']
type AdminAccount = { username: string }
type Theme = 'dark' | 'light'
const themeStorageKey = 'deepcook-admin-theme'

function savedTheme(): Theme {
  try {
    return localStorage.getItem(themeStorageKey) === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

function ThemeButton({ theme, onToggle }: { theme: Theme; onToggle: () => void }) {
  const label = theme === 'dark' ? '切换到亮色主题' : '切换到深色主题'
  return <button type="button" className="icon-button theme-button" aria-label={label} title={label} onClick={onToggle}>
    <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
  </button>
}

function currentPage(): Section {
  return sections.find(({ id }) => '#' + id === window.location.hash)?.id ?? 'database'
}

function Mark() {
  return <span className="project-mark" aria-hidden="true">D</span>
}

function SignIn({ onLogin, notice, themeButton }: { onLogin: (account: AdminAccount) => void; notice: string; themeButton: ReactNode }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return <main className="login-layout">
    <div className="login-theme">{themeButton}</div>
    <div className="login-card">
      <div className="login-brand"><Mark /><span>DeepCook</span></div>
      <h1>登录管理后台</h1>
      <p>请使用已授权的 DeepCook 管理员账号。</p>
      <form onSubmit={async (event) => {
        event.preventDefault()
        if (busy) return
        setError('')
        setBusy(true)
        try {
          await adminRequest('/login', { body: { username: username.trim(), password } })
          onLogin(await adminRequest<AdminAccount>('/access'))
        } catch (failure) {
          setError(errorMessage(failure))
        } finally { setBusy(false) }
      }}>
        <label htmlFor="admin-user">用户名</label>
        <input id="admin-user" autoComplete="username" required maxLength={24} value={username} onChange={(event) => setUsername(event.target.value)} />
        <label htmlFor="admin-password">密码</label>
        <input id="admin-password" type="password" autoComplete="current-password" required maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} />
        {(error || notice) && <Notice type={error ? 'alert' : 'status'}>{error || notice}</Notice>}
        <button className="button button--primary" type="submit" disabled={busy}>{busy ? '正在登录…' : '登录后台'}</button>
      </form>
    </div>
  </main>
}

function Console() {
  const [account, setAccount] = useState<AdminAccount | null | undefined>()
  const [notice, setNotice] = useState('')
  const [page, setPage] = useState<Section>(currentPage)
  const [busy, setBusy] = useState(false)
  const [theme, setTheme] = useState<Theme>(savedTheme)
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#f7f8fa' : '#17191c')
    try {
      localStorage.setItem(themeStorageKey, theme)
    } catch {
      // Keep the selection active even when the browser blocks storage.
    }
  }, [theme])
  const themeButton = <ThemeButton theme={theme} onToggle={() => setTheme((value) => value === 'dark' ? 'light' : 'dark')} />
  useEffect(() => {
    const controller = new AbortController()
    void adminRequest<AdminAccount>('/access', { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) setAccount(result)
    }).catch((failure: unknown) => {
      if (controller.signal.aborted) return
      if (!(failure instanceof AdminError && failure.status === 401)) setNotice(errorMessage(failure))
      setAccount(null)
    })
    return () => controller.abort()
  }, [])
  useEffect(() => {
    const change = () => setPage(currentPage())
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])
  const request = useCallback<AdminRequest>(async function authenticated<T>(
    path: string, options?: Parameters<AdminRequest>[1],
  ) {
    try {
      return await adminRequest<T>(path, options)
    } catch (failure) {
      if (failure instanceof AdminError && failure.status === 401) {
        setNotice('管理会话已过期，请重新登录。')
        setAccount(null)
      }
      throw failure
    }
  }, [])
  if (account === undefined) return <main className="login-layout"><Notice>正在读取管理会话…</Notice></main>
  if (!account) return <SignIn notice={notice} themeButton={themeButton} onLogin={(result) => { setNotice(''); setAccount(result) }} />
  return <div className="console-shell">
    <header className="console-top">
      <div className="console-project"><Mark /><strong>DeepCook</strong></div>
      <nav className="console-nav" aria-label="管理功能">
        {sections.map((item) => <a key={item.id} href={'#' + item.id} aria-current={page === item.id ? 'page' : undefined}>
          <Icon name={item.icon} size={18} /><span>{item.title}</span>
        </a>)}
      </nav>
      <div className="console-account">
        <span className="account-name"><i aria-hidden="true" />{account.username}</span>
        {themeButton}
        <button type="button" className="icon-button" aria-label="退出后台" title="退出后台" disabled={busy} onClick={async () => {
          setBusy(true)
          setNotice('')
          try {
            await request('/logout', { body: {} })
            setAccount(null)
          } catch (failure) { setNotice(errorMessage(failure)) }
          finally { setBusy(false) }
        }}><Icon name="logout" /></button>
      </div>
    </header>
    <main className={`console-main console-main--${page}`} aria-label={sections.find((section) => section.id === page)?.title}>
      {notice && <Notice type="alert">{notice}</Notice>}
      {page === 'database' && <Database request={request} />}
      {page === 'usage' && <Usage request={request} />}
      {page === 'chat' && <DataGrid table={{ name: 'ai_chat_log', label: '聊天记录', source: 'ai' }} request={request} />}
      {page === 'users' && <Users request={request} />}
    </main>
  </div>
}

createRoot(document.getElementById('root')!).render(<StrictMode><Console /></StrictMode>)
