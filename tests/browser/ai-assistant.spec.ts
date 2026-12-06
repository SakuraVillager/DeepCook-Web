import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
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
  await expect(page.getByRole('heading', { name: '红烧肉', exact: true })).toBeVisible()
  const mainBox = await page.locator('main').boundingBox()
  const launcher = page.getByRole('button', { name: '打开 AI 小厨' })
  await launcher.click()
  await page.getByRole('button', { name: '查看完整对话' }).click()
  const dialog = page.getByRole('dialog', { name: 'AI 小厨' })
  await expect(dialog).not.toContainText('正在翻阅')
  await expect(dialog).not.toContainText('智谱 AI')
  await expect(dialog.getByRole('button', { name: '改菜谱', exact: true })).toHaveCount(0)
  await expect(dialog).toHaveAttribute('aria-modal', 'false')
  await dialog.getByRole('button', { name: /这道菜缺了材料怎么办/ }).click()
  await expect(dialog.locator('.is-assistant')).toHaveText(`小厨${reply}`)
  const input = dialog.getByRole('textbox', { name: '向 AI 小厨提问' })
  await input.fill('少油会影响口感吗？')
  await input.press('Enter')
  await expect(dialog.locator('.is-assistant')).toHaveCount(2)
  await expect(dialog.locator('.is-assistant').last()).toContainText(reply)
  // Reading and navigation keep working while the conversation stays open.
  expect(await page.locator('main').boundingBox()).toMatchObject({ x: mainBox!.x, width: mainBox!.width })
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
  const step = page.getByRole('article', { name: '当前步骤正文' })
  await expect(step.locator('.k-reader__instruction ins')).toContainText('把五花肉切成两厘米的小块。')
  await expect(step.locator('.k-reader__instruction del')).toBeVisible()
  await expect(step.getByRole('button', { name: '保存菜谱' })).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: '手动编辑' })).toBeVisible()
  await expect(dialog.locator('.k-ai-recipe-context')).toHaveText('正在翻阅「红烧肉」')
  await expect(dialog).toContainText('切成小块会更容易入味。')
  await expect(dialog).toContainText('切好的肉大小尽量一致。')
  await expect(dialog).not.toContainText('deepcook-revision')
  await dialog.getByRole('button', { name: '查看修改' }).click()
  await expect(step.locator('h1 [data-ai-change]')).toBeFocused()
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
    await expect(dialog.getByRole('form').getByRole('button', { name: '关闭小厨', exact: true })).toBeInViewport()
    await page.screenshot({ path: test.info().outputPath(`ai-${width}.png`) })
    await dialog.getByRole('button', { name: '关闭小厨', exact: true }).click()
    await expect(page.getByRole('button', { name: '打开 AI 小厨', exact: true })).toBeVisible()
  }
})

test('opening the assistant leaves the cooking page layout in place', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/app/#/read/braised-pork/braised-pork-s1')
  const next = page.locator('.k-reader__footer').getByRole('button', { name: /下一步/ })
  await expect(next).toBeVisible()
  const before = await next.boundingBox()
  await page.getByRole('button', { name: '打开 AI 小厨' }).click()
  await page.getByRole('button', { name: '查看完整对话' }).click()
  const dialog = page.getByRole('dialog', { name: 'AI 小厨' })
  expect(await next.boundingBox()).toEqual(before)
  await next.click()
  await expect(page).toHaveURL(/braised-pork-s2$/)
  await expect(dialog).toBeVisible()
  await expect(dialog).not.toContainText('正在翻阅')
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
  await dialog.getByRole('button', { name: '缩回胶囊' }).click()
  await expect(dialog).toHaveCount(0)
  expect((await page.locator('.k-ai-capsule').boundingBox())!.height).toBe(capsuleHeight)
  await capsule.getByRole('button', { name: '查看完整对话' }).click()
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
  await dialog.getByRole('button', { name: '缩回胶囊' }).click()
  await expect(input).toBeFocused()
  await input.fill('收起后保留草稿')
  await input.press('Escape')
  await expect(capsule).toHaveCount(0)
  await expect(launcher).toBeFocused()
  await launcher.click()
  await expect(input).toHaveValue('收起后保留草稿')
})

