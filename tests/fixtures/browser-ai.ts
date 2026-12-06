import type { Page } from '@playwright/test'
import { emptyCommunity } from '../../src/kitchen/community'
import { emptyUser } from '../../src/kitchen/domain'

export const aiReply = '可以先少放一点调料，再尝味调整。'
const account = { id: 'browser-ai-account', username: 'cook', name: '厨房朋友' }
const url = /^http:\/\/127\.0\.0\.1:4199\/deepcook-api\/v1\/(auth\/session|account\/data|ai\/chat|recipes\/[^/?]+)$/

export async function mockAi(
  page: Page,
  answer: (question: string) => { mode: 'reply' | 'revision'; text: string } = () => ({ mode: 'reply', text: aiReply }),
  configureUser?: (data: ReturnType<typeof emptyUser>) => void,
) {
  await page.addInitScript((hint) => {
    localStorage.setItem('deepcook-account-v1', JSON.stringify(hint))
  }, account)
  await page.route(url, async (route) => {
    const headers = {
      'Access-Control-Allow-Origin': 'http://127.0.0.1:4173',
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'authorization, content-type, x-deepcook-account',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    }
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers })
    } else if (route.request().url().endsWith('/auth/session')) {
      await route.fulfill({ headers, json: { account } })
    } else if (route.request().url().endsWith('/account/data')) {
      const data = emptyUser()
      data.foodSetup.completed = true
      configureUser?.(data)
      await route.fulfill({ headers, json: { account, revision: 0, data } })
    } else if (route.request().url().includes('/recipes/')) {
      const recipeId = decodeURIComponent(new URL(route.request().url()).pathname.split('/').at(-1)!)
      await route.fulfill({ headers, json: {
        ...emptyCommunity(recipeId),
        ratingCounts: Array<number>(10).fill(0),
        postCounts: { comment: 0, submission: 0 },
        cursors: { comment: null, submission: null },
      } })
    } else {
      const { question } = route.request().postDataJSON()
      const { mode, text } = answer(question)
      const events = [
        { type: 'start', requestId: '1234567890abcdef1234567890abcdef' },
        { type: 'route', mode },
        { type: 'delta', text: text.slice(0, 10) },
        { type: 'delta', text: text.slice(10) },
        { type: 'done', truncated: false },
      ]
      await route.fulfill({
        headers,
        contentType: 'application/x-ndjson; charset=utf-8',
        body: events.map((event) => JSON.stringify(event)).join('\n') + '\n',
      })
    }
  })
}
