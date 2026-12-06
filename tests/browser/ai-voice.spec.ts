import { test, expect, type Page } from '@playwright/test'
import { aiReply, mockAi } from '../fixtures/browser-ai'

test.beforeEach(async ({ page }) => { await mockAi(page) })

// Exercise browser events deterministically without recording real audio or contacting a service.
const mockSpeech = `
(() => {
  const voice = window.__voice = { instances: [], starts: 0, aborts: 0 };
  class Speech {
    constructor() { voice.instances.push(this); }
    start() { this.listening = true; voice.starts++; this.onstart?.(); }
    stop() { this.listening = false; this.onend?.(); }
    abort() { this.listening = false; voice.aborts++; setTimeout(() => this.onend?.(), 0); }
  }
  window.SpeechRecognition = Speech;
  window.webkitSpeechRecognition = undefined;
  voice.result = (parts, final = false) => {
    const instance = voice.instances.at(-1);
    instance.onresult?.({ resultIndex: Math.max(0, parts.length - 1), results: parts.map(text => ({ 0: { transcript: text }, isFinal: final })) });
  };
  voice.end = () => voice.instances.at(-1).onend?.();
  voice.speechEnd = () => voice.instances.at(-1).onspeechend?.();
  voice.error = (error) => {
    const instance = voice.instances.at(-1);
    instance.onerror?.({ error }); instance.onend?.();
  };
})();`

async function open(page: Page) {
  await page.addInitScript({ content: mockSpeech })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/app/#/recipe/braised-pork')
  await page.getByRole('button', { name: '打开 AI 小厨' }).click()
  await page.getByRole('button', { name: '查看完整对话' }).click()
}
async function result(page: Page, ...parts: string[]) {
  await page.evaluate((texts) => (window as any).__voice.result(texts), parts)
}
const input = (page: Page) => page.getByRole('textbox', { name: '向 AI 小厨提问' })
const starts = (page: Page) => page.evaluate(() => (window as any).__voice.starts as number)

test('expanded chat keeps browser dictation editable until the user sends it', async ({ page }) => {
  await open(page)
  await input(page).fill('请问：')
  await page.getByRole('button', { name: '语音输入', exact: true }).click()
  await expect(page.getByRole('button', { name: '结束语音输入', exact: true })).toBeVisible()
  await result(page, '番')
  await expect(input(page)).toHaveValue('请问： 番')
  await result(page, '番茄怎么切？')
  await expect(input(page)).toHaveValue('请问： 番茄怎么切？')
  await expect(page.locator('.k-ai-message')).toHaveCount(0)
  await page.evaluate(() => (window as any).__voice.speechEnd())
  await expect(page.getByRole('button', { name: '语音输入', exact: true })).toBeVisible()
  await expect(input(page)).toHaveValue('请问： 番茄怎么切？')
  await page.evaluate(() => (window as any).__voice.end())
  await expect(page.locator('.k-ai-message')).toHaveCount(0)
  await input(page).fill('番茄怎么去皮？')
  await page.getByRole('button', { name: '发送消息' }).click()
  await expect(page.locator('.k-ai-message.is-user')).toHaveText('你番茄怎么去皮？')
  await expect(page.locator('.k-ai-message.is-assistant')).toContainText(aiReply)
})

test('wake speech in the expanded chat appends to its draft without replacing the panel', async ({ page }) => {
  await open(page)
  await input(page).fill('请问：')
  await page.getByRole('button', { name: '语音唤醒', exact: true }).click()
  await result(page, '小厨小厨，可以少放盐吗？')
  await expect(input(page)).toHaveValue('请问： 可以少放盐吗？')
  await expect(page.getByRole('dialog', { name: 'AI 小厨' })).toBeVisible()
  await expect(page.locator('.k-ai-orb')).toHaveCount(0)
  await page.getByRole('button', { name: '结束语音输入', exact: true }).click()
  await expect(input(page)).toHaveValue('请问： 可以少放盐吗？')
  await expect(page.locator('.k-ai-message')).toHaveCount(0)
})