test('the compact capsule and both right-side buttons fit phone, tablet and desktop screens', async ({ page }) => {
  const glyphPaths = [...readFileSync(new URL('../../public/favicon.svg', import.meta.url), 'utf8').matchAll(/<path [^>]*d="([^"]+)"/g)]
    .map((match) => match[1]!)
  const [, hat, bands] = glyphPaths
  await page.emulateMedia({ reducedMotion: 'reduce' })
  for (const [width, height] of [[320, 740], [390, 844], [768, 1024], [1440, 1000]]) {
    await page.setViewportSize({ width, height })
    await page.goto('/app/#/discover')
    const launcher = page.getByRole('button', { name: '打开 AI 小厨', exact: true })
    await expect(launcher.locator('svg path')).toHaveAttribute('d', `${hat} ${bands}`)
    await expect(launcher.locator('svg path')).toHaveAttribute('fill', '#fff')
    await expect(launcher).toHaveCSS('background-color', 'rgb(0, 0, 0)')
    const avatar = page.locator('.header-account__avatar svg')
    await expect(avatar.locator('path').first()).toHaveAttribute('d', hat!)
    await expect(avatar.locator('path').first()).toHaveAttribute('stroke', '#805600')
    await expect(avatar.locator('path').first()).toHaveAttribute('fill', 'none')
    await expect(avatar.locator('path').last()).toHaveAttribute('d', bands!)
    if (width === 390) await page.screenshot({ path: test.info().outputPath('monochrome-marks.png') })
    await launcher.click()
    const capsule = page.getByRole('form', { name: '小厨胶囊输入框' })
    const box = (await capsule.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(width)
    await expect(capsule.getByRole('textbox')).toBeFocused()
    await expect(capsule.getByRole('button', { name: '发送消息' })).toBeInViewport()
    await expect(capsule.getByRole('button', { name: '语音输入', exact: true })).toBeInViewport()
    const send = capsule.getByRole('button', { name: '发送消息' })
    const voice = capsule.getByRole('button', { name: '语音输入', exact: true })
    const sendBox = (await send.boundingBox())!
    expect((await voice.boundingBox())!.x - sendBox.x - sendBox.width).toBeGreaterThanOrEqual(7)
    await capsule.getByRole('textbox').fill('少油可以吗？')
    const background = await send.evaluate((button) => getComputedStyle(button).backgroundColor)
    await send.hover()
    await expect(send).toHaveCSS('background-color', background)
    await expect(send).not.toHaveCSS('box-shadow', 'none')
    await page.screenshot({ path: test.info().outputPath(`capsule-${width}.png`) })
    await page.getByRole('button', { name: '关闭小厨', exact: true }).click()
  }
})

test('whole recipe edits mark the original ingredient cells and steps in place', async ({ page }) => {
  const patch = {
    ingredients: [
      { from: 1, name: '猪五花肉', amount: '500 克' },
      { from: 3, name: '冰糖', amount: '15 克（约 7 块）' },
      { from: null, name: '桂皮', amount: '1 小块' },
    ],
    steps: [{ from: 1, title: '处理五花肉', text: '把五花肉切成四厘米的方块。', cue: '' }],
  }
  await mockAi(page, () => ({ mode: 'reply', text: ['已生成修改。', '```deepcook-revision', JSON.stringify(patch), '```'].join('\n') }))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/app/#/recipe/braised-pork')
  await page.getByRole('button', { name: '打开 AI 小厨', exact: true }).click()
  const input = page.getByRole('textbox', { name: '向 AI 小厨提问' })
  await input.fill('调整材料和做法')
  await input.press('Enter')
  const ingredients = page.locator('#ingredients .k-ingredients')
  const pork = ingredients.getByRole('listitem').filter({ hasText: '猪五花肉' })
  await expect(pork.locator('del')).toContainText('约 3~4 斤')
  await expect(pork.locator('ins')).toContainText('500 克')
  await expect(ingredients.locator('del').filter({ hasText: '姜' })).toBeVisible()
  await expect(ingredients.locator('ins').filter({ hasText: '桂皮' })).toBeVisible()
  await expect(ingredients.getByRole('listitem').filter({ hasText: '冰糖' }).locator('ins, del')).toHaveCount(0)
  await expect(page.locator('#steps .k-method li').first().locator('p ins')).toContainText('把五花肉切成四厘米的方块。')
  await expect(page.locator('main').getByRole('button', { name: '保存菜谱' })).toHaveCount(0)
  const dialog = page.getByRole('dialog', { name: 'AI 小厨' })
  await expect(dialog.getByRole('button', { name: '保存菜谱' })).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await dialog.getByRole('button', { name: '查看修改' }).click()
  await expect(dialog).toHaveCount(0)
  const review = page.getByRole('group', { name: '查看菜谱修改' })
  const previous = review.getByRole('button', { name: '上一处修改' })
  const next = review.getByRole('button', { name: '下一处修改' })
  await expect(previous).toBeDisabled()
  await expect(next).toBeEnabled()
  await expect(review.getByRole('button', { name: '保存菜谱' })).toBeVisible()
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(page.getByRole('textbox', { name: '向 AI 小厨提问' })).toBeInViewport()
    const row = (await review.boundingBox())!
    const first = (await previous.boundingBox())!
    for (const button of await review.getByRole('button').all()) {
      await expect(button).toBeInViewport({ ratio: 1 })
      const box = (await button.boundingBox())!
      expect(box.x + box.width).toBeLessThan(row.x + row.width)
      expect(box.y).toBeCloseTo(first.y, 0)
    }
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: test.info().outputPath('capsule-review-mobile.png') })
  await next.click()
  await expect(previous).toBeEnabled()
  await previous.click()
  await expect(previous).toBeDisabled()
  await review.getByRole('button', { name: '放弃' }).click()
  await expect(review).toHaveCount(0)
  await expect(ingredients.locator('ins, del')).toHaveCount(0)
  await expect(page.locator('#steps ins, #steps del')).toHaveCount(0)
})

