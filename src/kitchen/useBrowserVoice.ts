import { useEffect, useLayoutEffect, useRef, useState } from 'react'

type Mode = 'idle' | 'wake' | 'dictation'
type VoiceState = Mode | 'starting' | 'paused'
type SpeechResult = { isFinal: boolean; 0: { transcript: string } }
type SpeechEvent = { results: ArrayLike<SpeechResult>; resultIndex: number }
type Recognition = {
  lang: string; continuous: boolean; interimResults: boolean
  onstart: (() => void) | null
  onresult: ((event: SpeechEvent) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  onspeechend: (() => void) | null
  start: () => void; stop: () => void; abort: () => void
}
type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognition
  webkitSpeechRecognition?: new () => Recognition
}
const speechConstructor = () => {
  const browser = window as SpeechWindow
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition
}
const wakePhrase = /小[厨廚][\s，,、。.!！?？]*小[厨廚]/
const cleanLeading = (text: string) => text.replace(/^[\s，,、。.!！?？：:]+/, '')

/** One microphone owner for both wake-word listening and dictation. */
export function useBrowserVoice(callbacks: {
  onBegin: (fromWake: boolean) => void
  onWake: () => void
  onTranscript: (text: string) => void
  onFinish: (text: string, fromWake: boolean) => void
}) {
  const [supported] = useState(() => !!speechConstructor() && window.isSecureContext)
  const [state, setState] = useState<VoiceState>('idle')
  const [wakeEnabled, setWakeEnabled] = useState(false)
  const [error, setError] = useState('')
  const wake = useRef(false)
  const handlers = useRef(callbacks)
  useLayoutEffect(() => { handlers.current = callbacks })
  const control = useRef<{ request: (mode: Mode) => void; finish: () => void } | null>(null)

  useEffect(() => {
    const Constructor = speechConstructor()
    if (!Constructor || !window.isSecureContext) return
    let desired: Mode = 'idle'
    let active: Recognition | null = null
    let activeMode: Mode = 'idle'
    let disposed = false
    let suspended = document.hidden
    let restart: ReturnType<typeof setTimeout> | undefined
    let limit: ReturnType<typeof setTimeout> | undefined
    let fastEnds = 0

    const disable = (message: string) => {
      desired = 'idle'
      wake.current = false
      setWakeEnabled(false)
      setError(message)
    }
    const begin = () => {
      clearTimeout(restart)
      if (disposed || active || suspended || desired === 'idle') return
      const recognition = new Constructor()
      active = recognition
      activeMode = desired
      let fromWake = false
      let received = false
      let dictatedText = ''
      let failed = false
      const started = Date.now()
      recognition.lang = 'zh-CN'
      recognition.continuous = desired === 'wake'
      recognition.interimResults = true
      setState('starting')
      if (desired === 'dictation') handlers.current.onBegin(false)
      const dictationLimit = () => {
        clearTimeout(limit)
        limit = setTimeout(() => recognition.stop(), 30_000)
      }
      if (desired === 'dictation') dictationLimit()
      recognition.onstart = () => {
        if (!disposed && active === recognition) setState(activeMode)
      }
      recognition.onresult = (event) => {
        if (disposed || active !== recognition || desired === 'idle' || activeMode !== desired || suspended) return
        received = true
        fastEnds = 0
        const transcript = Array.from(event.results, (result) => result[0].transcript).join('')
        const match = wakePhrase.exec(transcript)
        if (activeMode === 'wake') {
          if (!match) return
          fromWake = true
          activeMode = desired = 'dictation'
          handlers.current.onBegin(true)
          handlers.current.onWake()
          setState('dictation')
          dictationLimit()
        }
        const text = fromWake ? (match ? cleanLeading(transcript.slice(match.index + match[0].length)) : '') : transcript
        dictatedText = text.trim()
        handlers.current.onTranscript(dictatedText)
      }
      recognition.onspeechend = () => {
        if (!disposed && active === recognition && desired === 'dictation' && activeMode === 'dictation' && dictatedText) recognition.stop()
      }
      recognition.onerror = ({ error: code }) => {
        if (disposed || active !== recognition || suspended || desired === 'idle' || code === 'aborted') return
        failed = true
        if (code === 'no-speech') {
          if (activeMode === 'dictation') setError('没有听清，请再说一次。')
          return
        }
        const messages: Record<string, string> = {
          'not-allowed': '麦克风权限未开启，请在浏览器设置中允许后重试。',
          'service-not-allowed': '浏览器暂不允许语音识别，请使用文字输入。',
          'audio-capture': '未能使用麦克风，请检查设备是否连接或被占用。',
          network: '语音识别服务连接失败，请检查网络后重试。',
          'language-not-supported': '浏览器暂不支持中文语音识别，请使用文字输入。',
        }
        disable(messages[code] ?? '语音识别暂不可用，请重试或使用文字输入。')
      }
      recognition.onend = () => {
        if (disposed || active !== recognition) return
        clearTimeout(limit)
        active = null
        const completed = !suspended && !failed && desired === 'dictation' && activeMode === 'dictation'
        if (desired === 'dictation' && activeMode === 'dictation') desired = wake.current ? 'wake' : 'idle'
        if (activeMode === 'dictation') handlers.current.onFinish(completed ? dictatedText : '', fromWake)
        if (suspended) { setState(wake.current ? 'paused' : 'idle'); return }
        if (desired === 'idle') { setState('idle'); return }
        fastEnds = !received && Date.now() - started < 1500 ? fastEnds + 1 : 0
        if (fastEnds >= 3) {
          disable('浏览器未能持续收听，语音唤醒已停止，可点击重新开启。')
          setState('idle')
          return
        }
        setState('starting')
        restart = setTimeout(begin, Math.min(400 * 2 ** fastEnds, 3000))
      }
      try { recognition.start() } catch {
        active = null
        clearTimeout(limit)
        disable('语音识别启动失败，请点击重试。')
        setState('idle')
      }
    }
    const request = (mode: Mode) => {
      desired = mode
      fastEnds = 0
      clearTimeout(restart)
      clearTimeout(limit)
      if (active) {
        if (activeMode !== mode || mode === 'idle') active.abort()
      } else if (mode !== 'idle') begin()
      else setState('idle')
    }
    const updateVisibility = (hidden: boolean) => {
      suspended = hidden
      if (suspended) {
        clearTimeout(restart)
        clearTimeout(limit)
        desired = wake.current ? 'wake' : 'idle'
        active?.abort()
        setState(wake.current ? 'paused' : 'idle')
      } else begin()
    }
    const visibility = () => updateVisibility(document.hidden)
    const pageHide = () => updateVisibility(true)
    control.current = {
      request,
      finish: () => { if (active && desired === 'dictation' && activeMode === 'dictation') active.stop() },
    }
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', pageHide)
    window.addEventListener('pageshow', visibility)
    return () => {
      disposed = true
      clearTimeout(restart)
      clearTimeout(limit)
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('pagehide', pageHide)
      window.removeEventListener('pageshow', visibility)
      if (active) {
        active.onstart = active.onresult = active.onerror = active.onend = active.onspeechend = null
        active.abort()
      }
      control.current = null
    }
  }, [])

  const toggleWake = () => {
    if (!supported) return
    wake.current = !wake.current
    setWakeEnabled(wake.current)
    setError('')
    control.current?.request(wake.current ? 'wake' : 'idle')
  }
  const dictate = () => {
    if (!supported) return
    setError('')
    control.current?.request('dictation')
  }
  const stopDictation = () => control.current?.request(wake.current ? 'wake' : 'idle')
  const finishDictation = () => control.current?.finish()
  return { supported, state, wakeEnabled, error, toggleWake, dictate, stopDictation, finishDictation }
}