test('standalone typed and spoken commands close chat without an AI request or losing a draft', async ({ page }) => {
  const questions: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/ai/chat'))
      questions.push(request.postDataJSON().question)
  })
  await open(page)
  const dialog = page.getByRole('dialog', { name: 'AI 小厨' })
  const launcher = page.getByRole('button', { name: '打开 AI 小厨', exact: true })
  await input(page).fill('怎么关闭对话页面？')
  await input(page).press('Enter')
  await expect(dialog.locator('.is-assistant')).toContainText(aiReply)
  await input(page).fill('请关闭聊天框。')
  await input(page).press('Enter')
  await expect(dialog).toHaveCount(0)
  await expect(launcher).toHaveAttribute('aria-expanded', 'false')
  await launcher.click()
  await expect(input(page)).toHaveValue('')
  await page.getByRole('button', { name: '查看完整对话' }).click()

  await input(page).fill('还没写完的草稿')
  await page.getByRole('button', { name: '语音输入', exact: true }).click()
  await page.evaluate(() => (window as any).__voice.result(['关闭对话页面！'], true))
  await expect(dialog).toHaveCount(0)
  await expect(launcher).toHaveAttribute('aria-expanded', 'false')
  await launcher.click()
  await expect(input(page)).toHaveValue('还没写完的草稿')
  expect(questions).toEqual(['怎么关闭对话页面？'])
})

test('wake word becomes a breathing orb, expands with live text, then automatically sends and shows the reply', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: '语音唤醒', exact: true }).click()
  await expect.poll(() => starts(page)).toBe(1)
  await page.getByRole('button', { name: '关闭小厨', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const launcher = await page.getByRole('button', { name: '打开 AI 小厨', exact: true }).boundingBox()
  await result(page, '今天的天气很好')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await result(page, '今天的天气很好', '小厨，', '小厨')
  await expect(page.getByRole('dialog', { name: 'AI 小厨' })).toHaveCount(0)
  const orb = page.getByRole('button', { name: '打开 AI 小厨对话', exact: true })
  await expect(orb).toHaveClass(/is-listening/)
  await expect(orb).not.toHaveClass(/has-text/)
  const capsule = page.locator('.k-ai-capsule')
  const waiting = (await orb.boundingBox())!
  expect(waiting.width).toBe(launcher!.width)
  expect(waiting.height).toBe(launcher!.height)
  expect(waiting.y).toBe(launcher!.y)
  await expect(capsule).toHaveCSS('height', `${waiting.height}px`)
  await page.screenshot({ path: test.info().outputPath('voice-orb-waiting.png') })
  await result(page, '今天的天气很好', '小厨，', '小厨', '红烧肉可以少放糖吗？')
  await expect(orb).toContainText('红烧肉可以少放糖吗？')
  await expect(orb).toHaveClass(/has-text/)
  const transcribing = (await orb.boundingBox())!
  expect(transcribing.width).toBeGreaterThan(100)
  expect(transcribing.height).toBe(waiting.height)
  expect(transcribing.y).toBe(waiting.y)
  await expect(capsule).toHaveCSS('height', `${waiting.height}px`)
  await page.screenshot({ path: test.info().outputPath('voice-orb-transcript.png') })
  await result(page, '今天的天气很好', '小厨，', '小厨', '红烧肉可以少放糖吗？')
  await expect(orb).toContainText('红烧肉可以少放糖吗？')
  await expect(page.locator('.k-ai-message')).toHaveCount(0)
  await page.evaluate(() => (window as any).__voice.speechEnd())
  await expect(page.getByRole('dialog', { name: 'AI 小厨' }).locator('.is-assistant')).toContainText(aiReply)
  await expect.poll(() => starts(page)).toBe(2)
  await page.getByRole('button', { name: '语音唤醒', exact: true }).click()
  await expect.poll(() => page.evaluate(() => (window as any).__voice.aborts as number)).toBe(1)
  await expect(page.getByRole('button', { name: '语音唤醒', exact: true })).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByRole('dialog', { name: 'AI 小厨' })).toBeVisible()
  await expect(page.locator('.k-ai-message.is-user')).toHaveText('你红烧肉可以少放糖吗？')
  await expect(page.locator('.k-ai-message.is-assistant')).toHaveCount(1)
})

