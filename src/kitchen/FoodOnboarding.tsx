import { useEffect, useRef, useState } from 'react'
import { accountPagePath, accountReturnPath } from './account-routes'
import { useKitchen } from './context'
import { FoodIcon } from './FoodIcons'
import { FoodProfileFields } from './FoodProfileSetup'
import { editableFoodProfile, finishFoodProfile } from './food-profile-state'
import { validateUser } from './storage'
import type { FoodProfile, UserData } from './types'

const steps = [
  { title: '你喜欢吃些什么？', description: '选一点你喜欢的，让找菜更合口味。' },
  { title: '有什么需要避开？', description: '忌口和不喜欢的食材，可以分开告诉我们。' },
  { title: '平时怎么下厨？', description: '按你的节奏，找到更容易上手的菜。' },
  { title: '想收获些什么？', description: '选几个小愿望，从今天的一餐开始。' },
]
const lastStep = steps.length - 1
type Draft = { page: number; profile: FoodProfile }

function readDraft(key: string, user: UserData): Draft {
  try {
    const cached: Draft | null = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    if (cached && Number.isInteger(cached.page) && cached.page >= 0 && cached.page <= lastStep) {
      const validated = validateUser({ ...user, foodSetup: { ...user.foodSetup, profile: cached.profile } })
      return { page: cached.page, profile: validated.foodSetup.profile }
    }
  } catch {
    // A missing or invalid local draft can be recovered from the account.
  }
  return {
    page: Math.max(0, Math.min(user.foodSetup.page, lastStep)),
    profile: editableFoodProfile(user),
  }
}

function KitchenFriends({ page }: { page: number }) {
  return (
    <svg className="k-guide-friends" viewBox="0 0 120 112" width="96" height="90" aria-hidden="true" focusable="false">
      <circle cx="61" cy="59" r="46" fill="var(--guide-tint)" opacity=".38" />
      <circle cx="91" cy="35" r="17" fill={page === 1 ? '#d9b971' : '#f1a393'} />
      <path d="M90 22 Q76 10 79 24 Q86 29 91 24 Q105 17 103 26 Q98 30 91 24" fill="#819d6a" />
      <g fill="var(--guide-primary)">
        <circle cx="86" cy="35" r="1.3" /><circle cx="96" cy="35" r="1.3" />
      </g>
      <path d="M93.9 39.52 A3 2 0 0 1 88.1 39.52" fill="none" stroke="var(--guide-primary)" strokeWidth="1.2" strokeLinecap="round" />
      <g fill="#fff9e8">
        <circle cx="51" cy="53" r="22" /><circle cx="32" cy="58" r="16" /><circle cx="71" cy="58" r="16" />
      </g>
      <path d="M20 63 H84 C81 87 70 96 52 96 C34 96 23 85 20 63 Z" fill="var(--guide-tint)" stroke="var(--guide-primary)" strokeWidth="2.2" />
      <path d="M44 100 H61" stroke="var(--guide-primary)" strokeWidth="3" strokeLinecap="round" />
      <g fill="var(--guide-primary)">
        <circle cx="42" cy="76" r="1.8" /><circle cx="62" cy="76" r="1.8" />
      </g>
      <g fill="#e8a391" opacity=".65">
        <ellipse cx="35" cy="81.5" rx="5" ry="2.5" /><ellipse cx="69" cy="81.5" rx="5" ry="2.5" />
      </g>
      <path d="M56.92 81.11 A5 3.5 0 0 1 47.08 81.11" fill="none" stroke="var(--guide-primary)" strokeWidth="1.8" strokeLinecap="round" />
      {page === 2 ? (
        <>
          <rect x="8" y="27" width="25" height="24" rx="7" fill="#9cb587" />
          <path d="M20 32 V40 L25 43" fill="none" stroke="var(--guide-primary)" strokeWidth="1.6" strokeLinecap="round" />
        </>
      ) : page === 3 ? (
        <path d="M11 39 L16 44 L26 31" fill="none" stroke="#9cb587" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      ) : (
        <path d="M18 33 H28 M23 28 V38" stroke="var(--guide-primary)" strokeWidth="1.6" strokeLinecap="round" opacity=".5" />
      )}
      <circle cx="101" cy="84" r="2.5" fill="#9cb587" />
    </svg>
  )
}

