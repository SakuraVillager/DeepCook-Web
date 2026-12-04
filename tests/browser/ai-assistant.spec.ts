import { test, expect } from '@playwright/test'
import { aiReply as reply, mockAi } from '../fixtures/browser-ai'

test.beforeEach(async ({ page }) => { await mockAi(page) })

test('AI sends the current recipe and conversation to the DeepCook gateway', async ({ page }) => {
  const aiRequests: { url: string; payload: Record<string, unknown> | null }[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && /\/ai\/chat|chat\/completions|bigmodel\.cn/.test(request.url())) {
      aiRequests.push({ url: request.url(), payload: request.postDataJSON() })
    }
  })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/app/#/recipe/braised-pork')
  const launcher = page.getByRole('button', { name: '打开 AI 小厨' })
  await launcher.click()
  await page.getByRole('button', { name: '查看完整对话' }).click()
  const dialog = page.getByRole('dialog', { name: 'AI 小厨' })
  await expect(dialog).toContainText('正在翻阅「红烧肉」')
  await expect(dialog).toContainText('智谱 AI')
  await expect(dialog).toHaveAttribute('aria-modal', 'false')
  await dialog.getByRole('button', { name: /这道菜缺了材料怎么办/ }).click()
  await expect(dialog.locator('.is-assistant')).toHaveText(`小厨${reply}`)
  const input = dialog.getByRole('textbox', { name: '向 AI 小厨提问' })
  await input.fill('少油会影响口感吗？')
  await input.press('Enter')
  await expect(dialog.locator('.is-assistant')).toHaveCount(2)
  await expect(dialog.locator('.is-assistant').last()).toContainText(reply)
  // Reading and navigation keep working while the conversation stays open.
  const mainBox = (await page.locator('main').boundingBox())!
  const panelBox = (await dialog.boundingBox())!
  expect(mainBox.x + mainBox.width).toBeLessThan(panelBox.x)
  await page.getByRole('button', { name: '← 回到菜谱', exact: true }).click()
  await page.getByRole('searchbox').fill('红烧肉')
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('.is-assistant')).toHaveCount(2)
  expect(aiRequests).toHaveLength(2)
  expect(aiRequests.every(({ url }) => url === 'http://127.0.0.1:4199/deepcook-api/v1/ai/chat')).toBe(true)
  expect(aiRequests[0]?.payload?.revision).toContain('红烧肉')
  expect(aiRequests[0]?.payload?.revisionIntent).toBe('auto')
  expect(aiRequests[0]?.payload?.revisionFormat).toBe('inline')
  expect(aiRequests[0]?.payload).not.toHaveProperty('constraints')
  expect(aiRequests[1]?.payload?.history).toEqual([
    { role: 'user', content: '这道菜缺了材料怎么办？' },
    { role: 'assistant', content: reply },
  ])
  await input.focus()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: '向 AI 小厨提问' })).toBeFocused()
  await page.getByRole('button', { name: '查看完整对话' }).click()
  await expect(dialog.locator('.is-assistant')).toHaveCount(2)
  await dialog.getByRole('button', { name: '清空对话' }).click()
  await expect(dialog.locator('.k-ai-welcome')).toBeVisible()
  await expect(dialog.locator('.k-ai-message')).toHaveCount(0)
})

