import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type Ref } from 'react'
import { BrandMark } from '../components/BrandMark'
import type { Recipe } from './types'
import { useBrowserVoice } from './useBrowserVoice'
import { useAssistantPosition } from './useAssistantPosition'
import { useKitchen } from './context'
import { Modal } from './ui'
import { endpoint, RequestError } from './api'
import { accountPagePath } from './account-routes'
import { askAi, constraintsForAi, fitsAiQuestion, QUESTION_LIMIT, recipeForAi, withAiRequestId, type AiMessage } from './ai-api'
import { effectiveFoodProfile } from './food-recommendations'
import { kitchenIndex, kitchenIntent, kitchenRecipeDetails, resolveKitchenRecipe, searchKitchenRecipes, type KitchenIntent, type RecipeChoice } from './ai-kitchen-tools'
import { stageRecipeDraft } from './Editor'
import type { ReaderNavigation } from './Reader'
import { parseRecipeRevision, parseStepRevision, readRevisionReply, revisionContext, REVISION_LIMIT, type PageRevision, type RecipeRevision } from './ai-revision'

export type RevisionControl = (recipe: Recipe, stepId?: string) => void
type RevisionTarget = { base: Recipe; original: Recipe; stepId?: string; replaces?: number }
type Review =
  | { type: 'preview'; proposal: RecipeRevision; status?: 'saved' | 'discarded' | 'replaced' }
  | { type: 'whole'; suggestion: string; decision?: 'yes' | 'no' }
type Turn = {
  id: number; question: string; reply?: string; afterRevision?: string; revision?: RevisionTarget; review?: Review
  choices?: RecipeChoice[]; detail?: RecipeChoice; favoritesLink?: boolean
}
type AssistantMode = 'floating' | 'capsule' | 'conversation' | 'review'

function previewStatus(turn: Turn, recipes: Recipe[]) {
  const review = turn.review
  if (review?.type !== 'preview') return undefined
  return review.status ?? (recipes.some(({ id }) => id === review.proposal.recipe.id) ? 'saved' : undefined)
}
const recipeSuggestions = ['这道菜缺了材料怎么办？', '帮我解释一下做法', '收藏这道菜']
const generalSuggestions = ['推荐几道少油少盐的菜', '看看我的收藏', '一人份的晚饭怎么搭配？', '没有料酒可以用什么代替？']
const closeCommand = /^(?:(?:小厨){1,2}[\s，,、]*)?(?:请\s*)?(?:帮我\s*)?(?:关闭|关掉|退出)\s*(?:(?:AI\s*)?小厨|(?:聊天|对话)(?:框|窗口|页面)?)[\s。！？.!?]*$/iu
const VOICE_CONSENT_KEY = 'deepcook-voice-consent'
type VoiceConsent = 'unknown' | 'enabled' | 'declined'
function readVoiceConsent(): VoiceConsent {
  try { const value = localStorage.getItem(VOICE_CONSENT_KEY); return value === 'enabled' || value === 'declined' ? value : 'unknown' } catch { return 'unknown' }
}

function Microphone() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><rect x="9" y="2" width="6" height="13" rx="3" /><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8" /></svg>
}

function Expand({ expanded }: { expanded: boolean }) {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={expanded ? 'm4 4 5 5M5 9h4V5m11 15-5-5m4 0h-4v4' : 'm9 15-5 5m0-5v5h5m6-11 5-5m-5 0h5v5'} />
  </svg>
}

function CloseIcon() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
}

function ShareOption({ checked, onChange, label }: { checked: boolean; onChange: (checked: boolean) => void; label: string }) {
  return <label className="k-ai-share-option">
    <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
    <span className="k-ai-share-option__check" aria-hidden="true">
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="m3.5 8 3 3 6-6" /></svg>
    </span>
    {label}
  </label>
}

function recipeChanges() {
  const locations = new Map<Element, HTMLElement>()
  for (const mark of document.querySelectorAll<HTMLElement>('#kitchen-main [data-ai-change]')) {
    const location = mark.closest('li') ?? mark
    if (!locations.has(location)) locations.set(location, mark)
  }
  return [...locations.values()]
}