test('wake dictation keeps recognized text when the service reports a network error at the end', async ({ page }) => {
  await page.clock.install()
  const questions: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/ai/chat'))
      questions.push(request.postDataJSON().question)
  })
  await open(page)
  await page.getByRole('button', { name: '语音唤醒', exact: true }).click()
  await page.getByRole('button', { name: '关闭小厨', exact: true }).click()
  await expect.poll(() => starts(page)).toBe(1)
  await result(page, '小厨小厨，可以少放盐吗？')
  await expect(page.locator('.k-ai-orb')).toContainText('可以少放盐吗？')
  await page.evaluate(() => {
    const recognition = (window as any).__voice.instances.at(-1)
    recognition.onerror?.({ error: 'network' })
    recognition.onend?.()
  })
  await expect(page.getByRole('dialog', { name: 'AI 小厨' }).locator('.is-assistant')).toContainText(aiReply)
  await expect(page.getByText('语音识别服务连接失败，请检查网络后重试。')).toHaveCount(0)
  await expect.poll(() => starts(page)).toBe(2)
  await page.clock.fastForward(40_000)
  await page.evaluate(() => (window as any).__voice.error('network'))
  await expect.poll(() => starts(page)).toBe(3)
  await expect(page.getByRole('button', { name: '语音唤醒', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText('语音识别服务连接失败，请检查网络后重试。')).toHaveCount(0)
  expect(questions).toEqual(['可以少放盐吗？'])
})

test('wake and manual dictation hand over one microphone, and late results do not overwrite edits', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: '语音唤醒', exact: true }).click()
  await page.getByRole('button', { name: '语音输入', exact: true }).click()
  await expect.poll(() => starts(page)).toBe(2)
  await result(page, '鸡蛋需要几个？')
  await expect(input(page)).toHaveValue('鸡蛋需要几个？')
  await input(page).fill('我想自己改一下问题')
  await result(page, '不应写回的过期结果')
  await expect(input(page)).toHaveValue('我想自己改一下问题')
  await expect(page.locator('.k-ai-message')).toHaveCount(0)
  await expect.poll(() => starts(page)).toBe(3)
  await page.getByRole('button', { name: '语音唤醒', exact: true }).click()
  await expect(page.getByRole('button', { name: '语音唤醒', exact: true })).toHaveAttribute('aria-pressed', 'false')
})

test('cancelling an orb or leaving the foreground never submits partial speech', async ({ page }) => {
  await open(page)
  await input(page).fill('保留的文字草稿')
  await page.getByRole('button', { name: '语音唤醒', exact: true }).click()
  await page.getByRole('button', { name: '关闭小厨', exact: true }).click()
  await result(page, '小厨小厨，想问但是还没说完')
  await expect(page.locator('.k-ai-orb')).toContainText('想问但是还没说完')
  await page.getByRole('button', { name: '取消语音对话' }).click()
  await expect.poll(() => starts(page)).toBe(2)
  await page.getByRole('button', { name: '打开 AI 小厨', exact: true }).click()
  await page.getByRole('button', { name: '查看完整对话' }).click()
  await expect(input(page)).toHaveValue('保留的文字草稿')
  await expect(page.locator('.k-ai-message')).toHaveCount(0)
  await page.getByRole('button', { name: '关闭小厨', exact: true }).click()
  await result(page, '小厨小厨，换一个还没说完的问题')
  await expect(page.locator('.k-ai-orb')).toBeVisible()
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(page.locator('.k-ai-orb')).toHaveCount(0)
  await page.getByRole('button', { name: '打开 AI 小厨', exact: true }).click()
  await page.getByRole('button', { name: '查看完整对话' }).click()
  await expect(input(page)).toHaveValue('保留的文字草稿')
  await expect(page.locator('.k-ai-message')).toHaveCount(0)
})

test('background pauses listening, foreground resumes, and the login route releases the microphone', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: '语音唤醒', exact: true }).click()
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect.poll(() => page.evaluate(() => (window as any).__voice.aborts as number)).toBe(1)
  await result(page, '小厨小厨不能被后台唤醒')
  await expect(input(page)).toHaveValue('')
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: false })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect.poll(() => starts(page)).toBe(2)
  await page.evaluate(() => { location.hash = '/login' })
  await expect(page.getByRole('dialog', { name: 'AI 小厨' })).toHaveCount(0)
  // This signed-in fixture is redirected back to the app and can start a new listener there.
  await expect.poll(() => page.evaluate(() => (window as any).__voice.instances.slice(0, 2)
    .every((engine: { listening: boolean }) => !engine.listening))).toBe(true)
})

