import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { BrandMark } from '../components/BrandMark'
import type { Recipe } from './types'
import { useBrowserVoice } from './useBrowserVoice'
import { useKitchen } from './context'
import { Modal } from './ui'

type Message = { id: number; role: 'user' | 'assistant'; text: string }
type VoiceBubble = { phase: 'listening' | 'thinking' | 'reply'; text: string }
export const AI_TEST_REPLY = '这是一条测试消息。AI 暂未接入，当前仅演示对话界面。'
const suggestions = ['这道菜缺了材料怎么办？', '帮我解释一下这一步', '我想修改这道菜的做法']
const VOICE_CONSENT_KEY = 'deepcook-voice-consent'
type VoiceConsent = 'unknown' | 'enabled' | 'declined'
function readVoiceConsent(): VoiceConsent {
  try { const value = localStorage.getItem(VOICE_CONSENT_KEY); return value === 'enabled' || value === 'declined' ? value : 'unknown' } catch { return 'unknown' }
}

function Microphone() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><rect x="9" y="2" width="6" height="13" rx="3" /><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8" /></svg>
}

/** Browser speech is optional; questions still receive the local preview reply. */
export function AiAssistant({ recipe }: { recipe?: Recipe }) {
  const { interactive } = useKitchen()
  const [consent, setConsent] = useState<VoiceConsent>(readVoiceConsent)
  const wakeAttempted = useRef(false)
  const [open, setOpen] = useState(false)
  const [quickOpen, setQuickOpen] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [input, setInput] = useState('')
  const [messages, setMessages] = useState<Message[]>([])
  const [busy, setBusy] = useState(false)
  const [voiceBubble, setVoiceBubble] = useState<VoiceBubble | null>(null)
  const counter = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const log = useRef<HTMLDivElement>(null)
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
  const lastReply = messages.findLast((message) => message.role === 'assistant')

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

  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    if (open) log.current?.scrollTo({ top: messages.length ? log.current.scrollHeight : 0, behavior: 'instant' })
  }, [messages, busy, open])
  function send(text: string, fromVoice = false, fromWake = false) {
    const question = text.trim()
    if (!question || busy) return false
    if (!fromVoice) voice.stopDictation()
    const questionMessage: Message = { id: ++counter.current, role: 'user', text: question.slice(0, 1000) }
    setMessages((current) => [...current, questionMessage].slice(-40))
    if (!fromWake) setInput('')
    setBusy(true)
    timer.current = setTimeout(() => {
      const reply: Message = { id: ++counter.current, role: 'assistant', text: AI_TEST_REPLY }
      setMessages((current) => [...current, reply].slice(-40))
      setBusy(false)
      if (fromWake) setVoiceBubble((current) => current?.phase === 'thinking' ? { phase: 'reply', text: AI_TEST_REPLY } : current)
    }, 500)
    return true
  }
  const clear = () => {
    voice.stopDictation()
    clearTimeout(timer.current)
    setMessages([])
    setBusy(false)
    field.current?.focus({ preventScroll: true })
  }
  const close = () => {
    voice.stopDictation()
    setOpen(false)
    setQuickOpen(true)
    setExpanded(false)
  }
  const openConversation = () => {
    voice.stopDictation()
    setVoiceBubble(null)
    setQuickOpen(false)
    setOpen(true)
    requestAnimationFrame(() => field.current?.focus({ preventScroll: true }))
  }
  const closeQuick = () => {
    voice.stopDictation()
    setQuickOpen(false)
    requestAnimationFrame(() => launcher.current?.focus({ preventScroll: true }))
  }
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
      <p>仅在网页前台收听，可随时关闭。语音由浏览器识别，可能使用其在线服务。</p>
      <div className="k-modal-actions"><button type="button" className="btn btn--ghost" onClick={() => chooseVoice(false)}>暂不开启</button><button type="button" className="btn" onClick={() => chooseVoice(true)}>授权麦克风并开启</button></div>
    </Modal>}
    <div className={`k-ai-dock${open ? ' is-open' : ''}`}>
      {voice.wakeEnabled && <button type="button" className="k-ai-wake-indicator" aria-label="关闭语音唤醒" onClick={changeWake}><i aria-hidden="true" /><span>{wakeStatus}</span><span aria-hidden="true">×</span></button>}
      {voiceBubble ? <div className="k-ai-orb-session">
        <div className="k-ai-orb-caption" role="status">{voiceBubble.phase === 'listening' ? voiceBubble.text ? '正在听 · 说完自动发送' : '小厨在听，说吧' : voiceBubble.phase === 'thinking' ? '已发送' : '点击查看对话'}</div>
        <div className="k-ai-orb-row"><button type="button" className={`k-ai-orb is-${voiceBubble.phase}${voiceBubble.text ? ' has-text' : ''}`} style={{ '--voice-width': `${Math.min(480, 80 + voiceBubble.text.length * 13)}px` } as CSSProperties} aria-label="打开 AI 小厨对话" onClick={openConversation}>
          <span className="k-ai-orb__wave" aria-hidden="true"><i /><i /><i /></span><span ref={voiceText} className="k-ai-orb__text" aria-live="polite">{voiceBubble.text}</span>
        </button><button type="button" className="k-ai-orb-cancel" aria-label="取消语音对话" onClick={() => { voice.stopDictation(); setVoiceBubble(null) }}>×</button></div>
      </div> : quickOpen ? <div className="k-ai-quick-session">
        {(busy || lastReply) && <button type="button" className="k-ai-quick-reply" aria-label="查看小厨回复" onClick={openConversation}><span>小厨</span><p role="status">{busy ? '正在想…' : lastReply?.text}</p></button>}
        <div className="k-ai-orb-row">
          <form id="ai-quick-input" className="k-ai-quick" aria-label="小厨胶囊输入框" onSubmit={(event) => { event.preventDefault(); send(input) }}>
            <button type="button" className="k-ai-quick__history" aria-label="查看完整对话" title="查看完整对话" onClick={openConversation}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 11.5a8 8 0 0 1-8 8H4l1.6-3.2A8 8 0 1 1 20 11.5Z" /><path d="M8 10h8m-8 4h5" /></svg></button>
            <input ref={quickField} type="text" aria-label="向 AI 小厨提问" maxLength={1000} value={input} placeholder={listening ? '正在听你说…' : '问问小厨…'} onChange={(event) => { if (listening) voice.stopDictation(); setInput(event.target.value) }} onKeyDown={(event) => {
              if (event.key === 'Escape') { event.preventDefault(); closeQuick() }
              if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault()
            }} />
            <div className="k-ai-quick__actions">
              <button type="submit" className="k-ai-quick__send" disabled={busy || !input.trim()} aria-label="发送消息" title="发送消息"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5m-6 6 6-6 6 6" /></svg></button>
              <button type="button" className={`k-ai-quick__mic${listening ? ' is-listening' : ''}`} disabled={!voice.supported || busy} aria-label={listening ? '结束语音并发送' : '语音输入'} aria-pressed={listening} title={voice.supported ? listening ? '说完了，发送' : '语音输入 · 说完自动发送' : '当前浏览器不支持语音输入'} onClick={() => listening ? voice.finishDictation() : voice.dictate()}><Microphone /></button>
            </div>
          </form>
          <button type="button" className="k-ai-orb-cancel" aria-label="收起小厨输入框" onClick={closeQuick}>×</button>
        </div>
        {listening && <p className="k-ai-quick-note" role="status">正在听 · 说完自动发送</p>}
      </div> : <button ref={launcher} type="button" className="k-ai-launcher" aria-label="打开 AI 小厨" aria-controls="ai-quick-input" aria-expanded={quickOpen} onClick={() => setQuickOpen(true)}>
        <span className="k-ai-launcher__mark"><BrandMark /></span><span>AI 小厨</span>
      </button>}
    </div>
    {!open && voice.error && <div className="k-ai-floating-error" role="status">{voice.error}{consent === 'enabled' && !voice.wakeEnabled && <button type="button" onClick={() => chooseVoice(true)}>重新开启语音唤醒</button>}</div>}
    {open && <section ref={panel} id="ai-assistant-panel" role="dialog" aria-modal="false" aria-labelledby="ai-assistant-title" className={`k-ai-dialog${expanded ? ' is-expanded' : ''}`}>
      <header><div className="k-ai-dialog__title"><BrandMark /><h2 id="ai-assistant-title">AI 小厨</h2></div><div className="k-ai-dialog__actions"><button type="button" aria-label={expanded ? '缩小对话面板' : '展开对话面板'} aria-pressed={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? '↙' : '↗'}</button><button type="button" onClick={close} aria-label="关闭" title="收起对话，继续做菜">−</button></div></header>
      <div className="k-ai-dialog__status"><span><i aria-hidden="true" />界面预览 · 固定测试回复</span><button type="button" onClick={clear} disabled={!messages.length}>清空对话</button></div>
      <div className="k-ai-dialog__context"><span className="label">COOK A LITTLE SMARTER</span><p>{recipe ? `正在翻阅「${recipe.title}」` : '把下厨的小疑问，留给小厨。'}</p></div>
      <div className="k-ai-voice">
        <button type="button" disabled={!voice.supported} aria-label="语音唤醒" aria-pressed={voice.wakeEnabled} onClick={changeWake}><Microphone /><span>小厨小厨</span><span className="k-ai-switch" aria-hidden="true" /></button>
        <span role="status">{!voice.supported ? '当前浏览器不支持语音，请使用文字输入。' : listening ? '正在听你说，说完自动发送' : voice.state === 'paused' ? '页面回到前台后继续唤醒' : voice.wakeEnabled ? wakeStatus : '开启后，说「小厨小厨」唤出'}</span>
      </div>
      <div className="k-ai-log" ref={log} data-lenis-prevent role="log" aria-label="AI 对话记录" aria-live="polite" aria-relevant="additions text">
        {!messages.length && <div className="k-ai-welcome"><span className="k-ai-welcome__mark"><BrandMark /></span><h3>厨房里的事，<br />慢慢说。</h3><p>试试提问、缺料替代或修改菜谱。当前为界面预览，所有问题均返回测试消息。</p><div className="k-ai-suggestions">{suggestions.map((text) => <button type="button" key={text} onClick={() => send(text)}>{text}<span aria-hidden="true">↗</span></button>)}</div></div>}
        {messages.map((message) => <article className={`k-ai-message is-${message.role}`} key={message.id}><span className="k-ai-message__name">{message.role === 'user' ? '你' : '小厨'}</span><p>{message.text}</p></article>)}
        {busy && <div className="k-ai-typing" role="status" aria-label="正在生成测试回复"><span /><span /><span /></div>}
      </div>
      <form className="k-ai-composer" onSubmit={(event) => { event.preventDefault(); send(input) }}>
        {voice.error && <p className="k-ai-voice-error" role="status">{voice.error}</p>}
        <label className="sr-only" htmlFor="ai-question">向 AI 小厨提问</label>
        <textarea id="ai-question" ref={field} rows={2} maxLength={1000} value={input} placeholder={listening ? '正在听你说…' : '想问什么，或想怎么修改菜谱？'} onChange={(event) => { if (listening) voice.stopDictation(); setInput(event.target.value) }} onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(input) }
        }} />
        <div><button type="button" className={`k-ai-mic${listening ? ' is-listening' : ''}`} disabled={!voice.supported || busy} aria-label={listening ? '结束语音并发送' : '语音输入'} aria-pressed={listening} onClick={() => listening ? voice.finishDictation() : voice.dictate()}><Microphone /><span>{listening ? '说完了' : '说话'}</span></button><small>Enter 发送</small><button type="submit" disabled={busy || !input.trim()} aria-label="发送消息">{busy ? '回复中…' : '发送 ↗'}</button></div>
        {voice.supported && <p className="k-ai-voice-note">语音由浏览器识别，可能使用其在线服务。切到后台暂停收听。</p>}
      </form>
    </section>}
  </>
}