test('the capsule expands, drags and reopens at its saved position while the launcher snaps to an edge', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1120, height: 800 })
  await page.goto('/app/#/discover')
  const launcher = page.getByRole('button', { name: '打开 AI 小厨', exact: true })
  await launcher.click()
  const capsule = page.locator('.k-ai-capsule')
  const grip = page.getByRole('button', { name: '移动小厨对话框' })
  const gripBox = (await grip.boundingBox())!
  await page.mouse.move(gripBox.x + gripBox.width / 2, gripBox.y + gripBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(480, 235, { steps: 8 })
  await page.mouse.up()
  const moved = (await capsule.boundingBox())!
  expect(moved.x).toBeGreaterThan(35)
  expect(moved.x + moved.width).toBeLessThan(1120 - 35)
  expect(moved.y).toBeLessThan(260)

  await page.getByRole('button', { name: '关闭小厨', exact: true }).click()
  const ball = (await launcher.boundingBox())!
  expect(ball.x).toBeLessThan(60)
  expect(ball.y + ball.height).toBeCloseTo(moved.y + moved.height, 0)
  await page.reload()
  await expect(launcher).toBeVisible()
  await launcher.click()
  const restored = (await capsule.boundingBox())!
  expect(restored.x).toBeCloseTo(moved.x, 0)
  expect(restored.y).toBeCloseTo(moved.y, 0)

  await page.getByRole('button', { name: '查看完整对话' }).click()
  const dialog = page.getByRole('dialog', { name: 'AI 小厨' })
  const expanded = (await dialog.boundingBox())!
  expect(expanded.height).toBeGreaterThan(restored.height)
  expect(expanded.y).toBeGreaterThanOrEqual(0)
  expect(expanded.y + expanded.height).toBeLessThanOrEqual(800)

  await dialog.getByRole('button', { name: '缩回胶囊' }).click()
  await expect(dialog).toHaveCount(0)
  await page.getByRole('button', { name: '关闭小厨', exact: true }).click()
  const left = (await launcher.boundingBox())!
  await page.mouse.move(left.x + left.width / 2, left.y + left.height / 2)
  await page.mouse.down()
  await page.mouse.move(1100, 500, { steps: 10 })
  await page.mouse.up()
  await expect(launcher).toBeVisible()
  const snapped = (await launcher.boundingBox())!
  expect(1120 - (snapped.x + snapped.width)).toBeLessThan(60)
})

test('opening and closing stay anchored throughout the animation with a multiline draft', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => localStorage.setItem('deepcook-assistant-position', JSON.stringify({ center: .4, bottom: .64 })))
  await page.goto('/app/#/recipe/braised-pork')
  const shell = page.locator('#ai-assistant-panel')
  await page.getByRole('button', { name: '打开 AI 小厨', exact: true }).click()
  await expect(shell).toHaveCSS('width', '354px')
  const input = page.getByRole('textbox', { name: '向 AI 小厨提问' })
  const draft = '这一段草稿要保留，足够长才能在手机上换行。'.repeat(12)
  await input.fill(draft)
  await expect.poll(() => shell.evaluate((element) => element.offsetHeight)).toBeGreaterThan(80)
  await expect.poll(() => shell.evaluate((element) =>
    element.getBoundingClientRect().height - element.querySelector('form')!.getBoundingClientRect().height,
  )).toBe(0)

  async function capture(control: string) {
    return shell.evaluate(async (element, control) => {
      const measure = () => {
        const { x, bottom, width, height } = element.getBoundingClientRect()
        return { x, bottom, width, height, radius: getComputedStyle(element).borderRadius }
      }
      const before = measure()
      element.querySelector<HTMLButtonElement>(control)!.click()
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      const transitions = element.getAnimations().filter((animation): animation is CSSTransition =>
        animation instanceof CSSTransition && ['width', 'height'].includes(animation.transitionProperty))
      for (const transition of transitions) transition.pause()
      await Promise.all(transitions.map((transition) => transition.ready))
      const frames = [0, .25, .5, .75, 1].map((progress) => {
        for (const transition of transitions) transition.currentTime = Number(transition.effect?.getTiming().duration) * progress
        return measure()
      })
      for (const transition of transitions) transition.finish()
      return { before, frames }
    }, control)
  }

  const expanded = await capture('.k-ai-quick__history')
  const collapsed = await capture('.k-ai-quick__history')
  const closed = await capture('.k-ai-quick__close')
  const reopened = await capture('.k-ai-launcher')
  for (const { before, frames } of [expanded, collapsed, closed, reopened]) {
    expect(frames[0]!.height).toBeCloseTo(before.height, 1)
    expect(frames[0]!.width).toBeCloseTo(before.width, 1)
    for (const frame of frames) {
      expect(frame.x).toBeCloseTo(before.x, 1)
      expect(frame.bottom).toBeCloseTo(before.bottom, 1)
      expect(frame.radius).toBe(before.radius)
    }
    const halfway = frames[2]!
    const end = frames[4]!
    expect(halfway.height).toBeGreaterThan(Math.min(before.height, end.height) + 4)
    expect(halfway.height).toBeLessThan(Math.max(before.height, end.height) - 4)
  }
  expect(closed.frames[2]!.width).toBeGreaterThan(56)
  expect(closed.frames[2]!.width).toBeLessThan(354)
  expect(closed.frames[4]!.width).toBe(56)
  expect(reopened.frames[4]!.width).toBe(354)
  await expect(input).toHaveValue(draft)
})

