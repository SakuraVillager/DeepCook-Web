import { useEffect, useLayoutEffect, useRef, useState } from 'react'

type Mode = 'idle' | 'wake' | 'dictation'
type VoiceState = Mode | 'starting' | 'paused'
type SpeechResult = { isFinal: boolean; 0: { transcript: string } }
type SpeechEvent = { results: ArrayLike<SpeechResult>; resultIndex: number }
type Recognition = {
  lang: string; continuous: boolean; interimResults: boolean; processLocally?: boolean
  onstart: (() => void) | null
  onresult: ((event: SpeechEvent) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  onspeechend: (() => void) | null
  start: () => void; stop: () => void; abort: () => void
}
type RecognitionConstructor = {
  new (): Recognition
  available?: (options: { langs: string[]; processLocally: boolean }) => Promise<string>
}
type SpeechWindow = Window & {
  SpeechRecognition?: RecognitionConstructor
  webkitSpeechRecognition?: RecognitionConstructor
}
const speechConstructor = () => {
  const browser = window as SpeechWindow
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition
}
// Recognition services can transcribe the same spoken name with a homophone.
const wakeName = '小\\s*[厨廚初出楚处處橱櫥]'
const wakePhrase = new RegExp(`${wakeName}[\\s\\p{P}]*${wakeName}`, 'u')
const wakeTailPattern = new RegExp(`(${wakeName})[\\s\\p{P}]*$`, 'u')
const cleanLeading = (text: string) => text.replace(/^[\s，,、。.!！?？：:]+/, '')

const wakeNetworkDelays = [400, 1000, 2400]

/** One microphone owner for both wake-word listening and dictation. */
export function useBrowserVoice(callbacks: {
  onBegin: (fromWake: boolean) => void
  onWake: () => void
  onTranscript: (text: string) => void
  onFinish: (text: string, fromWake: boolean) => void
}) {
  const [supported] = useState(() => !!speechConstructor() && window.isSecureContext)
  const [state, setState] = useState<VoiceState>('idle')
  const [dictating, setDictating] = useState(false)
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
    let awaitingWakeQuestion = false
    let wakeDeadline = 0
    let wakeTail = ''
    let wakeTailAt = 0
    let continuousWake = true
    let wakeNetworkRetries = 0
    let stopRequested = false
    let retriedDictation = false
    let localReady = false
    let localFailed = false
    let requestStop: (() => void) | undefined
    if (Constructor.available) {
      void Promise.resolve().then(() => Constructor.available?.({ langs: ['zh-CN'], processLocally: true })).then((status) => {
        if (!disposed) localReady = status === 'available'
      }).catch(() => {})
    }

    const disable = (message: string) => {
      desired = 'idle'
      awaitingWakeQuestion = false
      wakeTail = ''
      wakeNetworkRetries = 0
      wake.current = false
      setDictating(false)
      setWakeEnabled(false)
      setError(message)
    }
    const begin = () => {
      clearTimeout(restart)
      if (disposed || active || suspended || desired === 'idle') return
      if (awaitingWakeQuestion && Date.now() >= wakeDeadline) {
        awaitingWakeQuestion = false
        desired = wake.current ? 'wake' : 'idle'
        setDictating(false)
        handlers.current.onFinish('', true)
        if (desired === 'idle') { setState('idle'); return }
      }
      const recognition = new Constructor()
      active = recognition
      activeMode = desired
      const local = localReady && !localFailed && 'processLocally' in recognition
      if (local) recognition.processLocally = true
      let fromWake = desired === 'dictation' && awaitingWakeQuestion
      let stripWakePrefix = false
      let wakePrefix = ''
      let lastTranscript = ''
      let received = false
      let dictatedText = ''
      let failed = false
      let ready = false
      let stopping = false
      const started = Date.now()
      recognition.lang = 'zh-CN'
      recognition.continuous = desired === 'wake' && continuousWake
      recognition.interimResults = true
      setState('starting')
      if (desired === 'dictation') handlers.current.onBegin(fromWake)
      function stopRecognition() {
        if (active !== recognition || stopping) return
        stopping = true
        clearTimeout(limit)
        limit = setTimeout(endUnresponsiveRecognition, 1800)
        try { recognition.stop() } catch { endUnresponsiveRecognition() }
      }
      function endUnresponsiveRecognition() {
        finishRecognition()
        try { recognition.abort() } catch { /* The service may already be closed. */ }
      }
      requestStop = () => { if (ready) stopRecognition() }
      const dictationLimit = () => {
        clearTimeout(limit)
        limit = setTimeout(stopRecognition, fromWake ? Math.max(1, wakeDeadline - Date.now()) : 30_000)
      }
      if (desired === 'dictation') dictationLimit()
      recognition.onstart = () => {
        if (disposed || active !== recognition) return
        ready = true
        setState(activeMode)
        if (activeMode === 'dictation' && stopRequested) stopRecognition()
      }
      recognition.onresult = (event) => {
        if (disposed || active !== recognition || desired === 'idle' || activeMode !== desired || suspended) return
        ready = true
        received = true
        failed = false
        fastEnds = 0
        wakeNetworkRetries = 0
        const transcript = Array.from(event.results, (result) => result[0].transcript).join('')
        lastTranscript = transcript
        if (activeMode === 'wake') wakePrefix = Date.now() - wakeTailAt < 4000 ? wakeTail : ''
        const combined = wakePrefix + transcript
        const match = wakePhrase.exec(combined)
        if (activeMode === 'wake') {
          if (!match) return
          fromWake = true
          stripWakePrefix = true
          awaitingWakeQuestion = true
          wakeDeadline = Date.now() + 30_000
          wakeTail = ''
          activeMode = desired = 'dictation'
          setDictating(true)
          handlers.current.onBegin(true)
          handlers.current.onWake()
          setState('dictation')
          dictationLimit()
        }
        const text = stripWakePrefix ? (match ? cleanLeading(combined.slice(match.index + match[0].length)) : '') : transcript
        dictatedText = text.trim()
        handlers.current.onTranscript(dictatedText)
        // Some engines only deliver a final result, after their speechend event has fired.
        const last = event.results[event.results.length - 1]
        if (stopRequested || (dictatedText && last?.isFinal)) stopRecognition()
      }
      recognition.onspeechend = () => {
        if (!disposed && active === recognition && desired === 'dictation' && activeMode === 'dictation' && dictatedText) stopRecognition()
      }
      recognition.onerror = ({ error: code }) => {
        if (disposed || active !== recognition) return
        if (code === 'aborted') {
          failed = true
          finishRecognition()
          return
        }
        if (suspended || desired === 'idle' || activeMode !== desired) return
        if (code === 'network' && activeMode === 'dictation' && dictatedText) {
          // Keep the recognized question if the service disconnects before its end event.
          endUnresponsiveRecognition()
          return
        }
        failed = true
        if (code === 'no-speech') {
          if (activeMode === 'dictation' && !fromWake) {
            setError('没有听清，请再说一次。')
            endUnresponsiveRecognition()
          }
          return
        }
        const retryLocal = local && (code === 'service-not-allowed' || code === 'language-not-supported' || code === 'network')
        const retryManual = code === 'network' && activeMode === 'dictation' && !fromWake && !retriedDictation
        const wakeDisconnected = code === 'network' && wake.current && (activeMode === 'wake' || fromWake)
        if (wakeDisconnected && Date.now() - started >= 8000) wakeNetworkRetries = 0
        const wakeDelay = wakeDisconnected ? wakeNetworkDelays[wakeNetworkRetries] : undefined
        if (!stopRequested && (retryLocal || retryManual || wakeDelay !== undefined)) {
          if (retryLocal) localFailed = true
          else if (retryManual) retriedDictation = true
          else wakeNetworkRetries++
          clearTimeout(limit)
          active = null
          setState('starting')
          try { recognition.abort() } catch { /* The failed service may already be closed. */ }
          restart = setTimeout(begin, retryLocal || retryManual ? 350 : wakeDelay)
          return
        }
        // A browser may support one-shot dictation while rejecting continuous recognition.
        if (code === 'service-not-allowed' && activeMode === 'wake' && continuousWake) {
          continuousWake = false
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
        endUnresponsiveRecognition()
      }
      function finishRecognition() {
        if (disposed || active !== recognition) return
        clearTimeout(limit)
        active = null
        const completed = !suspended && !failed && desired === 'dictation' && activeMode === 'dictation'
        const keepWaiting = !suspended && desired === 'dictation' && fromWake && !dictatedText &&
          wake.current && Date.now() < wakeDeadline
        if (activeMode === 'wake' && received) {
          wakeTail = wakeTailPattern.exec(lastTranscript)?.[1] ?? ''
          wakeTailAt = Date.now()
        }
        if (desired === 'dictation' && activeMode === 'dictation' && !keepWaiting) {
          desired = wake.current ? 'wake' : 'idle'
          awaitingWakeQuestion = false
          setDictating(false)
          stopRequested = false
        }
        if (activeMode === 'dictation' && !keepWaiting) handlers.current.onFinish(completed ? dictatedText : '', fromWake)
        if (suspended) { setState(wake.current ? 'paused' : 'idle'); return }
        if (desired === 'idle') { setState('idle'); return }
        fastEnds = !received && Date.now() - started < 1500 ? fastEnds + 1 : 0
        if (fastEnds >= 2 && desired === 'wake' && continuousWake) {
          continuousWake = false
          fastEnds = 0
        }
        if (fastEnds >= 3 && !keepWaiting) {
          disable('浏览器未能持续收听，语音唤醒已停止，可点击重新开启。')
          setState('idle')
          return
        }
        setState('starting')
        restart = setTimeout(begin, Math.max(keepWaiting ? 800 : 400, Math.min(400 * 2 ** fastEnds, 3000)))
      }
      recognition.onend = finishRecognition
      try { recognition.start() } catch (error) {
        active = null
        clearTimeout(limit)
        if (activeMode === 'wake' && continuousWake && error instanceof DOMException && error.name === 'NotSupportedError') {
          continuousWake = false
          begin()
          return
        }
        disable('语音识别启动失败，请点击重试。')
        setState('idle')
      }
    }
    const abortActive = () => {
      const outgoing = active
      if (!outgoing) return
      try { outgoing.abort() } catch { outgoing.onend?.() }
      if (active === outgoing) limit = setTimeout(() => outgoing.onend?.(), 750)
    }
    const request = (mode: Mode) => {
      if (mode === 'wake' && desired === 'wake') return
      desired = mode
      setDictating(mode === 'dictation')
      stopRequested = false
      retriedDictation = false
      awaitingWakeQuestion = false
      wakeTail = ''
      wakeNetworkRetries = 0
      fastEnds = 0
      clearTimeout(restart)
      clearTimeout(limit)
      if (active) {
        if (activeMode !== mode || mode === 'idle') {
          setState(mode === 'idle' ? 'idle' : 'starting')
          abortActive()
        }
      } else if (mode !== 'idle') begin()
      else setState('idle')
    }
    const updateVisibility = (hidden: boolean) => {
      suspended = hidden
      if (suspended) {
        clearTimeout(restart)
        clearTimeout(limit)
        desired = wake.current ? 'wake' : 'idle'
        awaitingWakeQuestion = false
        setDictating(false)
        stopRequested = false
        wakeTail = ''
        wakeNetworkRetries = 0
        abortActive()
        setState(wake.current ? 'paused' : 'idle')
      } else begin()
    }
    const visibility = () => updateVisibility(document.hidden)
    const pageHide = () => updateVisibility(true)
    control.current = {
      request,
      finish: () => {
        if (desired !== 'dictation') return
        if (!active || activeMode !== 'dictation') {
          request(wake.current ? 'wake' : 'idle')
          return
        }
        stopRequested = true
        requestStop?.()
      },
    }
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', pageHide)
    window.addEventListener('pageshow', visibility)
    if (wake.current) { desired = 'wake'; begin() }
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

  const setWake = (enabled: boolean) => {
    if (!supported) return
    if (wake.current === enabled) return
    wake.current = enabled
    setWakeEnabled(wake.current)
    setError('')
    control.current?.request(wake.current ? 'wake' : 'idle')
  }
  const toggleWake = () => setWake(!wake.current)
  const dictate = () => {
    if (!supported) return
    setError('')
    control.current?.request('dictation')
  }
  const stopDictation = () => control.current?.request(wake.current ? 'wake' : 'idle')
  const finishDictation = () => control.current?.finish()
  return { supported, state, dictating, wakeEnabled, error, toggleWake, enableWake: () => setWake(true), disableWake: () => setWake(false), dictate, stopDictation, finishDictation }
}