test('permission and service failures stop wake listening and leave text input available', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: '语音唤醒', exact: true }).click()
  await page.evaluate(() => (window as any).__voice.error('not-allowed'))
  await expect(page.locator('.k-ai-voice-error')).toContainText('麦克风权限未开启')
  await expect(page.getByRole('button', { name: '语音唤醒', exact: true })).toHaveAttribute('aria-pressed', 'false')
  await input(page).fill('仍然可以打字')
  await page.getByRole('button', { name: '语音唤醒', exact: true }).click()
  for (let attempt = 3; attempt <= 5; attempt++) {
    await page.evaluate(() => (window as any).__voice.error('network'))
    await expect.poll(() => starts(page)).toBe(attempt)
  }
  await page.evaluate(() => (window as any).__voice.error('network'))
  await expect(page.locator('.k-ai-voice-error')).toContainText('语音识别服务连接失败')
  await expect(page.getByRole('button', { name: '语音唤醒', exact: true })).toHaveAttribute('aria-pressed', 'false')
  expect(await starts(page)).toBe(5)
})

test('unsupported browsers keep the conversation usable with disabled voice controls', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).SpeechRecognition = undefined
    ;(window as any).webkitSpeechRecognition = undefined
  })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/app/#/discover')
  await page.getByRole('button', { name: '打开 AI 小厨' }).click()
  await page.getByRole('button', { name: '查看完整对话' }).click()
  await expect(page.getByRole('button', { name: '语音输入', exact: true })).toBeDisabled()
  await expect(page.getByText('当前浏览器不支持系统语音。')).toBeVisible()
  await input(page).fill('测试文字输入')
  await page.getByRole('button', { name: '发送消息' }).click()
  await expect(page.locator('.k-ai-message.is-assistant')).toContainText(aiReply)
})

test('Windows Edge uses browser speech by default and needs a click for local recognition', async ({ page }) => {
  const downloads: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('vosk-model-small-cn')) downloads.push(request.url())
  })
  await page.addInitScript({ content: mockSpeech + `
    Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (Windows NT 10.0) Edg/146.0' });
    window.__localCapture = 0;
    navigator.mediaDevices.getUserMedia = async () => {
      window.__localCapture++;
      throw new DOMException('Permission denied', 'NotAllowedError')
    };
  ` })
  await page.goto('/app/#/discover')
  await page.getByRole('button', { name: '打开 AI 小厨' }).click()
  await page.getByRole('button', { name: '语音输入', exact: true }).click()
  await expect.poll(() => starts(page)).toBe(1)
  await page.evaluate(() => (window as any).__voice.error('network'))
  await expect.poll(() => starts(page)).toBe(2)
  await page.evaluate(() => (window as any).__voice.error('network'))
  const fallback = page.getByRole('button', { name: '使用本机语音（首次约 42 MB）' })
  await expect(fallback).toBeVisible()
  expect(await page.evaluate(() => (window as any).__localCapture)).toBe(0)
  expect(downloads).toEqual([])
  await fallback.click()
  await expect(page.locator('.k-ai-voice-error')).toContainText('麦克风权限未开启')
  expect(await page.evaluate(() => (window as any).__localCapture)).toBe(1)
  await page.getByRole('button', { name: '切回系统语音' }).click()
  await expect(page.getByRole('button', { name: '语音输入', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: '语音输入', exact: true }).click()
  await expect.poll(() => starts(page)).toBe(3)
})

test('capsule voice input streams into the compact field and sends after speaking', async ({ page }) => {
  await page.addInitScript({ content: mockSpeech })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/app/#/recipe/braised-pork')
  await page.getByRole('button', { name: '打开 AI 小厨', exact: true }).click()
  await page.getByRole('button', { name: '语音输入', exact: true }).click()
  await result(page, '可以少放盐吗？')
  await expect(input(page)).toHaveValue('可以少放盐吗？')
  await page.evaluate(() => (window as any).__voice.speechEnd())
  const dialog = page.getByRole('dialog', { name: 'AI 小厨' })
  await expect(dialog.locator('.k-ai-message.is-user')).toHaveText('你可以少放盐吗？')
  await expect(dialog.locator('.k-ai-message.is-assistant')).toContainText(aiReply)
  await expect(input(page)).toHaveValue('')
})

