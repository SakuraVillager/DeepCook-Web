import type { KaldiRecognizer, VoskClient } from '@lichess-org/vosk-browser'
import wasmUrl from '@lichess-org/vosk-browser/dist/vosk.wasm?url&no-inline'
import processorUrl from './localVoiceProcessor.js?url&no-inline'
import workerUrl from './localVoiceWorker.js?worker&url'
import type { Recognition } from './useBrowserVoice'

const joinChinese = (text: string) => text.trim().replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, '')
const audioRunning = (audio: AudioContext) => audio.state === 'running'

export function usesLocalVoice() {
  const browser = navigator.userAgent
  const appleMobile = /iPhone|iPad|iPod/.test(browser) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const windowsEdge = /Windows/.test(browser) && /Edg\//.test(browser)
  return (appleMobile || windowsEdge) && !!navigator.mediaDevices?.getUserMedia &&
    typeof AudioContext !== 'undefined' && typeof AudioWorkletNode !== 'undefined' &&
    typeof Worker !== 'undefined' && typeof WebAssembly !== 'undefined'
}

export function createLocalVoice() {
  const lifetime = new AbortController()
  let context: AudioContext | undefined
  let worklet: Promise<void> | undefined
  let client: VoskClient | undefined
  let model: Promise<VoskClient> | undefined

  function prepare() {
    try {
      context ??= new AudioContext()
      if (!audioRunning(context)) void context.resume().catch(() => {})
      return context
    } catch {
      return undefined
    }
  }

  function loadModel() {
    model ??= (async () => {
      const { VoskClient } = await import('@lichess-org/vosk-browser')
      lifetime.signal.throwIfAborted()
      const modelUrl = new URL('../assets/voice/vosk-model-small-cn-0.22.tar.gz', document.baseURI).href
      const loaded = new VoskClient({ modelUrl, workerUrl, wasmUrl, logLevel: -2 })
      client = loaded
      return new Promise<VoskClient>((resolve, reject) => {
        const failed = () => { cleanup(); reject(new Error('Could not load speech model')) }
        const timeout = setTimeout(failed, 180_000)
        const cleanup = () => {
          clearTimeout(timeout)
          lifetime.signal.removeEventListener('abort', failed)
        }
        lifetime.signal.addEventListener('abort', failed, { once: true })
        loaded.on('load', (event) => {
          cleanup()
          if (event.event === 'load' && event.result) resolve(loaded)
          else failed()
        })
        loaded.on('error', failed)
      })
    })().catch((error: unknown) => {
      client?.terminate()
      client = undefined
      model = undefined
      throw error
    })
    return model
  }

  function create(): Recognition {
    let stream: MediaStream | undefined
    let source: MediaStreamAudioSourceNode | undefined
    let capture: AudioWorkletNode | undefined
    let recognizer: KaldiRecognizer | undefined
    let finished = false
    let stopping = false
    let interrupted: ReturnType<typeof setTimeout> | undefined
    let lastFinalAt = 0
    const segments: string[] = []

    function releaseAudio() {
      clearTimeout(interrupted)
      context?.removeEventListener('statechange', checkCapture)
      for (const track of stream?.getTracks() ?? []) track.stop()
      stream = undefined
      if (capture) {
        capture.port.onmessage = null
        capture.port.close()
        capture.disconnect()
        capture = undefined
      }
      source?.disconnect()
      source = undefined
    }

    function finish() {
      if (finished) return
      finished = true
      releaseAudio()
      recognizer?.remove()
      recognition.onend?.()
    }

    function fail(code: string) {
      if (finished) return
      releaseAudio()
      recognition.onerror?.({ error: code })
      finish()
    }

    function checkCapture() {
      clearTimeout(interrupted)
      if (stopping || finished) return
      if (context?.state !== 'running') void context?.resume().catch(() => {})
      const track = stream?.getAudioTracks()[0]
      if (track?.muted || context?.state !== 'running') {
        interrupted = setTimeout(() => fail('local-interrupted'), 3500)
      }
    }

    function emit(text: string, final: boolean) {
      if (finished) return
      const transcript = joinChinese(text)
      if (transcript) {
        if (recognition.continuous && Date.now() - lastFinalAt > 4000) segments.length = 0
        if (final) {
          lastFinalAt = Date.now()
          segments.push(transcript)
          if (segments.length > 3) segments.shift()
        }
        const results = segments.map((value) => ({ 0: { transcript: value }, isFinal: true }))
        if (!final) results.push({ 0: { transcript }, isFinal: false })
        recognition.onresult?.({ resultIndex: results.length - 1, results })
      }
      if (final && stopping) {
        finish()
      }
    }

    async function start() {
      const audio = prepare()
      if (!audio) { fail('local-activation'); return }
      try {
        const input = await navigator.mediaDevices.getUserMedia({
          audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }, video: false,
        })
        if (finished) { input.getTracks().forEach((track) => track.stop()); return }
        stream = input
      } catch (error) {
        fail(error instanceof DOMException && error.name === 'NotAllowedError' ? 'not-allowed' : 'audio-capture')
        return
      }
      try {
        worklet ??= audio.audioWorklet.addModule(processorUrl).catch((error: unknown) => {
          worklet = undefined
          throw error
        })
        const [loaded] = await Promise.all([loadModel(), worklet])
        if (finished) return
        const input = stream
        if (!input?.active) { fail('local-interrupted'); return }
        if (!audioRunning(audio)) {
          await Promise.race([audio.resume(), new Promise<void>((resolve) => setTimeout(resolve, 1500))])
          if (finished) return
          if (!audioRunning(audio)) { fail('local-activation'); return }
        }
        recognizer = new loaded.KaldiRecognizer(audio.sampleRate)
        recognizer.on('partialresult', (message) => {
          if (message.event === 'partialresult') emit(message.result.partial, false)
        })
        recognizer.on('result', (message) => {
          if (message.event === 'result') emit(message.result.text, true)
        })
        recognizer.on('error', () => fail('local-interrupted'))
        capture = new AudioWorkletNode(audio, 'deepcook-microphone')
        capture.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
          recognizer?.acceptWaveformFloat(data, audio.sampleRate)
        }
        capture.onprocessorerror = () => fail('local-interrupted')
        source = audio.createMediaStreamSource(input)
        source.connect(capture).connect(audio.destination)
        for (const track of input.getAudioTracks()) {
          track.addEventListener('ended', () => fail('local-interrupted'))
          track.addEventListener('mute', checkCapture)
          track.addEventListener('unmute', checkCapture)
        }
        audio.addEventListener('statechange', checkCapture)
        recognition.onstart?.()
        if (!finished && !stopping) checkCapture()
      } catch {
        fail('local-load')
      }
    }

    const recognition: Recognition = {
      lang: 'zh-CN', continuous: false, interimResults: true,
      onstart: null, onresult: null, onerror: null, onend: null, onaudioend: null, onspeechend: null,
      start: () => { void start() },
      stop: () => {
        if (finished || stopping) return
        stopping = true
        releaseAudio()
        if (recognizer) recognizer.retrieveFinalResult()
        else finish()
      },
      abort: finish,
    }
    return recognition
  }

  return {
    create,
    prepare,
    loading: () => !client?.ready,
    dispose() {
      lifetime.abort()
      client?.terminate()
      client = undefined
      if (context) void context.close().catch(() => {})
    },
  }
}
