import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { BrandMark } from '../components/BrandMark'
import type { Recipe } from './types'
import { useBrowserVoice } from './useBrowserVoice'
import { useKitchen } from './context'
import { Modal } from './ui'
import { endpoint, RequestError } from './api'
import { accountPagePath } from './account-routes'
import { askAi, constraintsForAi, QUESTION_LIMIT, recipeForAi, type AiMessage } from './ai-api'
import { isMine } from './domain'

type Turn = { id: number; question: string; reply?: string }
type SentMotion = { id: number; origin: DOMRect; opening: boolean }
type VoiceBubble = { phase: 'listening' | 'thinking' | 'reply'; text: string }
const recipeSuggestions = ['这道菜缺了材料怎么办？', '帮我解释一下做法', '我想修改这道菜的做法']
const generalSuggestions = ['一人份的晚饭怎么搭配？', '没有料酒可以用什么代替？']
const VOICE_CONSENT_KEY = 'deepcook-voice-consent'
type VoiceConsent = 'unknown' | 'enabled' | 'declined'
function readVoiceConsent(): VoiceConsent {
  try { const value = localStorage.getItem(VOICE_CONSENT_KEY); return value === 'enabled' || value === 'declined' ? value : 'unknown' } catch { return 'unknown' }
}

function Microphone() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><rect x="9" y="2" width="6" height="13" rx="3" /><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8" /></svg>
}