test('step reading handles standalone text and voice commands locally and sends questions as chat', async ({ page }) => {
  const questions: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/ai/chat'))
      questions.push(request.postDataJSON().question)
  })
  await page.addInitScript({ content: mockSpeech })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/app/#/read/braised-pork/braised-pork-s1')
  await page.getByRole('button', { name: '打开 AI 小厨', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'AI 小厨' })
  const enter = async (text: string) => {
    await input(page).fill(text)
    await input(page).press('Enter')
  }

  await enter('上一页')
  await expect(input(page)).toHaveValue('')
  await expect(page).toHaveURL(/braised-pork-s1$/)
  await enter('下一页！')
  await expect(page).toHaveURL(/braised-pork-s2$/)
  await enter('上一步')
  await expect(page).toHaveURL(/braised-pork-s1$/)
  await expect(dialog).toHaveCount(0)
  expect(questions).toEqual([])

  await page.getByRole('button', { name: '查看完整对话' }).click()
  await page.getByRole('button', { name: '语音唤醒', exact: true }).click()
  await page.getByRole('button', { name: '关闭小厨', exact: true }).click()
  await expect.poll(() => starts(page)).toBe(1)
  await page.evaluate(() => (window as any).__voice.result(['小厨小厨，下一步。'], true))
  await expect(page).toHaveURL(/braised-pork-s2$/)
  await expect(dialog).toHaveCount(0)
  expect(questions).toEqual([])

  await expect.poll(() => starts(page)).toBe(2)
  await page.evaluate(() => (window as any).__voice.result(['小厨小厨，下一步要放多少盐？'], true))
  await expect(dialog.locator('.is-assistant')).toContainText(aiReply)
  await expect(page).toHaveURL(/braised-pork-s2$/)
  expect(questions).toEqual(['下一步要放多少盐？'])
})

test('a final-only engine can end after the wake word and take the question in its next session', async ({ page }) => {
  await page.addInitScript({ content: mockSpeech })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/app/#/discover')
  await page.getByRole('button', { name: '打开 AI 小厨', exact: true }).click()
  await page.getByRole('button', { name: '查看完整对话' }).click()
  await page.getByRole('button', { name: '语音唤醒', exact: true }).click()
  await page.getByRole('button', { name: '关闭小厨', exact: true }).click()
  await expect.poll(() => starts(page)).toBe(1)
  await expect(page.getByText('正在收听唤醒词')).toHaveCount(0)
  for (const phrase of ['小厨', '小区小区', '今天要下厨']) {
    await page.evaluate((text) => (window as any).__voice.result([text], true), phrase)
    await expect(page.locator('.k-ai-orb')).toHaveCount(0)
  }
  await page.evaluate(() => (window as any).__voice.result(['小初，小初。'], true))
  await expect(page.locator('.k-ai-orb')).toBeVisible()
  await page.evaluate(() => (window as any).__voice.end())
  await expect.poll(() => starts(page)).toBe(2)
  await expect(page.locator('.k-ai-orb')).toBeVisible()
  await page.evaluate(() => (window as any).__voice.result(['番茄应该怎么切？'], true))
  await expect(page.getByRole('dialog', { name: 'AI 小厨' }).locator('.is-assistant')).toContainText(aiReply)
  await expect(page.locator('.k-ai-message.is-user')).toHaveText('你番茄应该怎么切？')
  await expect(page.locator('.k-ai-message.is-assistant')).toHaveCount(1)
})

