import '@lichess-org/vosk-browser/dist/vosk.worker.js'

const fetchAsset = self.fetch.bind(self)
const archiveName = 'vosk-model-small-cn-0.22.tar.gz'

// Keep a stable Vosk cache key while serving two files under EdgeOne's per-file limit.
self.fetch = async (request, options) => {
  if (typeof request !== 'string' || !request.endsWith(`/${archiveName}`)) return fetchAsset(request, options)
  const base = new URL(request)
  const parts = ['00', '01'].map((part) => new URL(`vosk-model-small-cn-0.22-${part}.bin`, base))
  let reader
  return new Response(new ReadableStream({
    async pull(controller) {
      while (true) {
        if (!reader) {
          const url = parts.shift()
          if (!url) { controller.close(); return }
          const response = await fetchAsset(url)
          if (!response.ok || !response.body || response.headers.get('content-type')?.includes('text/html')) {
            throw new Error('Speech model part unavailable')
          }
          reader = response.body.getReader()
        }
        const { done, value } = await reader.read()
        if (!done) { controller.enqueue(value); return }
        reader = undefined
      }
    },
    cancel: () => reader?.cancel(),
  }), { headers: { 'Content-Type': 'application/gzip' } })
}