test('automatic revisions preview before saving and ask permission before leaving step reading', async ({ page }) => {
  const requests: Record<string, unknown>[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/ai/chat')) requests.push(request.postDataJSON())
  })
  const proposals: Record<string, object> = {
    '把这一步的肉块改成两厘米': { scope: 'step', step: { title: '处理五花肉', text: '把五花肉切成两厘米的小块。', cue: '' } },
    '帮我把整道菜改成两人份': { scope: 'recipe', suggestion: '可以使用两人份的配方。' },
    '把步骤标题缩短': { scope: 'step', step: { title: '切肉' } },
  }
  await mockAi(page, (question) => ({
    mode: 'reply',
    text: ['切成小块会更容易入味。', '```deepcook-revision', JSON.stringify(proposals[question]), '```', '切好的肉大小尽量一致。'].join('\n'),
  }))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/app/#/read/braised-pork/braised-pork-s1')
  await page.getByRole('button', { name: '打开 AI 小厨', exact: true }).click()
  const input = page.getByRole('textbox', { name: '向 AI 小厨提问' })
  await input.fill('把这一步的肉块改成两厘米')
  await input.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'AI 小厨' })
  const pagePreview = page.locator('main').getByRole('region', { name: '菜谱修改预览' })
  await expect(pagePreview.getByRole('button', { name: '手动编辑' })).toBeVisible()
  await expect(pagePreview).toContainText('把五花肉切成两厘米的小块。')
  await expect(dialog.getByRole('region', { name: '菜谱修改预览' })).toHaveCount(0)
  await expect(dialog).toContainText('切成小块会更容易入味。')
  await expect(dialog).toContainText('切好的肉大小尽量一致。')
  await expect(dialog).not.toContainText('deepcook-revision')
  await dialog.getByRole('button', { name: '查看修改' }).click()
  await expect(pagePreview).toBeFocused()
  await page.getByRole('button', { name: '查看完整对话' }).click()
  const question = dialog.getByRole('textbox', { name: '向 AI 小厨提问' })
  await question.fill('帮我把整道菜改成两人份')
  await question.press('Enter')
  await expect(dialog.getByRole('button', { name: '退出阅读并修改' })).toBeVisible()
  await expect(page).toHaveURL(/\/read\/braised-pork\/braised-pork-s1$/)
  await dialog.getByRole('button', { name: '留在阅读，给我建议' }).click()
  await expect(dialog.getByText('可以使用两人份的配方。')).toBeVisible()
  await question.fill('把步骤标题缩短')
  await question.press('Enter')
  await expect(dialog.getByText(/请求编号 1234567890abcdef1234567890abcdef/)).toBeVisible()
  expect(requests.map(({ revisionIntent, revisionStep }) => [revisionIntent, revisionStep])).toEqual([['auto', 1], ['auto', 1], ['auto', 1]])
})

test('AI dialog fits mobile and desktop screens and keeps its send controls visible', async ({ page }) => {
  test.setTimeout(90_000)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  for (const [width, height] of [[320, 740], [390, 844], [768, 1024], [1440, 1000]]) {
    await page.setViewportSize({ width, height })
    await page.goto('/app/#/discover')
    await page.getByRole('button', { name: '打开 AI 小厨' }).click()
    await page.getByRole('button', { name: '查看完整对话' }).click()
    const dialog = page.getByRole('dialog', { name: 'AI 小厨' })
    await expect(dialog.getByRole('button', { name: '发送消息' })).toBeInViewport()
    const rect = (await dialog.boundingBox())!
    expect(rect.x).toBeGreaterThanOrEqual(0)
    expect(rect.y).toBeGreaterThanOrEqual(0)
    expect(rect.x + rect.width).toBeLessThanOrEqual(width + 1)
    expect(rect.y + rect.height).toBeLessThanOrEqual(height + 1)
    if (width < 600) expect(rect.height).toBeLessThan(height * .65)
    await expect(dialog.getByRole('form').getByRole('button', { name: '关闭', exact: true })).toBeInViewport()
    await page.screenshot({ path: test.info().outputPath(`ai-${width}.png`) })
    await dialog.getByRole('button', { name: '关闭', exact: true }).click()
    await page.getByRole('button', { name: '收起小厨输入框' }).click()
  }
})

test('desktop cooking steps and conversation remain usable side by side', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/app/#/read/braised-pork/braised-pork-s1')
  await page.getByRole('button', { name: '打开 AI 小厨' }).click()
  await page.getByRole('button', { name: '查看完整对话' }).click()
  const dialog = page.getByRole('dialog', { name: 'AI 小厨' })
  const next = page.locator('.k-reader__footer').getByRole('button', { name: /下一步/ })
  const panelBox = (await dialog.boundingBox())!
  const nextBox = (await next.boundingBox())!
  expect(nextBox.x + nextBox.width).toBeLessThan(panelBox.x)
  await next.click()
  await expect(page).toHaveURL(/braised-pork-s2$/)
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('正在翻阅「红烧肉」')
  await page.screenshot({ path: test.info().outputPath('ai-reading-desktop.png') })
})

