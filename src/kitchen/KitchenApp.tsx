import { useCallback, useEffect, useRef, useState } from 'react'
import { Header } from '../components/Header'
import { Footer } from '../components/Footer'
import { Cursor } from '../components/Cursor'
import { useReducedMotion } from '../hooks/useReducedMotion'
import { Browse } from './Browse'
import { CatalogLoader } from './CatalogLoader'
import { Kitchen, type Go } from './context'
import { emptyUser, publicUrl, validRecipe, assetUrl } from './domain'
import { applyImageMap, fetchCatalogMeta, fetchImageMap } from './catalog-api'
import type { CatalogMetaEntry } from './catalog-api'
import { setRemoteNutrition } from './nutrition'
import { Editor } from './Editor'
import { Profile, Settings } from './Profile'
import { RecipeView } from './RecipeView'
import { Reader, type ReaderNavigation } from './Reader'
import { readUser, updateUser } from './storage'
import type { Recipe, SavedRecipe, UserData } from './types'
import { Empty, Flip } from './ui'
import { useAccount } from './useAccount'
import { readCloudUser, saveCloudUser, userScope } from './account-api'
import { AccountPage } from './AccountPage'
import { FoodOnboarding } from './FoodOnboarding'
import { AiAssistant, type RevisionControl } from './AiAssistant'
import type { PageRevision } from './ai-revision'
import { accountPagePath } from './account-routes'

function currentRoute() {
  return window.location.hash.startsWith('#/')
    ? window.location.hash.slice(1)
    : '/discover'
}
function decode(value = '') {
  try {
    return decodeURIComponent(value)
  } catch {
    return ''
  }
}
const navItems = [
  { href: '/discover', zh: '找菜', en: 'FIND' },
  { href: '/favorites', zh: '收藏', en: 'SAVE' },
  { href: '/mine', zh: '我的菜谱', en: 'WRITE' },
  { href: '/profile', zh: '我的厨房', en: 'KITCHEN' },
]