export function AiAssistant({ recipe, stepId, returnTo }: { recipe?: Recipe; stepId?: string; returnTo: string }) {
  const { interactive, account, user, go } = useKitchen()
  const accountId = account.expired ? undefined : account.account?.id
  const privateRecipe = recipe && (isMine(recipe) || user.recipes.some(({ id }) => id === recipe.id))
  const [consent, setConsent] = useState<VoiceConsent>(readVoiceConsent)
  const wakeAttempted = useRef(false)
  const [open, setOpen] = useState(false)
  const [quickOpen, setQuickOpen] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [openingFromInput, setOpeningFromInput] = useState(false)
  const [input, setInput] = useState('')
  const [turns, setTurns] = useState<Turn[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [needsLogin, setNeedsLogin] = useState(false)
  const [partialReply, setPartialReply] = useState('')
  const [sharedRecipe, setSharedRecipe] = useState('')
  const [shareConstraints, setShareConstraints] = useState(false)
  const [voiceBubble, setVoiceBubble] = useState<VoiceBubble | null>(null)
  const counter = useRef(0)
  const active = useRef<AbortController | null>(null)
  const history = useRef<{ context: string; messages: AiMessage[] }>({ context: '', messages: [] })
  const log = useRef<HTMLDivElement>(null)
  const currentTurn = useRef<HTMLElement>(null)
  const sentMotion = useRef<SentMotion | null>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const quickField = useRef<HTMLInputElement>(null)
  const launcher = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLElement>(null)
  const inputRef = useRef(input)
  const dictationBase = useRef('')
  const wakeSession = useRef(false)
  const voiceText = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => { inputRef.current = input }, [input])
  const voice = useBrowserVoice({
    onBegin: (fromWake) => {
      wakeSession.current = fromWake
      dictationBase.current = fromWake ? '' : inputRef.current
    },
    onWake: () => { setOpen(false); setQuickOpen(false); setExpanded(false); setVoiceBubble({ phase: 'listening', text: '' }) },
    onTranscript: (text) => {
      if (wakeSession.current) setVoiceBubble({ phase: 'listening', text: text.slice(0, 1000) })
      else setInput((dictationBase.current + (dictationBase.current && text ? ' ' : '') + text).slice(0, 1000))
    },
    onFinish: (text, fromWake) => {
      if (!text) { if (fromWake) setVoiceBubble(null); return }
      const question = (dictationBase.current + (dictationBase.current ? ' ' : '') + text).slice(0, 1000)
      if (fromWake) setVoiceBubble({ phase: 'thinking', text: '小厨正在想…' })
      if (!send(question, true, fromWake)) {
        setInput(question)
        setVoiceBubble(null)
        setQuickOpen(true)
      }
    },
  })
  const listening = voice.state === 'dictation'
  const wakeStatus = voice.state === 'starting' ? '正在连接语音…' : voice.state === 'paused' ? '唤醒已暂停' : listening ? '正在听你说' : voice.state === 'wake' ? '正在收听唤醒词' : '等待开始收听'
  const lastReply = turns.findLast((turn) => turn.reply)?.reply
  const latestId = turns.at(-1)?.id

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
    if (quickOpen && !open && !voiceBubble) quickField.current?.focus({ preventScroll: true })
  }, [quickOpen, open, voiceBubble])

  useLayoutEffect(() => {
    const text = voiceText.current
    if (text) text.scrollLeft = voiceBubble?.phase === 'listening' ? text.scrollWidth : 0
  }, [voiceBubble])

  useEffect(() => () => {
    const controller = active.current
    active.current = null
    controller?.abort()
  }, [])
  useLayoutEffect(() => {
    const scroller = log.current
    const turn = currentTurn.current
    if (!open || !scroller) return
    if (!turn) { scroller.scrollTop = 0; return }
    scroller.scrollTop += turn.getBoundingClientRect().top - scroller.getBoundingClientRect().top

    const motion = sentMotion.current
    if (!motion || motion.id !== latestId) return
    sentMotion.current = null
    if (motion.opening) scroller.focus({ preventScroll: true })
    const question = turn.querySelector('.k-ai-message.is-user')
    if (!question || !question.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const target = question.getBoundingClientRect()
    const distance = Math.max(0, motion.origin.top - target.top)
    const slide = Math.max(-72, Math.min(72, motion.origin.left - target.left))
    const animation = question.animate([
      { transform: `translate(${slide}px, ${distance}px) scale(.96)`, opacity: .25 },
      { transform: 'none', opacity: 1 },
    ], { duration: 460, easing: 'cubic-bezier(.2, .7, .2, 1)' })
    return () => animation.cancel()
  }, [latestId, open])
  const sendContext = recipe && (!privateRecipe || sharedRecipe === recipe.id) ? recipeForAi(recipe, stepId) : undefined
  const availableConstraints = constraintsForAi(user.foodSetup.profile, user.profile.avoids)
  const signIn = () => go(accountPagePath('login', returnTo))

  function send(text: string, fromVoice = false, fromWake = false) {
    const question = text.trim().slice(0, QUESTION_LIMIT)
    if (!question || active.current) return false
    if (!endpoint || !accountId) {
      setError(endpoint ? '登录后即可向小厨提问。' : '当前没有配置小厨的云端服务。')
      setNeedsLogin(Boolean(endpoint))
      return false
    }
    if (!fromVoice) voice.stopDictation()
    const controller = new AbortController()
    const constraints = shareConstraints ? availableConstraints : undefined
    const context = JSON.stringify([recipe?.id, Boolean(sendContext), constraints])
    const recent = history.current.context === context ? history.current.messages : []
    active.current = controller
    setError('')
    setNeedsLogin(false)
    setPartialReply('')
    const id = ++counter.current
    if (!fromWake) {
      const origin = (open ? field.current : quickField.current)?.getBoundingClientRect()
      if (origin) sentMotion.current = { id, origin, opening: !open }
      if (!open) {
        setOpeningFromInput(true)
        setQuickOpen(false)
        setOpen(true)
      }
    }
    setTurns((current) => [...current, { id, question }].slice(-20))
    if (!fromWake) setInput('')
    setBusy(true)
    let reply = ''
    const appendReply = () => {
      if (!reply.trim()) return
      setTurns((current) => current.map((turn) => turn.id === id ? { ...turn, reply } : turn))
    }
    const timeout = window.setTimeout(() => controller.abort('timeout'), 46000)
    void askAi(accountId, { question, history: recent, recipe: sendContext, constraints }, controller.signal, (chunk) => {
      if (active.current !== controller) return
      reply += chunk
      setPartialReply(reply)
    }).then(({ truncated }) => {
      if (active.current !== controller) return
      appendReply()
      const turn: AiMessage[] = [{ role: 'user', content: question }, { role: 'assistant', content: reply }]
      history.current = { context, messages: [...recent, ...turn].slice(-4) }
      if (truncated) setError('这条回复达到长度上限，可以继续追问。')
      if (fromWake) setVoiceBubble((current) => current?.phase === 'thinking' ? { phase: 'reply', text: reply } : current)
    }).catch((failure: unknown) => {
      if (active.current !== controller) return
      appendReply()
      if (!controller.signal.aborted || controller.signal.reason === 'timeout') {
        const message = controller.signal.aborted
          ? '小厨回复超时，请重试。'
          : failure instanceof RequestError ? failure.message : '小厨的回复中断了，可以重新发送。'
        setError(message)
        setNeedsLogin(failure instanceof RequestError && failure.status === 401)
        setInput((value) => value || question)
      }
      if (fromWake) {
        setVoiceBubble((current) => current?.phase === 'thinking' ? null : current)
        setQuickOpen(true)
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
  const clear = () => {
    voice.stopDictation()
    const controller = active.current
    active.current = null
    controller?.abort()
    history.current = { context: '', messages: [] }
    sentMotion.current = null
    setTurns([])
    setPartialReply('')
    setError('')
    setNeedsLogin(false)
    setBusy(false)
    field.current?.focus({ preventScroll: true })
  }
  const close = () => {
    voice.stopDictation()
    setOpen(false)
    setQuickOpen(true)
    setExpanded(false)
    setOpeningFromInput(false)
  }
  const openConversation = () => {
    voice.stopDictation()
    setVoiceBubble(null)
    setQuickOpen(false)
    setOpeningFromInput(false)
    setOpen(true)
    requestAnimationFrame(() => field.current?.focus({ preventScroll: true }))
  }
  const closeQuick = () => {
    voice.stopDictation()
    setQuickOpen(false)
    requestAnimationFrame(() => launcher.current?.focus({ preventScroll: true }))
  }
  const errorNote = error && <div className="k-ai-voice-error" role="status">
    {error}{needsLogin && <button type="button" className="k-ai-login" onClick={signIn}>去登录</button>}
  </div>
  const stop = () => active.current?.abort()
  useEffect(() => {
    if (!open) return
    const escape = (event: KeyboardEvent) => {
      // Escape belongs to this panel only while focus is inside it.
      if (event.key === 'Escape' && panel.current?.contains(document.activeElement)) {
        event.preventDefault()
        close()
      }
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  })

  return <>
    {interactive && voice.supported && consent === 'unknown' && <Modal title="开启语音唤醒" className="k-ai-consent" onClose={() => chooseVoice(false)}>
      <p>允许使用麦克风后，说「小厨小厨」即可唤出小厨，边看菜谱边提问。</p>
      <p>仅在网页前台收听，可随时关闭。语音由浏览器识别，可能使用其在线服务；登录且获准使用小厨时，唤醒后说完的问题会自动发送给智谱。</p>
      <div className="k-modal-actions"><button type="button" className="btn btn--ghost" onClick={() => chooseVoice(false)}>暂不开启</button><button type="button" className="btn" onClick={() => chooseVoice(true)}>授权麦克风并开启</button></div>
    </Modal>}
    <div className={`k-ai-dock${open ? ' is-open' : ''}`}>
      {voice.wakeEnabled && <button type="button" className="k-ai-wake-indicator" aria-label="关闭语音唤醒" onClick={changeWake}><i aria-hidden="true" /><span>{wakeStatus}</span><span aria-hidden="true">×</span></button>}
      {voiceBubble ? <div className="k-ai-orb-session">
        <div className="k-ai-orb-caption" role="status">{voiceBubble.phase === 'listening' ? voiceBubble.text ? '正在听 · 说完自动发送' : '小厨在听，说吧' : voiceBubble.phase === 'thinking' ? '已发送' : '点击查看对话'}</div>
        <div className="k-ai-orb-row"><button type="button" className={`k-ai-orb is-${voiceBubble.phase}${voiceBubble.text ? ' has-text' : ''}`} style={{ '--voice-width': `${Math.min(480, 80 + voiceBubble.text.length * 13)}px` } as CSSProperties} aria-label="打开 AI 小厨对话" onClick={openConversation}>
          <span className="k-ai-orb__wave" aria-hidden="true"><i /><i /><i /></span><span ref={voiceText} className="k-ai-orb__text" aria-live="polite">{voiceBubble.text}</span>
        </button><button type="button" className="k-ai-orb-cancel" aria-label="取消语音对话" onClick={() => { voice.stopDictation(); if (voiceBubble.phase === 'thinking') stop(); setVoiceBubble(null) }}>×</button></div>
      </div> : quickOpen ? <div className="k-ai-quick-session">
        {(busy || lastReply) && <button type="button" className="k-ai-quick-reply" aria-label="查看小厨回复" onClick={openConversation}><span>小厨</span><p>{busy ? partialReply || '正在想…' : lastReply}</p></button>}
        {!open && errorNote}
        <div className="k-ai-orb-row">
          <form id="ai-quick-input" className="k-ai-quick" aria-label="小厨胶囊输入框" onSubmit={(event) => { event.preventDefault(); send(input) }}>
            <button type="button" className="k-ai-quick__history" aria-label="查看完整对话" title="查看完整对话" onClick={openConversation}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 11.5a8 8 0 0 1-8 8H4l1.6-3.2A8 8 0 1 1 20 11.5Z" /><path d="M8 10h8m-8 4h5" /></svg></button>
            <input ref={quickField} type="text" aria-label="向 AI 小厨提问" maxLength={QUESTION_LIMIT} value={input} placeholder={listening ? '正在听你说…' : '问问小厨…'} onChange={(event) => { if (listening) voice.stopDictation(); setInput(event.target.value) }} onKeyDown={(event) => {
              if (event.key === 'Escape') { event.preventDefault(); closeQuick() }
              if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault()
            }} />
            <div className="k-ai-quick__actions">
              {busy ? <button type="button" className="k-ai-quick__send" aria-label="停止回复" title="停止回复" onClick={stop}><span aria-hidden="true">■</span></button> :
                <button type="submit" className="k-ai-quick__send" disabled={!input.trim()} aria-label="发送消息" title="发送消息"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5m-6 6 6-6 6 6" /></svg></button>}
              <button type="button" className={`k-ai-quick__mic${listening ? ' is-listening' : ''}`} disabled={!voice.supported || busy} aria-label={listening ? '结束语音并发送' : '语音输入'} aria-pressed={listening} title={voice.supported ? listening ? '说完了，发送' : '语音输入 · 说完自动发送' : '当前浏览器不支持语音输入'} onClick={() => listening ? voice.finishDictation() : voice.dictate()}><Microphone /></button>
            </div>
          </form>
          <button type="button" className="k-ai-orb-cancel" aria-label="收起小厨输入框" onClick={closeQuick}>×</button>
        </div>
        <p className="k-ai-quick-note">{listening ? '正在听 · 说完自动发送' : sendContext ? '发送时附带当前菜谱' : '问题由智谱生成回复'}</p>
      </div> : <button ref={launcher} type="button" className="k-ai-launcher" aria-label="打开 AI 小厨" aria-controls="ai-quick-input" aria-expanded={quickOpen} onClick={() => setQuickOpen(true)}>
        <span className="k-ai-launcher__mark"><BrandMark /></span><span>AI 小厨</span>
      </button>}
    </div>
    {!open && voice.error && <div className="k-ai-floating-error" role="status">{voice.error}{consent === 'enabled' && !voice.wakeEnabled && <button type="button" onClick={() => chooseVoice(true)}>重新开启语音唤醒</button>}</div>}
    {open && <section ref={panel} id="ai-assistant-panel" role="dialog" aria-modal="false" aria-labelledby="ai-assistant-title" className={`k-ai-dialog${expanded ? ' is-expanded' : ''}${openingFromInput ? ' is-opening-from-input' : ''}`}>
      <header><div className="k-ai-dialog__title"><BrandMark /><h2 id="ai-assistant-title">AI 小厨</h2></div><div className="k-ai-dialog__actions"><button type="button" aria-label={expanded ? '缩小对话面板' : '展开对话面板'} aria-pressed={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? '↙' : '↗'}</button><button type="button" onClick={close} aria-label="关闭" title="收起对话，继续做菜">−</button></div></header>
      <div className="k-ai-dialog__status"><span><i aria-hidden="true" />{accountId ? '智谱 AI' : '登录后使用'}</span><button type="button" onClick={clear} disabled={!turns.length}>清空对话</button></div>
      <div className="k-ai-dialog__context"><span className="label">COOK A LITTLE SMARTER</span><p>{recipe ? `正在翻阅「${recipe.title}」` : '把下厨的小疑问，留给小厨。'}</p></div>
      <div className="k-ai-voice">
        <button type="button" disabled={!voice.supported} aria-label="语音唤醒" aria-pressed={voice.wakeEnabled} onClick={changeWake}><Microphone /><span>小厨小厨</span><span className="k-ai-switch" aria-hidden="true" /></button>
        <span role="status">{!voice.supported ? '当前浏览器不支持语音，请使用文字输入。' : listening ? '正在听你说，说完自动发送' : voice.state === 'paused' ? '页面回到前台后继续唤醒' : voice.wakeEnabled ? wakeStatus : '开启后，说「小厨小厨」唤出'}</span>
      </div>
      <div className="k-ai-log" ref={log} tabIndex={0} data-lenis-prevent role="log" aria-label="AI 对话记录" aria-live="polite" aria-relevant="additions text">
        {!turns.length && <div className="k-ai-welcome"><span className="k-ai-welcome__mark"><BrandMark /></span><h3>厨房里的事，<br />慢慢说。</h3><p>问做法、找替料，或请小厨给出修改建议。</p><div className="k-ai-suggestions">{(sendContext ? recipeSuggestions : generalSuggestions).map((text) => <button type="button" key={text} onClick={() => send(text)}>{text}<span aria-hidden="true">↗</span></button>)}</div></div>}
        {turns.map((turn) => {
          const latest = turn.id === latestId
          const generating = latest && busy
          const reply = turn.reply ?? (generating ? partialReply : '')
          return <section className="k-ai-turn" key={turn.id} ref={latest ? currentTurn : undefined}>
            <article className="k-ai-message is-user"><span className="k-ai-message__name">你</span><p>{turn.question}</p></article>
            {reply ? <article className="k-ai-message is-assistant" aria-busy={generating || undefined}><span className="k-ai-message__name">小厨</span><p>{reply}</p></article>
              : generating && <div className="k-ai-typing" role="status" aria-label="正在生成回复"><span /><span /><span /></div>}
          </section>
        })}
      </div>
      <form className="k-ai-composer" onSubmit={(event) => { event.preventDefault(); send(input) }}>
        {voice.error && <p className="k-ai-voice-error" role="status">{voice.error}</p>}
        {errorNote}
        <label className="sr-only" htmlFor="ai-question">向 AI 小厨提问</label>
        <textarea id="ai-question" ref={field} rows={2} maxLength={QUESTION_LIMIT} value={input} placeholder={listening ? '正在听你说…' : '想问什么，或想怎么修改菜谱？'} onChange={(event) => { if (listening) voice.stopDictation(); setInput(event.target.value) }} onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(input) }
        }} />
        <div><button type="button" className={`k-ai-mic${listening ? ' is-listening' : ''}`} disabled={!voice.supported || busy} aria-label={listening ? '结束语音并发送' : '语音输入'} aria-pressed={listening} onClick={() => listening ? voice.finishDictation() : voice.dictate()}><Microphone /><span>{listening ? '说完了' : '说话'}</span></button><small>Enter 发送</small>
          {busy ? <button type="button" onClick={stop}>停止回复</button> : <button type="submit" disabled={!input.trim()} aria-label="发送消息">发送 ↗</button>}
        </div>
        {(privateRecipe || availableConstraints) && <fieldset className="k-ai-sharing" disabled={busy}>
          {privateRecipe && <label><input type="checkbox" checked={sharedRecipe === recipe?.id} onChange={(event) => setSharedRecipe(event.target.checked ? recipe!.id : '')} />附带我的这道菜谱</label>}
          {availableConstraints && <label><input type="checkbox" checked={shareConstraints} onChange={(event) => setShareConstraints(event.target.checked)} />附带我的饮食限制</label>}
        </fieldset>}
        <p className="k-ai-voice-note">{sendContext ? '问题和附带的菜谱内容会发送给智谱。' : '已发送的问题会交给智谱生成回复。'}</p>
      </form>
    </section>}
  </>
}
