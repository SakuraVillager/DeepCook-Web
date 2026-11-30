import { test, expect } from '@playwright/test'
const reply = '这是一条测试消息。AI 暂未接入，当前仅演示对话界面。'

test('AI preview shows a local test reply for all questions without calling a model', async ({ page }) => {
  const aiRequests: string[] = []
  page.on('request', (request) => { if (/\/ai(?:\/|$)|chat\/completions|bigmodel\.cn/.test(request.url())) aiRequests.push(request.url()) })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/app/#/recipe/braised-pork')
  const launcher = page.getByRole('button', { name: '打开 AI 小厨' })
  await launcher.click()
  const dialog = page.getByRole('dialog', { name: 'AI 小厨' })
  await expect(dialog).toContainText('正在翻阅「红烧肉」')
  await expect(dialog).toContainText('界面预览 · 固定测试回复')
  await expect(dialog).toHaveAttribute('aria-modal', 'false')
  await dialog.getByRole('button', { name: /这道菜缺了材料怎么办/ }).click()
  await expect(dialog.locator('.is-assistant')).toHaveText(`小厨${reply}`)
  const input = dialog.getByRole('textbox', { name: '向 AI 小厨提问' })
  await input.fill('把每一步菜谱改成少油的版本')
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
  expect(aiRequests).toEqual([])
  await input.focus()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(launcher).toBeFocused()
  await launcher.click()
  await expect(dialog.locator('.is-assistant')).toHaveCount(2)
  await dialog.getByRole('button', { name: '清空对话' }).click()
  await expect(dialog.locator('.k-ai-welcome')).toBeVisible()
  await expect(dialog.locator('.k-ai-message')).toHaveCount(0)
})

test('AI dialog fits mobile and desktop screens and keeps its send controls visible', async ({ page }) => {
  test.setTimeout(90_000)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  for (const [width, height] of [[320, 740], [390, 844], [768, 1024], [1440, 1000]]) {
    await page.setViewportSize({ width, height })
    await page.goto('/app/#/discover')
    await page.getByRole('button', { name: '打开 AI 小厨' }).click()
    const dialog = page.getByRole('dialog', { name: 'AI 小厨' })
    await expect(dialog.getByRole('button', { name: '发送消息' })).toBeInViewport()
    const rect = (await dialog.boundingBox())!
    expect(rect.x).toBeGreaterThanOrEqual(0)
    expect(rect.y).toBeGreaterThanOrEqual(0)
    expect(rect.x + rect.width).toBeLessThanOrEqual(width + 1)
    expect(rect.y + rect.height).toBeLessThanOrEqual(height + 1)
    if (width < 600) expect(rect.height).toBeLessThan(height * .65)
    await dialog.getByRole('button', { name: '展开对话面板' }).click()
    await expect(dialog.getByRole('button', { name: '发送消息' })).toBeInViewport()
    await page.screenshot({ path: test.info().outputPath(`ai-${width}.png`) })
    await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  }
})

test('desktop cooking steps and conversation remain usable side by side', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/app/#/read/braised-pork/braised-pork-s1')
  await page.getByRole('button', { name: '打开 AI 小厨' }).click()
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
