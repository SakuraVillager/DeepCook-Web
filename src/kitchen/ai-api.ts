import { endpoint, RequestError } from './api'
import type { FoodProfile, Recipe } from './types'

export const QUESTION_LIMIT = 1000
const clip = (value: string, limit: number) => Array.from(value).slice(0, limit).join('')

export interface AiMessage {
  role: 'user' | 'assistant'
  content: string
}
interface AiQuestion {
  question: string
  history: AiMessage[]
  recipe?: string
  revision?: string
  revisionStep?: number
  revisionIntent?: 'auto' | 'edit'
  revisionFormat?: 'inline'
  constraints?: string
}
type ReplyMode = 'reply' | 'revision'

function prepareQuestion(body: AiQuestion) {
  return JSON.stringify({
    ...body,
    history: body.history.map(({ role, content }) => ({ role, content: clip(content, 750) })),
  })
}

export function fitsAiQuestion(body: AiQuestion) {
  return new TextEncoder().encode(prepareQuestion(body)).length <= 40 * 1024
}

export function recipeForAi(recipe: Recipe, stepId?: string) {
  const ingredients = recipe.ingredients
    .map(({ name, amount }) => `${clip(name, 80)} ${clip(amount, 40)}`)
    .join('、')
  const describeStep = ({ order, title, text }: Recipe['steps'][number]) =>
    `${order}. ${clip(title, 64)} ${clip(text, 360)}`
  const step = recipe.steps.find(({ id }) => id === stepId)
  const details = [
    `菜谱：${clip(recipe.title, 120)}`,
    recipe.servings && recipe.servings !== '无' ? `配方份量：${clip(recipe.servings, 40)}` : '',
    step ? `目前阅读：${describeStep(step)}` : '',
    `材料：${clip(ingredients, 900)}`,
    `步骤：\n${recipe.steps.filter(({ id }) => id !== step?.id).map(describeStep).join('\n')}`,
  ]
  return clip(details.filter(Boolean).join('\n'), 3000)
}

export function constraintsForAi(profile: FoodProfile) {
  const constraints = [
    profile.allergens?.length ? `过敏或不耐受：${profile.allergens.join('、')}` : '',
    profile.diet ? `饮食方式：${profile.diet}` : '',
    profile.spice ? `辣度：${profile.spice}` : '',
    profile.avoided.length ? `避开的食材：${profile.avoided.join('、')}` : '',
    profile.tastes.length ? `喜欢的口味：${profile.tastes.join('、')}` : '',
    profile.cuisines.length ? `偏好的菜系：${profile.cuisines.join('、')}` : '',
  ]
  return clip(constraints.filter(Boolean).join('\n'), 600)
}

async function request(
  accountId: string,
  path: string,
  body?: string,
  signal?: AbortSignal,
) {
  if (!endpoint) throw new RequestError('当前没有配置小厨的云端服务。', 503)
  let response: Response
  try {
    response = await fetch(`${endpoint}/ai/${path}`, {
      method: body ? 'POST' : 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: {
        'X-DeepCook-Account': accountId,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body,
      signal,
    })
  } catch {
    throw new RequestError('暂时连不上 DeepCook 后端，请稍后重试。', 0)
  }
  if (!response.ok) {
    const data = await response.json().catch(() => null)
    throw new RequestError(
      typeof data?.error === 'string' ? data.error : '服务暂时不可用，请稍后重试。',
      response.status,
    )
  }
  return response
}

export async function askAi(
  accountId: string,
  body: AiQuestion,
  signal: AbortSignal,
  onDelta: (text: string, mode: ReplyMode) => void,
) {
  const response = await request(accountId, 'chat', prepareQuestion(body), signal)
  if (!response.body || !response.headers.get('Content-Type')?.startsWith('application/x-ndjson')) {
    throw new Error('小厨暂时无法回复，请稍后重试。')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let remaining = ''
  let received = false
  let mode: ReplyMode = body.revision && !body.revisionIntent ? 'revision' : 'reply'
  let requestId: string | undefined
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      remaining += decoder.decode(value, { stream: true })
      const lines = remaining.split('\n')
      remaining = lines.pop() ?? ''
      for (const line of lines) {
        if (!line.trim()) continue
        const event = JSON.parse(line)
        if (event.type === 'start' && typeof event.requestId === 'string' && /^[a-f0-9]{32}$/.test(event.requestId)) {
          requestId = event.requestId
        } else if (event.type === 'route' && body.revision && (event.mode === 'reply' || event.mode === 'revision')) {
          mode = event.mode
        } else if (event.type === 'delta' && typeof event.text === 'string') {
          received ||= Boolean(event.text.trim())
          onDelta(event.text, mode)
        } else if (event.type === 'error' && typeof event.message === 'string') {
          throw new RequestError(withAiRequestId(event.message, requestId), 503)
        } else if (event.type === 'done' && received) {
          return { truncated: event.truncated === true, mode, requestId }
        }
      }
    }
    throw new RequestError(received ? '小厨的回复中断了，可以重新发送。' : '小厨没有生成回复，请稍后重试。', 503)
  } finally {
    void reader.cancel().catch(() => {})
  }
}

export function withAiRequestId(message: string, requestId?: string) {
  return requestId ? `${message} 请求编号 ${requestId}` : message
}