test('sending from the capsule opens the conversation while recipes stay interactive', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    const fetchReal = window.fetch
    window.fetch = (input, options) => {
      if (!String(input).endsWith('/ai/chat')) return fetchReal(input, options)
      return Promise.resolve(new Response(new ReadableStream({
        start(controller) {
          const sendEvent = (event: object) => controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + '\n'))
          Object.assign(window, {
            pushChatChunk: (text: string) => sendEvent({ type: 'delta', text }),
            finishChat: () => { sendEvent({ type: 'done' }); controller.close() },
          })
          sendEvent({ type: 'start' })
        },
      }), { headers: { 'Content-Type': 'application/x-ndjson' } }))
    }
  })
  await page.goto('/app/#/recipe/braised-pork')
  const launcher = page.getByRole('button', { name: '打开 AI 小厨', exact: true })
  await expect(launcher).not.toContainText('↗')
  await launcher.click()
  const capsule = page.getByRole('form', { name: '小厨胶囊输入框' })
  const input = capsule.getByRole('textbox', { name: '向 AI 小厨提问' })
  await expect(input).toBeFocused()
  await expect(page.getByRole('dialog', { name: 'AI 小厨' })).toHaveCount(0)
  await expect(capsule.getByRole('button', { name: '发送消息' })).toBeDisabled()
  const capsuleHeight = (await page.locator('.k-ai-capsule').boundingBox())!.height
  await input.fill('可以换一种调料吗？')
  await capsule.getByRole('button', { name: '发送消息' }).click()
  const dialog = page.getByRole('dialog', { name: 'AI 小厨' })
  const log = dialog.getByRole('log')
  await expect(log).toBeFocused()
  await expect(log.getByText('小厨思考中')).toBeVisible()
  const thinkingHeight = (await dialog.boundingBox())!.height
  expect(thinkingHeight).toBeGreaterThan(capsuleHeight)
  await page.evaluate((chunk) => (window as any).pushChatChunk(chunk), reply.repeat(18))
  await expect(log.locator('.is-assistant')).toContainText(reply)
  await expect.poll(async () => (await dialog.boundingBox())!.height).toBeGreaterThan(thinkingHeight)
  await page.evaluate((chunk) => (window as any).pushChatChunk(chunk), reply.repeat(100))
  await expect.poll(() => log.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true)
  const cappedHeight = (await dialog.boundingBox())!.height
  await log.evaluate((node) => { node.scrollTop = 0 })
  await expect.poll(() => log.evaluate((node) => node.scrollTop)).toBe(0)
  await page.evaluate((chunk) => (window as any).pushChatChunk(chunk), reply.repeat(100))
  await page.evaluate(() => (window as any).finishChat())
  await expect(dialog.getByRole('button', { name: '发送消息' })).toBeVisible()
  expect((await dialog.boundingBox())!.height).toBe(cappedHeight)
  expect(await log.evaluate((node) => node.scrollTop)).toBe(0)
  await page.getByRole('button', { name: '← 回到菜谱', exact: true }).click()
  await page.getByRole('searchbox').fill('鸡蛋')
  await expect(dialog).toBeVisible()
  await expect(page.locator('.k-ai-message.is-user')).toHaveText('你可以换一种调料吗？')
  await expect(page.locator('.k-ai-message.is-assistant')).toHaveCount(1)
  await page.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(input).toBeFocused()
  await input.fill('收起后保留草稿')
  await input.press('Escape')
  await expect(capsule).toHaveCount(0)
  await expect(launcher).toBeFocused()
  await launcher.click()
  await expect(input).toHaveValue('收起后保留草稿')
})

test('the compact capsule and both right-side buttons fit phone, tablet and desktop screens', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  for (const [width, height] of [[320, 740], [390, 844], [768, 1024], [1440, 1000]]) {
    await page.setViewportSize({ width, height })
    await page.goto('/app/#/discover')
    await page.getByRole('button', { name: '打开 AI 小厨', exact: true }).click()
    const capsule = page.getByRole('form', { name: '小厨胶囊输入框' })
    const box = (await capsule.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(width)
    await expect(capsule.getByRole('textbox')).toBeFocused()
    await expect(capsule.getByRole('button', { name: '发送消息' })).toBeInViewport()
    await expect(capsule.getByRole('button', { name: '语音输入', exact: true })).toBeInViewport()
    await page.screenshot({ path: test.info().outputPath(`capsule-${width}.png`) })
    await page.getByRole('button', { name: '收起小厨输入框' }).click()
  }
})