export default function KitchenApp() {
  const revisionControl = useRef<RevisionControl>(null)
  const readerNavigation = useRef<ReaderNavigation>(null)
  const startRevision: RevisionControl = (base, stepId) => revisionControl.current?.(base, stepId)
  const [pageRevision, setPageRevision] = useState<PageRevision>()
  const account = useAccount()
  const accountId = account.account?.id
  const currentAccount = useRef(accountId)
  currentAccount.current = accountId
  const userLoad = useRef(0)
  const loadedScope = useRef('')
  const [route, setRoute] = useState(currentRoute),
    [catalog, setCatalog] = useState<Recipe[]>([]),
    [catalogError, setCatalogError] = useState(''),
    [loading, setLoading] = useState(true)
  const [storedUser, setUser] = useState<UserData>(emptyUser),
    [dataReady, setReady] = useState(false),
    [storageError, setStorageError] = useState('')
  const scopeMatches = loadedScope.current === userScope(accountId)
  const user = scopeMatches ? storedUser : emptyUser()
  const ready = dataReady && scopeMatches && !account.syncing
  const [message, setMessage] = useState<{
    text: string
    undo?: () => void
    key: number
  } | null>(null)
  const guard = useRef<(() => boolean) | null>(null),
    activeRoute = useRef(route),
    authorized = useRef(false),
    positions = useRef(new Map<string, number>()),
    main = useRef<HTMLElement>(null)
  const reduced = useReducedMotion()
  const [introDone, setIntroDone] = useState(false)
  const finishIntro = useCallback(() => setIntroDone(true), [])
  const pendingWrites = useRef(0)
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (pendingWrites.current > 0) {
        event.preventDefault()
        event.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => window.removeEventListener('beforeunload', beforeUnload)
  }, [])
  const notify = useCallback(
    (text: string, undo?: () => void) =>
      setMessage({ text, undo, key: Date.now() }),
    [],
  )
  useEffect(() => {
    if (!message) return
    const t = setTimeout(() => setMessage(null), message.undo ? 10000 : 6000)
    return () => clearTimeout(t)
  }, [message])
  const loadCatalog = useCallback(async () => {
    setLoading(true)
    setIntroDone(false)
    setCatalogError('')
    try {
      const [response, imageMap, meta] = await Promise.all([
        fetch(publicUrl('catalog/recipes.json')),
        fetchImageMap(),
        fetchCatalogMeta(),
      ])
      if (!response.ok) throw new Error()
      const data: unknown = await response.json()
      if (!Array.isArray(data) || !data.every(validRecipe)) throw new Error()
      if (meta) {
        const nutritionMap: Record<string, NonNullable<CatalogMetaEntry['nutrition']>> = {}
        for (const [id, entry] of Object.entries(meta.recipes))
          if (entry.nutrition) nutritionMap[id] = entry.nutrition
        setRemoteNutrition(nutritionMap)
      }
      setCatalog(applyImageMap(data, imageMap))
    } catch {
      setCatalogError('菜谱暂时无法读取，请检查网络后重试。')
    } finally {
      setLoading(false)
    }
  }, [])
  const loadUser = useCallback(async () => {
    if (!account.ready) return
    const generation = ++userLoad.current
    if (loadedScope.current !== userScope(accountId)) {
      loadedScope.current = userScope(accountId)
      setReady(false)
      setUser(emptyUser())
    }
    try {
      const data = accountId
        ? (await readCloudUser(accountId)).data
        : await readUser()
      if (
        generation !== userLoad.current ||
        currentAccount.current !== accountId
      )
        return
      setUser(data)
      setReady(true)
      setStorageError('')
      return { data, cached: false }
    } catch (e) {
      if (
        generation !== userLoad.current ||
        currentAccount.current !== accountId
      )
        return
      if (accountId) {
        try {
          const cached = await readUser(userScope(accountId))
          if (
            generation !== userLoad.current ||
            currentAccount.current !== accountId
          )
            return
          setUser(cached)
          setReady(true)
          setStorageError(
            '云端暂时无法连接，正在显示此账号的本机缓存；保存需要联网。',
          )
          return { data: cached, cached: true }
        } catch {
          /* Preserve both remote and damaged local records. */
        }
      }
      setReady(false)
      setStorageError(
        e instanceof Error ? e.message : '本地数据读取失败，原数据已保留。',
      )
    }
  }, [account.ready, accountId])
  useEffect(() => {
    void loadCatalog()
  }, [loadCatalog])
  useEffect(() => {
    void loadUser()
  }, [loadUser])
  useEffect(() => {
    if (!('BroadcastChannel' in window)) return
    const channel = new BroadcastChannel('deepcook-updates')
    channel.onmessage = (event) => {
      if (event.data === userScope(accountId) || event.data === 'updated')
        void loadUser()
    }
    return () => channel.close()
  }, [loadUser, accountId])
  useEffect(() => {
    const refresh = () => {
      if (
        accountId &&
        document.visibilityState === 'visible' &&
        !pendingWrites.current
      )
        void loadUser()
    }
    document.addEventListener('visibilitychange', refresh)
    return () => document.removeEventListener('visibilitychange', refresh)
  }, [accountId, loadUser])
  const commit = useCallback(
    async (transform: (data: UserData) => UserData) => {
      pendingWrites.current++
      try {
        const next = accountId
          ? await saveCloudUser(accountId, transform)
          : await updateUser(transform)
        if (currentAccount.current !== accountId) return
        ++userLoad.current
        setUser(next)
        setReady(true)
        setStorageError('')
      } catch (e) {
        notify(
          e instanceof Error ? e.message : '保存失败，原数据和当前输入仍保留。',
        )
        throw e
      } finally {
        pendingWrites.current--
      }
    },
    [notify, accountId],
  )
  const go = useCallback<Go>((next, { replace = false } = {}) => {
    if (next === activeRoute.current || guard.current?.() === false) return
    authorized.current = true
    if (replace) window.location.replace(`#${next}`)
    else window.location.hash = next
  }, [])
  useEffect(() => {
    const changed = () => {
      const next = currentRoute()
      if (!authorized.current && guard.current?.() === false) {
        history.replaceState(null, '', `#${activeRoute.current}`)
        return
      }
      authorized.current = false
      positions.current.set(activeRoute.current, window.scrollY)
      activeRoute.current = next
      setRoute(next)
      requestAnimationFrame(() => {
        window.scrollTo({
          top: positions.current.get(next) ?? 0,
          behavior: 'instant',
        })
        main.current?.focus({ preventScroll: true })
      })
    }
    window.addEventListener('hashchange', changed)
    return () => window.removeEventListener('hashchange', changed)
  }, [])
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const update = () => {
      document.documentElement.dataset.kitchenTheme =
        user.preferences.theme === 'system'
          ? media.matches
            ? 'dark'
            : 'light'
          : user.preferences.theme
    }
    update()
    media.addEventListener('change', update)
    return () => {
      media.removeEventListener('change', update)
      delete document.documentElement.dataset.kitchenTheme
    }
  }, [user.preferences.theme])
  const setFavorite = useCallback(
    async (recipeId: string, saved: boolean) => {
      const timestamp = Date.now()
      let previous: SavedRecipe | undefined
      await commit((d) => {
        previous = d.favorites.find((entry) => entry.recipeId === recipeId)
        if (Boolean(previous) === saved) return d
        return {
          ...d,
          favorites: saved
            ? [{ recipeId, timestamp }, ...d.favorites]
            : d.favorites.filter((entry) => entry.recipeId !== recipeId),
        }
      })
      return previous
    },
    [commit],
  )
  const favorite = useCallback(
    (recipe: Recipe) => {
      const saved = !user.favorites.some((entry) => entry.recipeId === recipe.id)
      void setFavorite(recipe.id, saved)
        .then((removed) => {
          if (!saved && removed) {
            notify(
              '已取消收藏。',
              () =>
                void commit((d) => ({
                  ...d,
                  favorites: [
                    ...d.favorites.filter((f) => f.recipeId !== recipe.id),
                    removed,
                  ].sort((a, b) => b.timestamp - a.timestamp),
                })).catch(() => {}),
            )
          } else if (saved) notify('已收藏，留给下一次下厨。')
        })
        .catch(() => {})
    },
    [commit, notify, setFavorite, user.favorites],
  )
  const [routePath, routeQuery = ''] = route.split('?')
  const [, page, rawId, rawStep] = routePath.split('/'),
    id = decode(rawId),
    step = decode(rawStep),
    recipe = [...catalog, ...user.recipes].find((r) => r.id === id)
  const authPage = page === 'login' || page === 'register'
  const onboarding = page === 'food-setup'
  const standalone = authPage || onboarding
  useEffect(() => {
    if (page === 'admin') window.location.replace('https://deepcook-backend.jijiz.cn/admin/')
  }, [page])
  const reader = page === 'read',
    selectedNav =
      page === 'edit'
        ? '/mine'
        : ['recent', 'settings'].includes(page ?? '')
          ? '/profile'
          : `/${page}`
  useEffect(() => {
    const titles: Record<string, string> = {
      discover: '今天，想做点什么？',
      favorites: '收藏好菜',
      mine: '我的菜谱',
      profile: '我的厨房',
      settings: '偏好与设置',
      recent: '最近浏览',
      edit: '写一道菜',
      login: '登录厨房账号',
      register: '注册厨房账号',
      'food-setup': '认识你的口味',
      admin: '运营后台',
    }
    document.title = `${recipe?.title ?? titles[page ?? ''] ?? '在线版'} — DeepCook`
  }, [page, recipe?.title])
  const preview = pageRevision?.proposal.original.id === recipe?.id ? pageRevision : undefined
  let content
  if (authPage)
    content = (
      <AccountPage
        mode={page}
        next={new URLSearchParams(routeQuery).get('next')}
      />
    )
  else if (onboarding) content = <FoodOnboarding next={new URLSearchParams(routeQuery).get('next')} />
  else if (page === 'admin') content = (
    <Empty title="管理后台已迁移" text="">
      <a className="btn" href="https://deepcook-backend.jijiz.cn/admin/">打开管理后台</a>
    </Empty>
  )
  else if (loading)
    content = <div className="k-loading-placeholder" aria-hidden="true" />
  else if (catalogError)
    content = (
      <Empty title="厨房还在准备中。" text={catalogError}>
        <Flip className="btn" onClick={() => void loadCatalog()}>
          重新读取 ↗
        </Flip>
      </Empty>
    )
  else if (['discover', 'favorites', 'recent', 'mine'].includes(page ?? ''))
    content = (
      <Browse
        key={page}
        mode={page as 'discover' | 'favorites' | 'recent' | 'mine'}
      />
    )
  else if (page === 'recipe') content = <RecipeView key={id} recipe={recipe} onRevise={startRevision} preview={preview?.stepId == null ? preview?.proposal : undefined} />
  else if (page === 'read') content = <Reader recipe={recipe} stepId={step} onRevise={startRevision} preview={preview} navigation={readerNavigation} />
  else if (page === 'edit')
    content = ready ? (
      <Editor key={id} id={id} />
    ) : (
      <Empty
        title="先让厨房笔记准备好。"
        text={storageError || '正在打开本地存储…'}
      >
        <Flip onClick={() => void loadUser()}>重新读取 ↗</Flip>
      </Empty>
    )
  else if (page === 'profile') content = <Profile focusFood={new URLSearchParams(routeQuery).get('food') === '1'} />
  else if (page === 'settings') content = <Settings />
  else
    content = (
      <Empty title="这一页，还没翻到。">
        <Flip className="btn" onClick={() => go('/discover')}>
          回到找菜 ↗
        </Flip>
      </Empty>
    )
  return (
    <Kitchen.Provider
      value={{
        catalog,
        user,
        account,
        ready,
        interactive: introDone || standalone,
        commit,
        refreshUser: loadUser,
        go,
        notify,
        favorite,
        setFavorite,
        guard,
      }}
    >
      <>
        <div
          className={`kitchen ${reader ? 'kitchen--reader' : ''}${authPage ? ' kitchen--auth' : ''}${onboarding ? ' kitchen--onboarding' : ''}`}
          inert={!introDone && !standalone}
        >
          <a
            className="skip-link"
            href="#kitchen-main"
            onClick={(e) => {
              e.preventDefault()
              main.current?.focus()
            }}
          >
            跳到主要内容
          </a>
          {!onboarding && <Cursor reduced={reduced} />}
          {!reader && !onboarding && (
            <Header
              edition={{
                items: navItems,
                activeHref: selectedNav,
                onNavigate: go,
                accountHref: accountPagePath(
                  'login',
                  authPage
                    ? (new URLSearchParams(routeQuery).get('next') ??
                        '/profile')
                    : routePath,
                ),
                account:
                  account.account && !account.expired
                    ? {
                        name: user.profile.name.trim() || account.account.name,
                        avatar: assetUrl(user.profile.avatar),
                      }
                    : undefined,
              }}
            />
          )}
          {storageError && (
            <div className="k-storage-alert" role="alert">
              <span>{storageError} 仍可浏览内置菜谱。</span>
              <Flip onClick={() => void loadUser()}>重试 ↗</Flip>
            </div>
          )}
          <main
            className={`k-main${authPage ? ' k-main--auth' : ''}${onboarding ? ' k-main--onboarding' : ''}`}
            id="kitchen-main"
            tabIndex={-1}
            ref={main}
          >
            <div
              key={`${authPage ? 'auth' : accountId ?? 'guest'}/${reader ? 'reader' : route}`}
              className="k-page"
            >
              {content}
            </div>
          </main>
          {!reader && !standalone && (
            <Footer homeHref="../index.html" assetPrefix="../" />
          )}
          {!standalone && page !== 'admin' && (
            <AiAssistant
              key={!account.expired && accountId ? accountId : 'guest'}
              recipe={page === 'recipe' || reader ? recipe : undefined}
              stepId={reader ? step : undefined}
              reading={reader}
              revisionControl={revisionControl}
              readerNavigation={readerNavigation}
              onPageRevision={setPageRevision}
              returnTo={routePath}
            />
          )}
          {message && (
            <div key={message.key} className="k-toast" role="status">
              <span>{message.text}</span>
              {message.undo && (
                <button
                  onClick={() => {
                    message.undo?.()
                    setMessage(null)
                  }}
                >
                  撤销
                </button>
              )}
              <button aria-label="关闭提示" onClick={() => setMessage(null)}>
                ×
              </button>
            </div>
          )}
          <div className="grain" aria-hidden="true" />
        </div>
        {!introDone && !standalone && (
          <CatalogLoader
            ready={!loading}
            reduced={reduced}
            onDone={finishIntro}
          />
        )}
      </>
    </Kitchen.Provider>
  )
}