test('the same capsule opens and returns with a fixed corner radius, sharing recipe and food profile by default', async ({ page }) => {
  await mockAi(page, undefined, (data) => {
    data.foodSetup.profile.allergens = ['花生']
    data.foodSetup.profile.cuisines = ['粤菜']
    data.profile.likes = ['清淡']
  })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/app/#/recipe/braised-pork')
  const shell = page.locator('#ai-assistant-panel')
  const firstShell = (await shell.elementHandle())!
  const launcher = page.getByRole('button', { name: '打开 AI 小厨', exact: true })
  await expect(launcher).toBeVisible()
  const initialRadius = await shell.evaluate((element) => getComputedStyle(element).borderRadius)
  const initial = (await shell.boundingBox())!
  await launcher.click()
  await expect.poll(async () => (await shell.boundingBox())!.width).toBeGreaterThan(initial.width)
  expect(await firstShell.evaluate((element) => element === document.getElementById('ai-assistant-panel'))).toBe(true)
  await expect(shell).toHaveCSS('border-radius', initialRadius)

  await page.getByRole('button', { name: '查看完整对话' }).click()
  const dialog = page.getByRole('dialog', { name: 'AI 小厨' })
  const recipe = dialog.getByRole('checkbox', { name: '附带当前菜谱' })
  const constraints = dialog.getByRole('checkbox', { name: '附带我的饮食偏好或限制' })
  await expect(recipe).toBeChecked()
  await expect(constraints).toBeChecked()
  const input = dialog.getByRole('textbox', { name: '向 AI 小厨提问' })
  const chat = /\/ai\/chat$/
  await input.fill('有什么建议？')
  const request = page.waitForRequest((value) => value.method() === 'POST' && chat.test(value.url()))
  await input.press('Enter')
  const sent = (await request).postDataJSON()
  expect(sent.revision).toContain('红烧肉')
  expect(sent.constraints).toContain('过敏或不耐受：花生')
  expect(sent.constraints).toContain('喜欢的口味：清淡')
  expect(sent.constraints).toContain('偏好的菜系：粤菜')
  await expect(dialog.getByRole('button', { name: '发送消息' })).toBeVisible()
  await recipe.uncheck()
  await constraints.uncheck()
  await input.fill('再给我一个建议')
  const nextRequest = page.waitForRequest((value) => value.method() === 'POST' && chat.test(value.url()))
  await input.press('Enter')
  const unshared = (await nextRequest).postDataJSON()
  expect(unshared).not.toHaveProperty('recipe')
  expect(unshared).not.toHaveProperty('revision')
  expect(unshared).not.toHaveProperty('constraints')

  const close = dialog.getByRole('button', { name: '关闭小厨', exact: true })
  const closeBox = (await close.boundingBox())!
  const crossBox = (await close.locator('svg').boundingBox())!
  expect(crossBox.x + crossBox.width / 2).toBeCloseTo(closeBox.x + closeBox.width / 2, 1)
  expect(crossBox.y + crossBox.height / 2).toBeCloseTo(closeBox.y + closeBox.height / 2, 1)
  await close.click()
  await expect(launcher).toBeFocused()
  await expect.poll(async () => (await shell.boundingBox())!.width).toBe(initial.width)
  expect(await firstShell.evaluate((element) => element === document.getElementById('ai-assistant-panel'))).toBe(true)
  await expect(shell).toHaveCSS('border-radius', initialRadius)
})