test('prefixed recognition accepts a wake word split between sessions and survives quiet time', async ({ page }) => {
  await page.addInitScript({ content: mockSpeech + '\nwindow.webkitSpeechRecognition = window.SpeechRecognition; window.SpeechRecognition = undefined;' })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/app/#/discover')
  await page.getByRole('button', { name: '打开 AI 小厨', exact: true }).click()
  await page.getByRole('button', { name: '查看完整对话' }).click()
  await page.getByRole('button', { name: '语音唤醒', exact: true }).click()
  await page.evaluate(() => (window as any).__voice.error('no-speech'))
  await expect.poll(() => starts(page)).toBe(2)
  await page.evaluate(() => (window as any).__voice.result(['小楚'], true))
  await expect(page.locator('.k-ai-orb')).toHaveCount(0)
  await page.evaluate(() => (window as any).__voice.end())
  await expect.poll(() => starts(page)).toBe(3)
  await page.getByRole('button', { name: '关闭小厨', exact: true }).click()
  await page.evaluate(() => (window as any).__voice.result(['小厨，鸡蛋要几个？'], true))
  await expect(page.getByRole('dialog', { name: 'AI 小厨' }).locator('.is-assistant')).toContainText(aiReply)
  await expect(page.locator('.k-ai-message.is-user')).toHaveText('你鸡蛋要几个？')
  await expect(page.locator('.k-ai-message.is-user')).toHaveCount(1)
})

test('unsupported continuous mode falls back to one-shot listening without disabling wake', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: '语音唤醒', exact: true }).click()
  await page.evaluate(() => (window as any).__voice.error('service-not-allowed'))
  await expect.poll(() => starts(page)).toBe(2)
  expect(await page.evaluate(() => (window as any).__voice.instances.at(-1).continuous)).toBe(false)
  await expect(page.getByRole('button', { name: '语音唤醒', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: '关闭小厨', exact: true }).click()
  await page.evaluate(() => (window as any).__voice.result(['小厨小厨，怎么少放油？'], true))
  await expect(page.getByRole('dialog', { name: 'AI 小厨' }).locator('.is-assistant')).toContainText(aiReply)
  await expect(page.locator('.k-ai-message.is-user')).toHaveText('你怎么少放油？')
})

test('wake recovers from a missing start event and an error without an end event', async ({ page }) => {
  await page.clock.install()
  await page.addInitScript({
    content: mockSpeech.replace('this.onstart?.(); }', 'if (voice.starts > 1) this.onstart?.(); }'),
  })
  await page.goto('/app/#/discover')
  await page.getByRole('button', { name: '打开 AI 小厨' }).click()
  await page.getByRole('button', { name: '查看完整对话' }).click()
  await page.getByRole('button', { name: '语音唤醒', exact: true }).click()
  await expect.poll(() => starts(page)).toBe(1)
  await page.clock.fastForward(12_000)
  await page.clock.runFor(500)
  await expect.poll(() => starts(page)).toBe(2)
  expect(await page.evaluate(() => (window as any).__voice.instances.at(-1).continuous)).toBe(false)
  await page.evaluate(() => (window as any).__voice.instances.at(-1).onerror?.({ error: 'no-speech' }))
  await page.clock.runFor(2500)
  await expect.poll(() => starts(page)).toBe(3)
  await page.getByRole('button', { name: '关闭小厨', exact: true }).click()
  await page.evaluate(() => (window as any).__voice.result(['小厨小厨，蒸几分钟？'], true))
  await expect(page.locator('.k-ai-message.is-user')).toHaveText('你蒸几分钟？')
  await expect(page.locator('.k-ai-message.is-assistant')).toContainText(aiReply)
})

test('dictation keeps recognized text when only the audio end event arrives in expanded chat', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: '语音输入', exact: true }).click()
  await result(page, '鸡蛋要煮几分钟？')
  await page.evaluate(() => (window as any).__voice.instances.at(-1).onaudioend?.())
  await expect(page.getByRole('button', { name: '语音输入', exact: true })).toBeEnabled()
  await expect(input(page)).toHaveValue('鸡蛋要煮几分钟？')
  await expect(page.locator('.k-ai-message')).toHaveCount(0)
})