export function AiAssistant({ recipe, stepId, returnTo, reading, revisionControl, readerNavigation, onPageRevision }: {
  recipe?: Recipe; stepId?: string; returnTo: string; reading: boolean
  revisionControl: Ref<RevisionControl>
  readerNavigation: { readonly current: ReaderNavigation | null }
  onPageRevision: (revision: PageRevision | undefined) => void
}) {
  const { interactive, account, user, catalog, go, commit, ready, refreshUser, setFavorite } = useKitchen()
  const accountId = account.expired ? undefined : account.account?.id
  const [consent, setConsent] = useState<VoiceConsent>(readVoiceConsent)
  const wakeAttempted = useRef(false)
  const [mode, setMode] = useState<AssistantMode>('floating')
  const [input, setInput] = useState('')
  const [turns, setTurns] = useState<Turn[]>([])
  const [busy, setBusy] = useState(false)
  const [writingFavorite, setWritingFavorite] = useState(false)
  const [error, setError] = useState('')
  const [needsLogin, setNeedsLogin] = useState(false)
  const [partialReply, setPartialReply] = useState('')
  const [shareRecipe, setShareRecipe] = useState(true)
  const [shareConstraints, setShareConstraints] = useState(true)
  const [revisionTarget, setRevisionTarget] = useState<RevisionTarget>()
  const [saving, setSaving] = useState<number>()
  const [voiceBubble, setVoiceBubble] = useState<string | null>(null)
  const [selectedPreview, setSelectedPreview] = useState<number>()
  const [changePosition, setChangePosition] = useState({ index: 0, count: 0 })
  const counter = useRef(0)
  const active = useRef<AbortController | null>(null)
  const index = useMemo(() => kitchenIndex([...catalog, ...user.recipes]), [catalog, user.recipes])
  const savingRevision = useRef<number | null>(null)
  const wholeContinuation = useRef<{ question: string; target: RevisionTarget } | null>(null)
  const history = useRef<{ context: string; messages: AiMessage[] }>({ context: '', messages: [] })
  const panel = useRef<HTMLElement>(null)
  const composer = useRef<HTMLFormElement>(null)
  const measurePanel = useRef<(() => void) | null>(null)
  const log = useRef<HTMLDivElement>(null)
  const transcript = useRef<HTMLDivElement>(null)
  const followReply = useRef(true)
  const revealPreview = useRef<number | null>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const launcher = useRef<HTMLButtonElement>(null)
  const returnFocusToLauncher = useRef(false)
  const inputRef = useRef(input)
  const dictationBase = useRef('')
  const keepVoiceDraft = useRef(false)
  const wakeSession = useRef(false)
  const voiceText = useRef<HTMLSpanElement>(null)
  const open = mode === 'conversation'
  const withDictation = (text: string) =>
    [dictationBase.current, text].filter(Boolean).join(' ').slice(0, QUESTION_LIMIT)
  useLayoutEffect(() => { inputRef.current = input }, [input])
  const voice = useBrowserVoice({
    onBegin: (fromWake) => {
      wakeSession.current = fromWake
      keepVoiceDraft.current = open
      dictationBase.current = fromWake && !open ? '' : inputRef.current
    },
    onWake: () => {
      if (!open) { setMode('floating'); setVoiceBubble('') }
    },
    onTranscript: (text) => {
      if (open) keepVoiceDraft.current = true
      if (wakeSession.current && !keepVoiceDraft.current) setVoiceBubble(text.slice(0, QUESTION_LIMIT))
      else setInput(withDictation(text))
    },
    onFinish: (text, fromWake) => {
      const draft = fromWake && !keepVoiceDraft.current ? undefined : dictationBase.current
      if (closeByCommand(text, draft)) return
      if (fromWake) setVoiceBubble(null)
      if (!text) return
      const question = withDictation(text)
      if (open || keepVoiceDraft.current) { setInput(question); return }
      if (!send(question, true, fromWake)) {
        setInput(question)
        setVoiceBubble(null)
        setMode('capsule')
      }
    },
  })
  const listening = voice.dictating
  const latestTurn = turns.at(-1)
  const latestId = latestTurn?.id
  const lastChoices = turns.findLast((turn) => turn.choices !== undefined)?.choices?.map(({ id }) => id) ?? []
  const toolRecipeId = recipe?.id ?? turns.findLast((turn) => turn.detail || turn.choices !== undefined)?.detail?.id
  const revisingRecipe = latestTurn?.revision?.original
  const floating = voiceBubble === null && mode === 'floating'
  const composerVisible = voiceBubble === null && !floating
  const position = useAssistantPosition(floating)
  const microphoneLabel = listening ? (open || keepVoiceDraft.current ? '结束语音输入' : '结束语音并发送') : '语音输入'

  const chooseVoice = (enabled: boolean) => {
    const choice = enabled ? 'enabled' : 'declined'
    try { localStorage.setItem(VOICE_CONSENT_KEY, choice) } catch { /* The choice still applies for this visit. */ }
    setConsent(choice)
    wakeAttempted.current = true
    if (enabled) voice.enableWake()
    else voice.disableWake()
  }
  const changeWake = () => chooseVoice(!voice.wakeEnabled)
  const { enableWake } = voice
  useEffect(() => {
    if (!interactive || consent !== 'enabled' || wakeAttempted.current) return
    wakeAttempted.current = true
    enableWake()
  }, [interactive, consent, enableWake])

  useLayoutEffect(() => {
    if (mode === 'capsule' && voiceBubble === null) field.current?.focus({ preventScroll: true })
  }, [mode, voiceBubble])

  useLayoutEffect(() => {
    if (!floating || !returnFocusToLauncher.current) return
    returnFocusToLauncher.current = false
    launcher.current?.focus({ preventScroll: true })
  }, [floating])

  useLayoutEffect(() => {
    const text = voiceText.current
    if (text) text.scrollLeft = text.scrollWidth
  }, [voiceBubble])

  useEffect(() => () => {
    const controller = active.current
    active.current = null
    controller?.abort()
  }, [])
  useLayoutEffect(() => {
    const scroller = log.current
    followReply.current = true
    if (open && scroller) scroller.scrollTop = scroller.scrollHeight
  }, [latestId, open])
  const sendContext = recipe && shareRecipe ? recipeForAi(recipe, stepId) : undefined
  const availableConstraints = constraintsForAi(effectiveFoodProfile(user))
  const sharedConstraints = shareConstraints && availableConstraints ? availableConstraints : undefined
  const signIn = () => go(accountPagePath('login', returnTo))
  const currentStep = reading ? recipe?.steps.find((step) => step.id === stepId)?.id ?? recipe?.steps[0]?.id : undefined
  const activeRevision = revisionTarget?.original.id === recipe?.id && revisionTarget?.stepId === currentStep ? revisionTarget : undefined
  const previewsHere = turns.filter((turn) => turn.review?.type === 'preview' && !previewStatus(turn, user.recipes)
    && turn.revision?.original.id === recipe?.id && turn.revision?.stepId === currentStep)
  const shownPreview = previewsHere.find(({ id }) => id === selectedPreview) ?? previewsHere.at(-1)
  const shownProposal = shownPreview?.review?.type === 'preview' ? shownPreview.review.proposal : undefined
  const shownStep = shownPreview?.revision?.stepId
  const recipeContextVisible = open && Boolean(revisingRecipe)
  const noticesVisible = composerVisible && Boolean(error || voice.error)
  const reviewVisible = mode === 'review' && Boolean(shownProposal)

  useLayoutEffect(() => {
    const shell = panel.current
    const form = composer.current
    const scroller = log.current
    const content = transcript.current
    if (!shell || !form || !scroller || !content) return
    const rows = shell.querySelectorAll<HTMLElement>(':scope > .k-ai-capsule-row.is-visible > div > *')
    // Measure the contents at their final width, independently of the shell's current size.
    const parts = [form, ...rows]
    if (open) parts.push(content)
    let frame = 0
    const resize = () => {
      const height = `${parts.reduce((total, part) => total + part.getBoundingClientRect().height, 0)}px`
      if (shell.style.getPropertyValue('--ai-content-height') !== height) shell.style.setProperty('--ai-content-height', height)
      if (open && followReply.current) scroller.scrollTop = scroller.scrollHeight
    }
    measurePanel.current = resize
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(resize)
    })
    for (const part of parts) observer.observe(part)
    if (open) observer.observe(scroller)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
      measurePanel.current = null
    }
  }, [open, recipeContextVisible, noticesVisible, reviewVisible])
  useLayoutEffect(() => { measurePanel.current?.() }, [
    open, input, turns, partialReply, busy, recipeContextVisible, noticesVisible, reviewVisible,
  ])

  useLayoutEffect(() => {
    onPageRevision(shownProposal ? { proposal: shownProposal, stepId: shownStep } : undefined)
    return () => onPageRevision(undefined)
  }, [onPageRevision, shownProposal, shownStep])

  useEffect(() => {
    if (revealPreview.current === null || revealPreview.current !== shownPreview?.id) return
    const frame = requestAnimationFrame(() => {
      if (visitChange(0, true)) revealPreview.current = null
    })
    return () => cancelAnimationFrame(frame)
  }, [shownPreview?.id, mode])

  function visitChange(index: number, focus = false) {
    const changes = recipeChanges()
    const change = changes[index]
    if (!change) return false
    setChangePosition({ index, count: changes.length })
    change.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
    if (focus) change.focus({ preventScroll: true })
    return true
  }

  function updateTurn(id: number, update: (turn: Turn) => Turn) {
    setTurns((current) => current.map((turn) => turn.id === id ? update(turn) : turn))
  }

  function beginTurn(question: string, fromVoice: boolean, fromWake: boolean, revision?: RevisionTarget) {
    if (!fromVoice) voice.stopDictation()
    const controller = new AbortController()
    active.current = controller
    setError('')
    setNeedsLogin(false)
    setPartialReply('')
    const id = ++counter.current
    if (!open || fromWake) {
      setMode('conversation')
      if (!fromWake) requestAnimationFrame(() => log.current?.focus({ preventScroll: true }))
    }
    setTurns((current) => [...current, { id, question, revision }].slice(-20))
    if (!fromWake) setInput('')
    setBusy(true)
    return { id, controller }
  }

  function sendKitchen(question: string, intent: KitchenIntent, fromVoice: boolean, fromWake: boolean) {
    const personal = intent.type === 'favorite' || intent.type === 'favorites'
    if (personal && !accountId) {
      setError(endpoint ? '登录后即可在小厨里查看或修改收藏。' : '当前没有配置账号同步服务。')
      setNeedsLogin(Boolean(endpoint))
      return false
    }
    const { id, controller } = beginTurn(question, fromVoice, fromWake)
    const finish = (result: Partial<Turn>) => {
      if (active.current === controller && !controller.signal.aborted) {
        updateTurn(id, (turn) => ({ ...turn, ...result }))
      }
    }
    const run = async () => {
      if (intent.type === 'favorite' || intent.type === 'details') {
        const dish = resolveKitchenRecipe(index, intent.target, toolRecipeId, lastChoices)
        if (!dish) {
          finish({ reply: '你指的是哪道菜？可以告诉我完整菜名，或说「第二道」这样的编号。' })
          return
        }
        if (intent.type === 'details') {
          finish({ reply: kitchenRecipeDetails(dish), detail: { id: dish.id, title: dish.title } })
          return
        }
        if (!ready) throw new Error('收藏夹还在同步，请稍等后重试。')
        setWritingFavorite(true)
        const previous = await setFavorite(dish.id, intent.saved)
        const reply = intent.saved
          ? (previous ? `《${dish.title}》已在收藏夹里。` : `已收藏《${dish.title}》。`)
          : (previous ? `已取消收藏《${dish.title}》。` : `《${dish.title}》当前未收藏。`)
        finish({ reply, favoritesLink: true })
        return
      }
      if (!catalog.length) throw new Error('菜谱目录暂不可用，请先回到找菜页重试。')
      const refreshed = intent.type === 'favorites' ? await refreshUser() : undefined
      if (controller.signal.aborted) return
      if (intent.type === 'favorites' && !refreshed) throw new Error('暂时无法读取收藏夹，请重试。')
      const currentUser = refreshed?.data ?? user
      const currentIndex = refreshed ? kitchenIndex([...catalog, ...currentUser.recipes]) : index
      const favoriteIds = intent.type === 'favorites' ? currentUser.favorites.map(({ recipeId }) => recipeId) : undefined
      const profile = shareConstraints && (!accountId || ready || refreshed) ? effectiveFoodProfile(currentUser) : undefined
      const { choices, total, isDietSearch } = searchKitchenRecipes(currentIndex, intent.search, profile, favoriteIds)
      let reply: string
      if (!choices.length) {
        reply = intent.type === 'favorites' ? (favoriteIds?.length ? '收藏夹里没有找到符合条件的菜谱。' : '收藏夹还是空的。')
          : '菜谱库里没有找到符合这些条件的菜。可以换个食材或放宽用时再试。'
      } else if (intent.type === 'favorites') {
        reply = `收藏夹里找到 ${total} 道菜${total > choices.length ? `，先列出 ${choices.length} 道` : ''}。`
      } else {
        reply = `我从菜谱库里挑了 ${choices.length} 道。`
      }
      if (choices.length && isDietSearch) reply += ' 我核对了配料和步骤，挑的是做法较清淡的候选。营养数值为估算，缺项保留为未知。'
      if (refreshed?.cached) reply = `云端暂时不可用，以下是此账号上次同步的收藏。${reply}`
      finish({ reply, choices, favoritesLink: intent.type === 'favorites' })
    }
    void run().catch((failure: unknown) => {
      if (active.current !== controller || controller.signal.aborted) return
      setError(failure instanceof Error ? failure.message : '小厨暂时无法完成这次操作，请重试。')
      setNeedsLogin(failure instanceof RequestError && failure.status === 401)
      setInput((value) => value || question)
    }).finally(() => {
      if (active.current !== controller) return
      active.current = null
      setWritingFavorite(false)
      setBusy(false)
    })
    return true
  }

  function send(text: string, fromVoice = false, fromWake = false, confirmedRevision?: RevisionTarget) {
    const submitted = text.trim()
    if (!fromVoice && closeByCommand(submitted, '')) return true
    if (reading && recipe?.steps.length && !confirmedRevision && readerNavigation.current) {
      const command = /^([上下])一[页步]\s*[。！？.!?]*$/.exec(submitted)
      if (command) {
        if (!fromVoice) voice.stopDictation()
        if (!fromWake) setInput('')
        readerNavigation.current(command[1] === '上' ? -1 : 1)
        return true
      }
    }
    const question = submitted.slice(0, QUESTION_LIMIT)
    if (!question || active.current) return false
    const intent = confirmedRevision ? undefined : kitchenIntent(question)
    if (intent?.type === 'details') {
      if (/(?:查看|看一下|看看|第[一二三四五1-5])/.test(question) || resolveKitchenRecipe(index, intent.target, toolRecipeId, lastChoices)) {
        return sendKitchen(question, intent, fromVoice, fromWake)
      }
    } else if (intent) return sendKitchen(question, intent, fromVoice, fromWake)
    if (!endpoint || !accountId) {
      setError(endpoint ? '登录后即可向小厨提问。' : '当前没有配置小厨的云端服务。')
      setNeedsLogin(Boolean(endpoint))
      return false
    }
    const constraints = sharedConstraints
    const context = JSON.stringify([recipe?.id, Boolean(sendContext), constraints])
    const recent = history.current.context === context ? history.current.messages : []
    const preferred = confirmedRevision ?? (fromWake ? undefined : activeRevision)
    if (preferred && !sendContext) {
      setError('勾选「附带当前菜谱」后，小厨才能生成修改。')
      return false
    }
    const target: RevisionTarget | undefined = preferred ?? (recipe && sendContext ? { base: recipe, original: recipe, stepId: currentStep } : undefined)
    const revision = target ? revisionContext(target.base) : undefined
    const stepIndex = target?.stepId == null ? undefined : target.base.steps.findIndex((step) => step.id === target.stepId)
    if (stepIndex === -1) {
      setError('找不到正在修改的步骤，请重新打开菜谱。')
      return false
    }
    const revisionRequest = revision ? {
      question, history: confirmedRevision ? [] : recent, revision, constraints,
      revisionStep: stepIndex == null ? undefined : stepIndex + 1,
      revisionIntent: preferred ? 'edit' as const : 'auto' as const,
      revisionFormat: 'inline' as const,
    } : undefined
    const canRevise = revisionRequest && revisionRequest.revision.length <= REVISION_LIMIT
      && (revisionRequest.revisionStep ?? 0) <= 200 && fitsAiQuestion(revisionRequest)
    if (preferred && !canRevise) {
      setError('这道菜谱内容太长，小厨无法一次生成完整修改。')
      return false
    }
    const { id, controller } = beginTurn(question, fromVoice, fromWake, confirmedRevision)
    let output = ''
    let legacyPatch = false
    let detectedRevision = Boolean(confirmedRevision)
    const getText = (finished: boolean) => {
      if (legacyPatch) return ''
      if (!canRevise) return output
      const { before, after } = readRevisionReply(output, finished)
      return [before, after].filter(Boolean).join('\n\n')
    }
    const timeout = window.setTimeout(() => controller.abort('timeout'), 46000)
    const body = canRevise ? revisionRequest : { question, history: recent, recipe: sendContext, constraints }
    void askAi(accountId, body, controller.signal, (chunk, mode) => {
      if (active.current !== controller) return
      legacyPatch = mode === 'revision'
      output += chunk
      if (target && !detectedRevision) {
        const draft = canRevise && !legacyPatch ? readRevisionReply(output) : undefined
        if (legacyPatch || draft?.incomplete || draft?.revision !== undefined) {
          detectedRevision = true
          updateTurn(id, (turn) => ({ ...turn, revision: target }))
        }
      }
      setPartialReply(getText(false))
    }).then(({ truncated, mode, requestId }) => {
      if (active.current !== controller) return
      const inline = canRevise && mode === 'reply' ? readRevisionReply(output, true) : undefined
      const proposedPatch = mode === 'revision' ? output : inline?.revision
      if (target && (proposedPatch !== undefined || inline?.incomplete)) {
        let review: Review
        try {
          if (truncated || proposedPatch === undefined) throw new Error('这次修改没有生成完整，请缩小范围后重试。')
          review = stepIndex == null
            ? { type: 'preview', proposal: parseRecipeRevision(target.base, proposedPatch, target.original) }
            : parseStepRevision(target.base, stepIndex, proposedPatch, target.original)
        } catch (failure) {
          throw new RequestError(withAiRequestId(failure instanceof Error ? failure.message : '小厨这次没有生成完整的修改。', requestId), 502)
        }
        updateTurn(id, (turn) => ({ ...turn, revision: target, review, reply: inline?.before?.trim() ?? '', afterRevision: inline?.after?.trim() }))
        if (review.type === 'preview' && target.replaces !== undefined) {
          updateTurn(target.replaces, (turn) => turn.review?.type === 'preview' && !turn.review.status
            ? { ...turn, review: { ...turn.review, status: 'replaced' } } : turn)
        }
        if (review.type === 'preview') {
          setSelectedPreview(id)
          setRevisionTarget(undefined)
        }
        return
      }
      const reply = getText(true)
      updateTurn(id, (turn) => ({ ...turn, reply }))
      const turn: AiMessage[] = [{ role: 'user', content: question }, { role: 'assistant', content: reply }]
      history.current = { context, messages: [...recent, ...turn].slice(-4) }
      if (truncated) setError('这条回复达到长度上限，可以继续追问。')
    }).catch((failure: unknown) => {
      if (active.current !== controller) return
      const reply = getText(true)
      if (reply.trim()) updateTurn(id, (turn) => ({ ...turn, reply }))
      if (!controller.signal.aborted || controller.signal.reason === 'timeout') {
        const message = controller.signal.aborted
          ? '小厨回复超时，请重试。'
          : failure instanceof RequestError ? failure.message : '小厨的回复中断了，可以重新发送。'
        setError(message)
        setNeedsLogin(failure instanceof RequestError && failure.status === 401)
        setInput((value) => value || question)
      }
    }).finally(() => {
      window.clearTimeout(timeout)
      if (active.current !== controller) return
      active.current = null
      setPartialReply('')
      setBusy(false)
    })
    return true
  }
  useEffect(() => {
    const next = wholeContinuation.current
    if (!next || reading || recipe?.id !== next.target.original.id) return
    wholeContinuation.current = null
    setRevisionTarget(next.target)
    if (!send(next.question, false, false, next.target)) setInput(next.question)
  })
  const clear = () => {
    if (savingRevision.current !== null || writingFavorite) return
    voice.stopDictation()
    const controller = active.current
    active.current = null
    controller?.abort()
    history.current = { context: '', messages: [] }
    revealPreview.current = null
    wholeContinuation.current = null
    setTurns([])
    setPartialReply('')
    setError('')
    setNeedsLogin(false)
    setBusy(false)
    field.current?.focus({ preventScroll: true })
  }
  const collapseConversation = () => {
    voice.stopDictation()
    setMode('capsule')
  }
  const openConversation = () => {
    if (voiceBubble !== null) {
      keepVoiceDraft.current = true
      dictationBase.current = inputRef.current
      setInput(withDictation(voiceBubble))
    }
    setVoiceBubble(null)
    setMode('conversation')
    requestAnimationFrame(() => field.current?.focus({ preventScroll: true }))
  }
  function beginRevision(base: Recipe, step?: string) {
    setRevisionTarget({ base, original: base, stepId: step })
    setError('')
    setNeedsLogin(false)
    openConversation()
  }
  useImperativeHandle(revisionControl, () => beginRevision)

  function setPreviewStatus(id: number, status: 'saved' | 'discarded') {
    updateTurn(id, (turn) => turn.review?.type === 'preview'
      ? { ...turn, review: { ...turn.review, status } } : turn)
  }

  async function saveRevision(id: number, revision: RecipeRevision) {
    if (!accountId || !ready || savingRevision.current !== null) return
    savingRevision.current = id
    setSaving(id)
    setError('')
    try {
      await commit((data) => data.recipes.some((item) => item.id === revision.recipe.id)
        ? data : { ...data, recipes: [...data.recipes, revision.recipe] })
      setPreviewStatus(id, 'saved')
      setMode((current) => current === 'review' ? 'capsule' : current)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : '保存失败，请重试。')
    } finally {
      savingRevision.current = null
      setSaving(undefined)
    }
  }

  function editRevision(revision: RecipeRevision) {
    try {
      stageRecipeDraft(revision.recipe)
      setMode('floating')
      go(`/edit/${encodeURIComponent(revision.recipe.id)}`)
    } catch {
      setError('浏览器无法保存编辑草稿，请先检查存储设置。')
    }
  }

  function refineRevision(turn: Turn, proposal: RecipeRevision) {
    const target = turn.revision
    if (!target) return
    setRevisionTarget({ ...target, base: proposal.recipe, replaces: turn.id })
    setError('')
    const anchor = encodeURIComponent(target.original.id)
    if (target.stepId && (recipe?.id !== target.original.id || currentStep !== target.stepId))
      go(`/read/${anchor}/${encodeURIComponent(target.stepId)}`)
    if (!target.stepId && (reading || recipe?.id !== target.original.id))
      go(`/recipe/${anchor}`)
    field.current?.focus({ preventScroll: true })
  }

  function chooseWhole(turn: Turn, decision: 'yes' | 'no') {
    if (turn.review?.type !== 'whole' || turn.review.decision || !turn.revision || active.current) return
    const review = { ...turn.review, decision }
    const reply = decision === 'no' ? [turn.reply, review.suggestion].filter(Boolean).join('\n\n') : turn.reply
    updateTurn(turn.id, (current) => ({ ...current, review, reply }))
    if (decision === 'no') {
      setRevisionTarget(undefined)
      const context = JSON.stringify([recipe?.id, Boolean(sendContext), sharedConstraints])
      const recent = history.current.context === context ? history.current.messages : []
      const advice: AiMessage[] = [{ role: 'user', content: turn.question }, { role: 'assistant', content: [reply, turn.afterRevision].filter(Boolean).join('\n\n') }]
      history.current = { context, messages: [...recent, ...advice].slice(-4) }
    } else {
      wholeContinuation.current = { question: turn.question, target: { ...turn.revision, stepId: undefined } }
      go(`/recipe/${encodeURIComponent(turn.revision.original.id)}`)
    }
  }
  function showPreview(turn: Turn) {
    if (!turn.revision) return
    const { original, stepId: revisionStep } = turn.revision
    revealPreview.current = turn.id
    setSelectedPreview(turn.id)
    voice.stopDictation()
    setChangePosition({ index: 0, count: 0 })
    setMode('review')
    const id = encodeURIComponent(original.id)
    if (original.id !== recipe?.id || revisionStep !== currentStep) {
      go(revisionStep ? `/read/${id}/${encodeURIComponent(revisionStep)}` : `/recipe/${id}`)
    }
  }

  const closeAssistant = () => {
    voice.stopDictation()
    returnFocusToLauncher.current = true
    setVoiceBubble(null)
    setMode('floating')
  }
  function closeByCommand(text: string, draft?: string) {
    if (!closeCommand.test(text.trim())) return false
    if (draft !== undefined) setInput(draft)
    closeAssistant()
    return true
  }
  const errorNote = error && <div className="k-ai-voice-error" role="status">
    {error}{needsLogin && <button type="button" className="k-ai-login" onClick={signIn}>去登录</button>}
  </div>
  const localVoiceAction = voice.offerLocal && <button type="button" className="k-ai-login" disabled={listening || busy}
    onClick={() => voice.useLocalVoice(consent === 'enabled' || voice.wakeEnabled)}>使用本机语音（首次约 42 MB）</button>
  const nativeVoiceAction = voice.localCapture && voice.nativeSupported && <button type="button" className="k-ai-login"
    disabled={listening} onClick={voice.useNativeVoice}>切回系统语音</button>
  const voiceError = voice.error && <div className="k-ai-voice-error" role="status">
    {voice.error}{consent === 'enabled' && !voice.wakeEnabled && <button type="button" className="k-ai-login" onClick={() => chooseVoice(true)}>重新开启语音唤醒</button>}
    {localVoiceAction}{!open && nativeVoiceAction}
  </div>
  const stop = () => active.current?.abort()
  const controlsDisabled = busy || saving !== undefined

  return <>
    {interactive && voice.nativeSupported && consent === 'unknown' && <Modal title="开启语音唤醒" className="k-ai-consent" onClose={() => chooseVoice(false)}>
      <p>允许使用麦克风后，说「小厨小厨」即可唤出小厨，边看菜谱边提问。</p>
      <p>仅在网页前台收听，可随时关闭。语音由浏览器识别，可能使用其在线服务。展开对话时，语音会留在输入框。通过悬浮球唤醒时，说完的问题会自动发送给小厨。</p>
      <div className="k-modal-actions"><button type="button" className="btn btn--ghost" onClick={() => chooseVoice(false)}>暂不开启</button><button type="button" className="btn" onClick={() => chooseVoice(true)}>授权麦克风并开启</button></div>
    </Modal>}
    <div className={`k-ai-dock${floating ? ' is-floating' : ''}`} ref={position.dock} data-side={position.side}>
      {floating && voice.state === 'loading' && <span className="k-ai-loading-voice" role="status">正在准备本机语音…</span>}
      <section
        id="ai-assistant-panel"
        ref={panel}
        className={`k-ai-capsule${open ? ' is-open' : ''}${floating ? ' is-floating' : ''}${voiceBubble !== null ? ' is-voice' : ''}`}
        style={voiceBubble ? { '--voice-width': `${Math.min(480, 92 + voiceBubble.length * 13)}px` } as CSSProperties : undefined}
        role={open ? 'dialog' : undefined}
        aria-label={open ? 'AI 小厨' : undefined}
        aria-modal={open ? false : undefined}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || floating) return
          event.preventDefault()
          if (open) collapseConversation()
          else closeAssistant()
        }}
      >
        <button ref={launcher} type="button" className="k-ai-launcher" aria-label="打开 AI 小厨" title="打开小厨或拖动悬浮球" aria-controls="ai-assistant-panel" aria-expanded={!floating}
          inert={!floating} aria-hidden={!floating || undefined} {...position.dragHandlers} onClick={() => {
            if (position.allowLauncherClick()) setMode('capsule')
          }}>
          <span className="k-ai-launcher__mark"><BrandMark variant="monochrome" /></span>
        </button>
        <button type="button" className="k-ai-drag-grip" aria-label="移动小厨对话框" title="拖动小厨对话框" inert={!composerVisible} aria-hidden={!composerVisible || undefined} {...position.dragHandlers} />
        <div className="k-ai-log" ref={log} tabIndex={open ? 0 : -1} data-lenis-prevent
          role={open ? 'log' : undefined} aria-label={open ? 'AI 对话记录' : undefined} inert={!open} aria-hidden={!open || undefined}
          onScroll={(event) => {
            const { scrollHeight, scrollTop, clientHeight } = event.currentTarget
            followReply.current = scrollHeight - scrollTop - clientHeight < 24
          }}
        >
          <div ref={transcript} className="k-ai-transcript">
            <header className="k-ai-context">
              <div className="k-ai-toolbar">
                <button type="button" className="k-ai-wake-switch" disabled={!voice.supported} aria-label="语音唤醒" aria-pressed={voice.wakeEnabled} title="说「小厨小厨」即可唤醒" onClick={changeWake}>
                  <span className="k-ai-switch" aria-hidden="true" />语音唤醒
                </button>
                <button type="button" onClick={clear} disabled={!turns.length || saving !== undefined || writingFavorite}>
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2.5 4.5h11M6 4.5v-2h4v2M4 4.5l.6 9h6.8l.6-9M6.5 7v4m3-4v4" /></svg>
                  清空对话
                </button>
              </div>
              {!voice.supported && <small className="k-ai-no-voice">当前浏览器不支持系统语音。{voice.offerLocal ? <> {localVoiceAction}</> : '请使用文字输入。'}</small>}
              {nativeVoiceAction && <small className="k-ai-no-voice">{nativeVoiceAction}</small>}
              {(recipe || availableConstraints) && <fieldset className="k-ai-sharing" disabled={busy}>
                {recipe && <ShareOption checked={shareRecipe} onChange={setShareRecipe} label="附带当前菜谱" />}
                {availableConstraints && <ShareOption checked={shareConstraints} onChange={setShareConstraints} label="附带我的饮食偏好或限制" />}
              </fieldset>}
            </header>
            {!turns.length && <div className="k-ai-welcome">
              {activeRevision ? <p>告诉小厨想改哪里。</p> : <div className="k-ai-suggestions">
                {(sendContext ? recipeSuggestions : generalSuggestions).map((text) => <button type="button" key={text} onClick={() => send(text)}>{text}</button>)}
              </div>}
            </div>}
            {turns.map((turn) => {
              const generating = turn.id === latestId && busy
              const reply = turn.reply ?? (generating ? partialReply : '')
              const review = turn.review
              const status = previewStatus(turn, user.recipes)
              return <section className="k-ai-turn" key={turn.id}>
                <article className="k-ai-message is-user"><span className="sr-only">你</span><p>{turn.question}</p></article>
                {reply ? <article className="k-ai-message is-assistant" aria-busy={generating || undefined}><span className="k-ai-message__name">小厨</span><p>{reply}</p></article>
                  : generating && !review && <div className="k-ai-typing" role="status"><i aria-hidden="true" />小厨思考中</div>}
                {Boolean(turn.choices?.length) && <ol className="k-ai-recipes" aria-label="菜谱结果">
                  {turn.choices?.map(({ id, title, summary }, index) => <li key={id}>
                    <button type="button" onClick={() => go(`/recipe/${encodeURIComponent(id)}`)}>
                      <span>{index + 1}. {title}</span>
                      {summary && <small>{summary}</small>}
                    </button>
                  </li>)}
                </ol>}
                {(turn.detail || turn.favoritesLink) && <div className="k-ai-result-actions">
                  {turn.detail && <button type="button" onClick={() => go(`/recipe/${encodeURIComponent(turn.detail!.id)}`)}>打开菜谱详情</button>}
                  {turn.favoritesLink && <button type="button" onClick={() => go('/favorites')}>查看收藏夹</button>}
                </div>}
                {review?.type === 'whole' && !review.decision && <section className="k-ai-revision__prompt" aria-label="确认修改整道菜谱">
                  <p>退出分步阅读，修改整道菜谱吗？</p>
                  <div className="k-ai-revision__actions">
                    <button type="button" disabled={controlsDisabled} onClick={() => chooseWhole(turn, 'yes')}>退出阅读并修改</button>
                    <button type="button" disabled={controlsDisabled} onClick={() => chooseWhole(turn, 'no')}>留在阅读，给我建议</button>
                  </div>
                </section>}
                {review?.type === 'preview' && !status && <section className="k-ai-revision__prompt" aria-label="确认保存菜谱修改">
                  <p>要保存这次修改吗？</p>
                  <div className="k-ai-revision__actions">
                    <button type="button" disabled={saving !== undefined} onClick={() => showPreview(turn)}>查看修改</button>
                    <button type="button" disabled={controlsDisabled || !ready} onClick={() => void saveRevision(turn.id, review.proposal)}>{saving === turn.id ? '保存中…' : '保存菜谱'}</button>
                    <button type="button" disabled={controlsDisabled || !ready} onClick={() => editRevision(review.proposal)}>手动编辑</button>
                    <button type="button" disabled={controlsDisabled} onClick={() => refineRevision(turn, review.proposal)}>继续让小厨修改</button>
                    <button type="button" disabled={controlsDisabled} onClick={() => setPreviewStatus(turn.id, 'discarded')}>放弃</button>
                  </div>
                </section>}
                {review?.type === 'preview' && status === 'saved' && <div className="k-ai-revision__prompt" role="status">
                  <p>已保存到「我的菜谱」。</p>
                  <div className="k-ai-revision__actions"><button type="button" onClick={() => go(`/recipe/${encodeURIComponent(review.proposal.recipe.id)}`)}>查看菜谱</button></div>
                </div>}
                {status === 'discarded' && <p className="k-ai-revision__note">已放弃这次修改。</p>}
                {status === 'replaced' && <p className="k-ai-revision__note">已有新版修改。</p>}
                {turn.afterRevision && <article className="k-ai-message is-assistant"><p>{turn.afterRevision}</p></article>}
              </section>
            })}
          </div>
        </div>
        {revisingRecipe && <div className={`k-ai-capsule-row${recipeContextVisible ? ' is-visible' : ''}`} inert={!recipeContextVisible} aria-hidden={!recipeContextVisible || undefined}>
          <div><p className="k-ai-recipe-context">正在翻阅「{revisingRecipe.title}」</p></div>
        </div>}
        {(errorNote || voiceError) && <div className={`k-ai-capsule-row${noticesVisible ? ' is-visible' : ''}`} inert={!noticesVisible} aria-hidden={!noticesVisible || undefined}>
          <div><div className="k-ai-capsule__notices">{errorNote}{voiceError}</div></div>
        </div>}
        {shownPreview && shownProposal && <div className={`k-ai-capsule-row${reviewVisible ? ' is-visible' : ''}`} inert={!reviewVisible} aria-hidden={!reviewVisible || undefined}>
          <div>
            <div className="k-ai-review-actions" role="group" aria-label="查看菜谱修改">
              <div className="k-ai-review-nav">
                <button type="button" disabled={changePosition.index === 0} onClick={() => visitChange(changePosition.index - 1)}>
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m10 4-4 4 4 4" /></svg>
                  上一处修改
                </button>
                <button type="button" disabled={changePosition.index + 1 >= changePosition.count} onClick={() => visitChange(changePosition.index + 1)}>
                  下一处修改
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 4 4 4-4 4" /></svg>
                </button>
              </div>
              <button type="button" className="k-ai-review-save" disabled={controlsDisabled || !ready} onClick={() => void saveRevision(shownPreview.id, shownProposal)}>
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m3.5 8 3 3 6-6" /></svg>
                {saving === shownPreview.id ? '保存中…' : '保存菜谱'}
              </button>
              <button type="button" className="k-ai-review-discard" disabled={controlsDisabled} onClick={() => { setPreviewStatus(shownPreview.id, 'discarded'); setMode('capsule') }}>放弃</button>
            </div>
          </div>
        </div>}
        <form ref={composer} id="ai-quick-input" className="k-ai-quick" aria-label="小厨胶囊输入框" inert={!composerVisible} aria-hidden={!composerVisible || undefined} onSubmit={(event) => { event.preventDefault(); send(input) }}>
          <button type="button" className="k-ai-quick__history" aria-label={open ? '缩回胶囊' : '查看完整对话'}
            title={open ? '缩回胶囊' : '展开对话'} aria-expanded={open}
            onClick={open ? collapseConversation : openConversation}><Expand expanded={open} /></button>
          <textarea ref={field} rows={1} aria-label="向 AI 小厨提问" maxLength={QUESTION_LIMIT} value={input}
            placeholder={listening ? (voice.state === 'loading' ? '正在准备本机语音…' : voice.state === 'starting' ? '正在连接麦克风…' : '正在听你说…') : activeRevision ? '想怎么改？' : '问问小厨…'}
            onChange={(event) => { if (listening) voice.stopDictation(); setInput(event.target.value) }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(input) }
            }}
          />
          <div className="k-ai-quick__actions">
            {busy ? <button type="button" className="k-ai-quick__send" disabled={writingFavorite} aria-label={writingFavorite ? '正在同步收藏' : '停止回复'} title={writingFavorite ? '正在同步收藏' : '停止回复'} onClick={stop}><span aria-hidden="true">■</span></button> :
              <button type="submit" className="k-ai-quick__send" disabled={!input.trim()} aria-label="发送消息" title="发送消息"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5m-6 6 6-6 6 6" /></svg></button>}
            <button type="button" className={`k-ai-quick__mic${listening ? ' is-listening' : ''}`} disabled={!voice.supported || (busy && !listening)} aria-label={microphoneLabel} aria-pressed={listening} title={voice.supported ? microphoneLabel : '当前浏览器不支持语音输入'} onClick={() => listening ? voice.finishDictation() : voice.dictate()}>
              {listening ? <CloseIcon /> : <Microphone />}
            </button>
            <button type="button" className="k-ai-quick__close" aria-label="关闭小厨" title="关闭小厨" onClick={closeAssistant}><CloseIcon /></button>
          </div>
        </form>
        {voiceBubble !== null && <div className="k-ai-orb-row">
          <span className="sr-only" role="status">{voiceBubble ? '正在听 · 说完自动发送' : '小厨在听，说吧'}</span>
          <button type="button" className={`k-ai-orb is-listening${voiceBubble ? ' has-text' : ''}`} aria-label="打开 AI 小厨对话" onClick={openConversation}>
            <span className="k-ai-orb__wave" aria-hidden="true"><i /><i /><i /></span><span ref={voiceText} className="k-ai-orb__text" aria-live="polite">{voiceBubble}</span>
          </button>
          <button type="button" className="k-ai-orb-cancel" aria-label="取消语音对话" onClick={closeAssistant}><CloseIcon /></button>
        </div>}
      </section>
    </div>
    {floating && voiceError && <div className="k-ai-floating-error">{voiceError}</div>}
  </>
}