export function FoodOnboarding({ next }: { next: string | null }) {
  const { account, go, ready } = useKitchen()
  const destination = accountReturnPath(next ?? '/discover')
  useEffect(() => {
    if (account.ready && (!account.account || account.expired))
      go(accountPagePath('login', destination), { replace: true })
  }, [account.ready, account.account, account.expired, go, destination])

  if (!ready || !account.account || account.expired)
    return <p className="k-guide-loading" role="status">正在读取饮食偏好…</p>

  return <FoodGuide key={account.account.id} storageKey={'deepcook-food-guide:' + account.account.id} destination={destination} />
}

function FoodGuide({ storageKey, destination }: { storageKey: string; destination: string }) {
  const { user, commit, go } = useKitchen()
  const [draft, setDraft] = useState(() => readDraft(storageKey, user))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const navigated = useRef(false)
  const { page, profile } = draft
  const step = steps[page]!

  useEffect(() => {
    if (navigated.current) {
      window.scrollTo({ top: 0, behavior: 'instant' })
      heading.current?.focus({ preventScroll: true })
    }
  }, [page])

  function remember(next: Draft) {
    setDraft(next)
    try { sessionStorage.setItem(storageKey, JSON.stringify(next)) } catch { /* Keep the in-memory draft. */ }
  }

  async function advance(nextPage: number | null) {
    if (saving) return
    setSaving(true)
    setError('')
    try {
      await commit((data) => nextPage == null
        ? finishFoodProfile(data, profile)
        : { ...data, foodSetup: { ...data.foodSetup, draft: profile, page: nextPage } })
      if (nextPage == null) {
        try { sessionStorage.removeItem(storageKey) } catch { /* The cloud now holds the completed setup. */ }
        go(destination, { replace: true })
      } else {
        navigated.current = true
        remember({ page: nextPage, profile })
      }
    } catch {
      setError('暂时未能保存，你的选择仍保留在这里。请重试。')
    } finally {
      setSaving(false)
    }
  }

  const nextPage = page === lastStep ? null : page + 1
  return (
    <section className="k-food-onboarding" aria-labelledby="food-guide-title">
      <div className="k-guide-toolbar">
        {page > 0 ? (
          <button type="button" className="k-guide-text-button k-guide-back" aria-label="上一步" disabled={saving} onClick={() => void advance(page - 1)}>
            <FoodIcon name="ArrowBack" />
          </button>
        ) : <span aria-hidden="true" />}
        <div className="k-guide-progress" role="progressbar" aria-label="引导进度" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={page + 1} aria-valuetext={'第 ' + (page + 1) + ' 步，共 ' + steps.length + ' 步'}>
          {steps.map(({ title }, index) => <span key={title} className={index <= page ? 'active' : ''} />)}
        </div>
        <button type="button" className="k-guide-text-button" disabled={saving} onClick={() => void advance(null)}>跳过设置</button>
      </div>
      <div className="k-guide-page" key={page}>
        <header className="k-guide-heading">
          <div>
            <p className="k-guide-count">认识你的口味 · {page + 1}/{steps.length}</p>
            <h1 id="food-guide-title" ref={heading} tabIndex={-1}>{step.title}</h1>
            <p>{step.description}</p>
          </div>
          <KitchenFriends page={page} />
        </header>
        <div className="k-guide-fields" inert={saving}>
          <FoodProfileFields step={page} profile={profile} onChange={(transform) => remember({ page, profile: transform(profile) })} />
        </div>
      </div>
      <footer className="k-guide-actions">
        {error && <p role="alert" className="k-guide-error">{error}</p>}
        <div>
          <button type="button" className="k-guide-text-button" disabled={saving} onClick={() => void advance(nextPage)}>暂不填写</button>
          <button type="button" className="k-guide-next" disabled={saving} onClick={() => void advance(nextPage)}>
            {saving ? '保存中…' : nextPage == null ? '开始找菜' : '下一步'}
            {!saving && <FoodIcon name="ArrowForward" />}
          </button>
        </div>
        <p>随时可在「我的厨房 · 饮食偏好」中修改</p>
      </footer>
    </section>
  )
}