test.describe('first-visit microphone consent', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test('asks before listening, remembers declining, and keeps recipe navigation available', async ({ page }) => {
    await page.addInitScript({ content: mockSpeech })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/app/#/discover')
    const consent = page.getByRole('dialog', { name: '开启语音唤醒' })
    await expect(consent).toBeVisible()
    await expect(consent.getByRole('button', { name: '授权麦克风并开启' })).toBeInViewport()
    await page.screenshot({ path: test.info().outputPath('voice-permission-mobile.png') })
    expect(await starts(page)).toBe(0)
    await consent.getByRole('button', { name: '暂不开启' }).click()
    await expect(consent).toHaveCount(0)
    await page.getByRole('searchbox').fill('鸡蛋')
    await expect(page.getByRole('searchbox')).toHaveValue('鸡蛋')
    expect(await page.evaluate(() => localStorage.getItem('deepcook-voice-consent'))).toBe('declined')
    await page.reload()
    await expect(page.getByRole('searchbox')).toBeVisible()
    await expect(consent).toHaveCount(0)
    expect(await starts(page)).toBe(0)
  })

  test('granting starts wake immediately and a later visit restores the accepted choice', async ({ page }) => {
    await page.addInitScript({ content: mockSpeech })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/app/#/discover')
    await page.getByRole('button', { name: '授权麦克风并开启' }).click()
    await expect.poll(() => starts(page)).toBe(1)
    await expect(page.getByRole('dialog', { name: '开启语音唤醒' })).toHaveCount(0)
    await expect(page.getByText('正在收听唤醒词')).toHaveCount(0)
    expect(await page.evaluate(() => localStorage.getItem('deepcook-voice-consent'))).toBe('enabled')
    await page.evaluate(() => (window as any).__voice.result(['小厨小厨，青菜炒多久？'], true))
    await expect(page.getByRole('dialog', { name: 'AI 小厨' }).locator('.is-assistant')).toContainText(aiReply)
    await page.reload()
    await expect.poll(() => starts(page)).toBe(1)
    await expect(page.getByText('正在收听唤醒词')).toHaveCount(0)
    await expect(page.getByRole('dialog', { name: '开启语音唤醒' })).toHaveCount(0)
  })

  test('denied browser permission stops listening and offers an explicit recovery action', async ({ page }) => {
    await page.addInitScript({ content: mockSpeech })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/app/#/discover')
    await page.getByRole('button', { name: '授权麦克风并开启' }).click()
    await page.evaluate(() => (window as any).__voice.error('not-allowed'))
    await expect(page.locator('.k-ai-floating-error')).toContainText('麦克风权限未开启')
    await expect(page.getByRole('dialog', { name: '开启语音唤醒' })).toHaveCount(0)
    await page.getByRole('button', { name: '重新开启语音唤醒' }).click()
    await expect.poll(() => starts(page)).toBe(2)
    await page.getByRole('button', { name: '打开 AI 小厨', exact: true }).click()
    await page.getByRole('button', { name: '查看完整对话' }).click()
    await expect(page.getByRole('button', { name: '语音唤醒', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('button', { name: '语音唤醒', exact: true }).click()
    expect(await page.evaluate(() => localStorage.getItem('deepcook-voice-consent'))).toBe('declined')
  })
})

test('the capsule microphone can finish before start fires and retries a temporary service failure', async ({ page }) => {
  await page.addInitScript({
    content: mockSpeech.replace('this.onstart?.(); }', 'if (!voice.deferStart) this.onstart?.(); }'),
  })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/app/#/discover')
  await page.getByRole('button', { name: '打开 AI 小厨', exact: true }).click()
  const microphone = page.getByRole('button', { name: '语音输入', exact: true })
  const finish = page.getByRole('button', { name: '结束语音并发送', exact: true })
  await page.evaluate(() => { (window as any).__voice.deferStart = true })
  await microphone.click()
  const icon = (await finish.locator('svg').boundingBox())!
  const button = (await finish.boundingBox())!
  expect(icon.x + icon.width / 2).toBeCloseTo(button.x + button.width / 2, 1)
  expect(icon.y + icon.height / 2).toBeCloseTo(button.y + button.height / 2, 1)
  await finish.click()
  await page.evaluate(() => {
    const voice = (window as any).__voice
    voice.instances.at(-1).onstart?.()
    voice.deferStart = false
  })
  await expect(microphone).toBeVisible()
  await expect(page.locator('.k-ai-message')).toHaveCount(0)

  await microphone.click()
  await page.evaluate(() => (window as any).__voice.instances.at(-1).onerror?.({ error: 'network' }))
  await expect.poll(() => starts(page)).toBe(3)
  await result(page, '这道菜可以不放辣吗？')
  await finish.click()
  await expect(page.locator('.k-ai-message.is-user')).toContainText('这道菜可以不放辣吗？')
  await expect(page.locator('.k-ai-message.is-assistant')).toContainText(aiReply)
  await expect(microphone).toBeVisible()
})
