export class AdminError extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

interface RequestOptions {
  body?: object
  signal?: AbortSignal
  timeoutMs?: number
}

export type AdminRequest = <T>(path: string, options?: RequestOptions) => Promise<T>

export const adminRequest: AdminRequest = async (path, { body, signal, timeoutMs = 12_000 } = {}) => {
  const timeout = AbortSignal.timeout(timeoutMs)
  const response = await fetch(`/deepcook-api/v1/ai/admin${path}`, {
    method: body ? 'POST' : 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  }).catch((error: unknown) => {
    if (signal?.aborted) throw error
    throw new AdminError('暂时无法连接管理服务，请重试。', 0)
  })
  const payload = await response.json().catch(() => null)
  if (!response.ok || payload === null) {
    throw new AdminError(typeof payload?.error === 'string' ? payload.error : '管理服务暂不可用。', response.status)
  }
  return payload
}

export interface TableInfo {
  name: string
  source: 'community' | 'ai'
  label: string
  write?: 'accounts' | 'records' | 'delete' | null
}
export type Column = { name: string; type: 'text' | 'integer' | 'boolean' | 'seconds' | 'milliseconds' | 'bytes' | 'date' }
export type Cell = string | number | null
export type RecordRow = Record<string, Cell>
export interface TableRows {
  table: string
  columns: Column[]
  rows: RecordRow[]
  page: number
  total: number
  size: number
  sort: string
  direction: 'asc' | 'desc'
}

export interface UsageRow {
  day: string
  requests: number
  completed: number
  failed: number
  cancelled: number
  usage_reported: number
  input_tokens: number
  output_tokens: number
}

export interface UsageData {
  configured: boolean
  paused: boolean
  model: string | null
  dailyLimit: number
  maximumDailyLimit: number
  today: string
  usage: UsageRow[]
  connection: {
    endpoint: string
    model: string
    hasKey: boolean
    providers: { endpoint: string; label: string; defaultModel: string }[]
  }
}

export interface ManagedUser {
  id: string
  username: string
  displayName: string | null
  createdAt: number
  activeSessions: number
  administrator: boolean
  enabled: boolean
  dailyLimit: number
  usedToday: number
}

export const number = new Intl.NumberFormat('zh-CN')
export const dateTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23',
})
export const errorMessage = (error: unknown) => error instanceof Error ? error.message : '操作失败，请重试。'
