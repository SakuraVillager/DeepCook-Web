import { test, expect, type Page } from '@playwright/test'
import { voiceDeclinedStorage } from '../fixtures/browser-voice-consent'
const API = 'http://127.0.0.1:4199/deepcook-api/v1'
const PASSWORD = '123456'
test.use({ reducedMotion: 'reduce' })
async function open(page: Page, path = '/profile') {
  await page.goto(`/app/#${path}`)
  await expect(page.locator('.k-loading')).toHaveCount(0)
  await expect(page.locator('.k-storage-alert')).toHaveCount(0)
}
async function accountForm(
  page: Page,
  username: string,
  register = false,
  merge = false,
) {
  await open(page)
  await page
    .getByRole('button', {
      name: register ? '注册账号 ↗' : '登录 ↗',
      exact: true,
    })
    .click()
  await expect(page).toHaveURL(register ? /#\/register\?/ : /#\/login\?/)
  const form = page.locator('.k-auth-form')
  await form
    .getByRole('textbox', { name: '用户名', exact: true })
    .fill(username)
  await form.getByLabel('密码', { exact: true }).fill(PASSWORD)
  if (register) {
    await form.getByLabel('再次输入密码', { exact: true }).fill(PASSWORD)
  }
  await form.getByRole('checkbox').setChecked(merge)
  await form
    .getByRole('button', {
      name: register ? '创建账号' : '登录账号',
      exact: true,
    })
    .click()
  if (register) {
    await expect(page).toHaveURL(/#\/food-setup\?/)
    await page.getByRole('button', { name: '跳过设置', exact: true }).click()
    await expect(page).toHaveURL(/#\/discover$/)
    await open(page)
  }
  await expect(page).toHaveURL(/#\/profile$/)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('.k-account')).toContainText('@' + username)
}
async function cloud(page: Page) {
  return (await page.request.get(API + '/account/data')).json()
}

test('小厨按菜谱详情推荐，按对话编号读写云端收藏', async ({ page }) => {
  const username = 'tool_' + crypto.randomUUID().slice(0, 8)
  const registered = await page.request.post(API + '/auth/register', {
    headers: { Origin: 'http://127.0.0.1:4173' },
    data: { username, password: PASSWORD, claimGuest: false },
  })
  expect(registered.ok()).toBe(true)
  await open(page, '/recipe/braised-pork')
  await expect(page.locator('main').getByRole('button', { name: '收藏这道菜', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: '打开 AI 小厨', exact: true }).click()
  const input = page.getByRole('textbox', { name: '向 AI 小厨提问' })
  const ask = async (text: string) => {
    await input.fill(text)
    await input.press('Enter')
  }
  const dialog = page.getByRole('dialog', { name: 'AI 小厨' })
  const lastReply = dialog.locator('.k-ai-message.is-assistant').last()
  const favorites = async () => (await cloud(page)).data.favorites

  await ask('帮我收藏这道菜')
  await expect(lastReply).toContainText('已收藏《红烧肉》')
  await expect(page.locator('main').getByRole('button', { name: '已收藏', exact: true })).toBeVisible()
  const firstSave = await favorites()
  expect(firstSave).toEqual([{ recipeId: 'braised-pork', timestamp: expect.any(Number) }])
  await ask('收藏这道菜')
  await expect(lastReply).toContainText('已在收藏夹里')
  expect(await favorites()).toEqual(firstSave)
  await ask('收藏第二道')
  await expect(lastReply).toContainText('你指的是哪道菜')
  expect(await favorites()).toEqual(firstSave)

  await ask('我最近有点高血压，想吃点少油少脂的菜')
  await expect(lastReply).toContainText('核对了配料和步骤')
  const results = dialog.getByRole('list', { name: '菜谱结果' })
  await expect(results.getByRole('listitem')).toHaveCount(3)
  await expect(results).toContainText(/钠.*(?:mg|暂无估算)/)
  const second = (await results.getByRole('listitem').nth(1).locator('button > span').textContent())!.replace(/^2\. /, '')
  await ask('第二道怎么做')
  await expect(lastReply).toContainText(`《${second}》`)
  await expect(lastReply).toContainText('材料')
  await ask('把第二道加入我的收藏夹')
  await expect(lastReply).toContainText(`已收藏《${second}》`)
  expect(await favorites()).toHaveLength(2)
  await ask('看看我的收藏')
  await expect(lastReply).toContainText('收藏夹里找到 2 道菜')
  const savedList = results.last()
  await expect(savedList).toContainText(second)
  await expect(savedList).toContainText('红烧肉')
  await ask('取消收藏第一道')
  await expect(lastReply).toContainText(`已取消收藏《${second}》`)
  expect(await favorites()).toEqual(firstSave)

  await page.route(API + '/account/data', async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    await route.fulfill({
      status: 503,
      headers: { 'Access-Control-Allow-Origin': 'http://127.0.0.1:4173', 'Access-Control-Allow-Credentials': 'true' },
      json: { error: '收藏服务暂时不可用。' },
    })
  })
  await ask('收藏第一道')
  await expect(dialog.getByText('收藏服务暂时不可用。', { exact: true })).toBeVisible()
  expect(await favorites()).toEqual(firstSave)
  await page.unroute(API + '/account/data')

  await dialog.getByRole('button', { name: '查看收藏夹', exact: true }).last().click()
  await expect(page).toHaveURL(/#\/favorites$/)
  await page.reload()
  await expect(page.locator('main').getByRole('button', { name: '查看红烧肉' })).toBeVisible()
  await expect(page.locator('main').getByRole('button', { name: `查看${second}`, exact: true })).toHaveCount(0)
})

async function photoFixture(page: Page) {
  return {
    name: 'avatar.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      await page.evaluate(() => {
        const canvas = document.createElement('canvas')
        canvas.width = 300
        canvas.height = 300
        const ctx = canvas.getContext('2d')!
        ctx.fillStyle = '#c36f29'
        ctx.fillRect(0, 0, 300, 300)
        return canvas.toDataURL('image/png').split(',')[1]!
      }),
      'base64',
    ),
  }
}

test('six-character passwords can register and log in while five characters are blocked', async ({
  page,
}) => {
  const username = 'six_' + crypto.randomUUID().slice(0, 8)
  await open(page, '/register')
  const form = page.locator('.k-auth-form')
  await form.getByLabel('用户名', { exact: true }).fill(username)
  const password = form.getByLabel('密码', { exact: true })
  const confirm = form.getByLabel('再次输入密码', { exact: true })
  await password.fill('12345')
  await confirm.fill('123456')
  await form.getByRole('button', { name: '创建账号', exact: true }).click()
  await expect(password).toBeFocused()
  expect(
    await password.evaluate((el: HTMLInputElement) => el.validity.tooShort),
  ).toBeTruthy()
  await expect(page).toHaveURL(/#\/register$/)
  await password.fill('123456')
  await confirm.fill('12345')
  await form.getByRole('button', { name: '创建账号', exact: true }).click()
  await expect(confirm).toBeFocused()
  expect(
    await confirm.evaluate((el: HTMLInputElement) => el.validity.tooShort),
  ).toBeTruthy()
  await confirm.fill('123456')
  await form.getByRole('checkbox').uncheck()
  await form.getByRole('button', { name: '创建账号', exact: true }).click()
  await expect(page).toHaveURL(/#\/food-setup\?/)
  await page.getByRole('button', { name: '跳过设置', exact: true }).click()
  await expect(page).toHaveURL(/#\/discover$/)
  expect((await cloud(page)).data.android.foodSetup).toMatchObject({ completed: true, draft: null })
  await open(page)
  await page.getByRole('button', { name: '退出登录 ↗' }).click()
  await accountForm(page, username)
})

test('registration guides new users through the shared Taste Notes settings', async ({ page }) => {
  await open(page, '/register?next=%2Frecipe%2Fbraised-pork')
  const form = page.locator('.k-auth-form')
  await form.getByLabel('用户名', { exact: true }).fill('guide_' + crypto.randomUUID().slice(0, 8))
  await form.getByLabel('密码', { exact: true }).fill(PASSWORD)
  await form.getByLabel('再次输入密码', { exact: true }).fill(PASSWORD)
  await form.getByRole('checkbox').uncheck()
  await form.getByRole('button', { name: '创建账号', exact: true }).click()

  const guide = page.locator('.k-food-onboarding')
  await expect(guide.getByRole('heading', { name: '你喜欢吃些什么？' })).toBeVisible()
  await expect(page.locator('.site-header, footer.footer')).toHaveCount(0)
  const container = await guide.boundingBox()
  expect(container).not.toBeNull()
  expect(container!.width).toBeLessThanOrEqual(640)
  expect(Math.abs(container!.x * 2 + container!.width - 1440)).toBeLessThan(2)
  const cuisine = guide.getByRole('button', { name: '粤式风味', exact: true })
  await expect(cuisine.locator('svg path').first()).toHaveAttribute('d', /\S+/)
  await cuisine.click()
  await guide.getByRole('button', { name: '微辣', exact: true }).click()
  await page.reload()
  await expect(cuisine).toHaveAttribute('aria-pressed', 'true')
  await guide.getByRole('button', { name: '下一步', exact: true }).click()
  await expect(guide.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '2')
  expect((await cloud(page)).data.android.foodSetup).toMatchObject({ page: 1, completed: false })

  await page.setViewportSize({ width: 320, height: 740 })
  await expect(guide.getByRole('heading', { name: '有什么需要避开？' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await guide.getByRole('button', { name: '鸡蛋', exact: true }).click()
  const avoid = guide.getByRole('group', { name: /有不喜欢或不吃的食材吗/ })
  await avoid.getByRole('button', { name: '添加其他食材' }).click()
  const dialog = page.getByRole('dialog', { name: '添加其他忌口' })
  await dialog.getByLabel('添加忌口食材').fill('秋葵')
  await dialog.getByRole('button', { name: '添加', exact: true }).click()
  await expect(avoid.getByRole('button', { name: '秋葵' })).toHaveAttribute('aria-pressed', 'true')
  await guide.getByRole('button', { name: '上一步' }).click()
  await expect(cuisine).toHaveAttribute('aria-pressed', 'true')
  await guide.getByRole('button', { name: '下一步', exact: true }).click()
  await expect(avoid.getByRole('button', { name: '秋葵' })).toHaveAttribute('aria-pressed', 'true')
  await guide.getByRole('button', { name: '下一步', exact: true }).click()
  await guide.getByRole('button', { name: /刚开始学/ }).click()
  await guide.getByRole('button', { name: '30 min 内', exact: true }).click()
  await guide.getByRole('button', { name: '2 人', exact: true }).click()
  await guide.getByRole('button', { name: '下一步', exact: true }).click()
  await guide.getByRole('button', { name: /快手解决一餐/ }).click()
  await guide.getByRole('button', { name: '开始找菜', exact: true }).click()
  await expect(page).toHaveURL(/#\/recipe\/braised-pork$/)
  expect((await cloud(page)).data.android.foodSetup).toMatchObject({
    completed: true, page: 0, draft: null,
    profile: { cuisines: ['粤式风味'], spice: '微辣', allergens: ['鸡蛋'], avoided: ['秋葵'], experience: '刚开始学', minutes: 30, servings: '2 人', goals: ['快手解决一餐'] },
  })

  await open(page)
  const notes = page.locator('#k-taste')
  await expect(notes.getByRole('button', { name: '粤式风味' })).toHaveAttribute('aria-pressed', 'true')
  await expect(notes.getByRole('button', { name: '秋葵' })).toHaveAttribute('aria-pressed', 'true')
  await expect(notes.getByText('喜欢这些味道', { exact: true })).toHaveCount(0)
  await expect(notes.getByText('这些先不放', { exact: true })).toHaveCount(0)
})

test('login and registration are single-screen pages without the site footer', async ({
  page,
}) => {
  await open(page)
  await page.getByRole('button', { name: '注册账号 ↗', exact: true }).click()
  for (const mode of ['register', 'login'] as const) {
    if (mode === 'login')
      await page
        .locator('.k-auth-tabs')
        .getByRole('link', { name: '登录', exact: true })
        .click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.locator('footer.footer')).toHaveCount(0)
    for (const [width, height] of [
      [1440, 900],
      [1366, 768],
      [1280, 720],
      [1024, 600],
      [768, 900],
      [390, 844],
      [320, 740],
      [375, 667],
    ]) {
      await page.setViewportSize({ width, height })
      await page.evaluate(() =>
        window.scrollTo({ top: 0, behavior: 'instant' }),
      )
      await expect
        .poll(() =>
          page.evaluate(() => ({
            width: document.documentElement.scrollWidth <= innerWidth,
            height: document.documentElement.scrollHeight <= innerHeight + 1,
          })),
        )
        .toEqual({ width: true, height: true })
      const bounds = await page.locator('.k-auth-panel').boundingBox()
      expect(bounds!.y).toBeGreaterThanOrEqual(width <= 899 ? 64 : 76)
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(height + 1)
      if ((width === 1366 || width === 390) && mode === 'register')
        await page.screenshot({
          path: test.info().outputPath(`account-${width}.png`),
        })
    }
  }
  await page.setViewportSize({ width: 390, height: 420 })
  await page.getByRole('textbox', { name: '用户名', exact: true }).focus()
  await page
    .getByRole('button', { name: '登录账号', exact: true })
    .scrollIntoViewIfNeeded()
  await expect(
    page.getByRole('button', { name: '登录账号', exact: true }),
  ).toBeInViewport()
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy()
})

test('registration imports the guest kitchen and all private data follows the account across browsers', async ({
  page,
  browser,
}) => {
  test.setTimeout(90000)
  const username = 'kitchen_' + crypto.randomUUID().slice(0, 8)
  const recipe = 'world-ukrainian-borscht'
  await open(page, '/recipe/' + recipe)
  await page.getByRole('button', { name: '收藏这道菜', exact: true }).click()
  await expect(
    page.getByRole('button', { name: '已收藏', exact: true }),
  ).toBeVisible()
  await page.getByRole('button', { name: '评价一下 ↗' }).click()
  await page.getByRole('slider', { name: '我的评分', exact: true }).fill('9')
  await page.getByRole('button', { name: '发布评分', exact: true }).click()
  const note = '账号归属-' + username
  await page.getByRole('button', { name: '写评论 ↗' }).click()
  await page.getByRole('textbox', { name: '评论内容', exact: true }).fill(note)
  await page.getByRole('button', { name: '发布评论', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await accountForm(page, username, true, true)
  await expect
    .poll(async () =>
      (await cloud(page)).data.favorites.some(
        (r: { recipeId: string }) => r.recipeId === recipe,
      ),
    )
    .toBeTruthy()
  await page.getByRole('textbox', { name: '厨房昵称' }).fill('跨设备厨房')
  await page.getByRole('button', { name: '保存 ↗', exact: true }).click()
  await expect(page.locator('.k-profile-card h2')).toHaveText('跨设备厨房')
  await page
    .getByRole('group', { name: /偏爱哪些味道/ })
    .getByRole('button', { name: '酸甜', exact: true })
    .click()
  await expect(
    page
      .getByRole('group', { name: /偏爱哪些味道/ })
      .getByRole('button', { name: '酸甜', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true')
  await page
    .locator('.k-profile-photo-actions input[type=file]')
    .setInputFiles(await photoFixture(page))
  await page.getByRole('button', { name: '保存头像', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByAltText('我的头像')).toHaveAttribute(
    'src',
    /\/account\/media\/[a-f0-9]{64}\.jpg$/,
  )
  await expect(page.locator('.header-account__name')).toHaveText('跨设备厨房')
  await expect(page.locator('.header-account__avatar img')).toHaveAttribute(
    'src',
    /\/account\/media\//,
  )
  await open(page, '/settings')
  await page
    .getByRole('combobox', { name: '明暗模式', exact: true })
    .selectOption('dark')
  await expect(
    page.getByRole('combobox', { name: '明暗模式', exact: true }),
  ).toBeEnabled()
  await page
    .getByRole('combobox', { name: '正文字号', exact: true })
    .selectOption('large')
  await expect(
    page.getByRole('combobox', { name: '正文字号', exact: true }),
  ).toBeEnabled()
  await open(page, '/edit/new')
  await page.locator('input[required]').fill('跨设备的拿手菜')
  await page.getByRole('button', { name: '家常菜', exact: true }).click()
  await page.getByLabel('材料 1', { exact: true }).fill('鸡蛋')
  await page
    .locator('.k-cover-editor input[type=file]')
    .setInputFiles(await photoFixture(page))
  await page
    .getByRole('textbox', { name: '操作正文', exact: true })
    .first()
    .fill('小火煎熟。')
  await page.getByRole('button', { name: '保存这道菜 ↗', exact: true }).click()
  await expect(page).toHaveURL(/#\/recipe\/user-/)
  const ownRecipe = page.url().split('#')[1]!
  const second = await browser.newContext({ reducedMotion: 'reduce', storageState: voiceDeclinedStorage })
  try {
    const other = await second.newPage()
    await accountForm(other, username)
    await expect(other.locator('.k-profile-card h2')).toHaveText('跨设备厨房')
    await expect(other.getByAltText('我的头像')).toHaveAttribute(
      'src',
      /\/account\/media\//,
    )
    await other
      .getByAltText('我的头像')
      .evaluate((image: HTMLImageElement) => image.decode())
    await expect(
      other
        .getByRole('group', { name: /偏爱哪些味道/ })
        .getByRole('button', { name: '酸甜', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true')
    for (const width of [320, 390, 768, 1024, 1440]) {
      await other.setViewportSize({ width, height: 900 })
      await expect(other.locator('.header-account')).toBeVisible()
      await expect(other.locator('.header-account__name')).toHaveText(
        '跨设备厨房',
      )
      expect(
        await other.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBeTruthy()
    }
    const remote = await cloud(other)
    expect(remote.data.preferences.theme).toBe('dark')
    expect(remote.data.preferences.readingSize).toBe('large')
    expect(
      remote.data.recent.some(
        (r: { recipeId: string }) => r.recipeId === recipe,
      ),
    ).toBeTruthy()
    expect(
      remote.data.favorites.some(
        (r: { recipeId: string }) => r.recipeId === recipe,
      ),
    ).toBeTruthy()
    expect(remote.data.recipes).toHaveLength(1)
    expect(remote.data.recipes[0].cover).toMatch(
      /^\/deepcook-api\/v1\/account\/media\//,
    )
    expect(remote.data.profile.avatar).not.toMatch(/^data:/)
    await open(other, ownRecipe)
    await expect(
      other.getByRole('heading', { name: '跨设备的拿手菜', exact: true }),
    ).toBeVisible()
    await open(other, '/recipe/' + recipe)
    await expect(
      other.getByRole('button', { name: '我的评分 9/10 ↗' }),
    ).toBeVisible()
    const post = other.locator('.k-community-post').filter({ hasText: note })
    await expect(
      post.getByRole('button', { name: '删除这条评论' }),
    ).toBeVisible()
    await open(other)
    await other.getByRole('button', { name: '退出登录 ↗' }).click()
    await expect(
      other.getByRole('button', { name: '登录 ↗', exact: true }),
    ).toBeVisible()
    await expect(other.getByAltText('我的头像')).toHaveCount(0)
    const denied = await other.request.get(
      API + remote.data.profile.avatar.replace('/deepcook-api/v1', ''),
    )
    expect(denied.status()).toBe(401)
    expect((await other.request.get(API + '/account/data')).status()).toBe(401)
  } finally {
    await second.close()
  }
})

test('a lost account save response is retried once without duplicating or reversing the change', async ({
  page,
}) => {
  const username = 'retry_' + crypto.randomUUID().slice(0, 8)
  await accountForm(page, username, true)
  let lost = false
  await page.route(API + '/account/data', async (route) => {
    if (route.request().method() !== 'PUT' || lost) return route.continue()
    lost = true
    await route.fetch()
    await route.abort('failed')
  })
  await page.getByRole('textbox', { name: '厨房昵称' }).fill('重试后的厨房')
  await page.getByRole('button', { name: '保存 ↗', exact: true }).click()
  await expect(page.locator('.k-profile-card h2')).toHaveText('重试后的厨房')
  const remote = await cloud(page)
  expect(remote.data.profile.name).toBe('重试后的厨房')
  expect(remote.revision).toBe(1)
})

test('an expired session can be left without exposing its cached kitchen as guest data', async ({
  page,
}) => {
  const username = 'expired_' + crypto.randomUUID().slice(0, 8)
  await accountForm(page, username, true)
  await page.evaluate(() =>
    window.dispatchEvent(new Event('deepcook-session-expired')),
  )
  await expect(page.getByRole('button', { name: '重新登录 ↗' })).toBeVisible()
  await page.getByRole('button', { name: '退出登录 ↗' }).click()
  await expect(
    page.getByRole('button', { name: '登录 ↗', exact: true }),
  ).toBeVisible()
  expect((await page.request.get(API + '/account/data')).status()).toBe(401)
})

test('a concurrent update rebases favorites while preserving another device preference', async ({
  page,
}) => {
  const username = 'merge_' + crypto.randomUUID().slice(0, 8)
  await accountForm(page, username, true)
  let changed = false
  await page.route(API + '/account/data', async (route) => {
    if (route.request().method() !== 'PUT' || changed) return route.continue()
    changed = true
    const snapshot = await cloud(page)
    snapshot.data.preferences.readingSize = 'extra'
    const response = await page.request.put(API + '/account/data', {
      headers: { Origin: 'http://127.0.0.1:4173' },
      data: {
        revision: snapshot.revision,
        data: snapshot.data,
        mutationId: crypto.randomUUID(),
      },
    })
    expect(response.ok()).toBeTruthy()
    await route.continue()
  })
  await open(page, '/recipe/shrimp')
  await page.getByRole('button', { name: '收藏这道菜', exact: true }).click()
  await expect(
    page.getByRole('button', { name: '已收藏', exact: true }),
  ).toBeVisible()
  const remote = await cloud(page)
  expect(remote.data.preferences.readingSize).toBe('extra')
  expect(
    remote.data.favorites.filter(
      (r: { recipeId: string }) => r.recipeId === 'shrimp',
    ),
  ).toHaveLength(1)
})

test('the header opens dedicated account pages and returns to the original recipe after registration', async ({
  page,
}) => {
  await open(page, '/recipe/corn-soup')
  const header = page.locator('header.site-header')
  await header.getByRole('link', { name: '注册或登录', exact: true }).click()
  await expect(page).toHaveURL(/#\/login\?next=%2Frecipe%2Fcorn-soup$/)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page
    .locator('.k-auth-tabs')
    .getByRole('link', { name: '注册', exact: true })
    .click()
  await expect(page).toHaveURL(/#\/register\?next=%2Frecipe%2Fcorn-soup$/)
  const username = 'entry_' + crypto.randomUUID().slice(0, 8)
  await page
    .getByRole('textbox', { name: '用户名', exact: true })
    .fill(username)
  await page.getByLabel('密码', { exact: true }).fill(PASSWORD)
  await page.getByLabel('再次输入密码', { exact: true }).fill(PASSWORD)
  await expect(page.getByRole('textbox', { name: '账号昵称', exact: true })).toHaveCount(0)
  await page.getByRole('checkbox').uncheck()
  await page.getByRole('button', { name: '创建账号', exact: true }).click()
  await expect(page).toHaveURL(/#\/food-setup\?/)
  await page.getByRole('button', { name: '跳过设置', exact: true }).click()
  await expect(page).toHaveURL(/#\/recipe\/corn-soup$/)
  const displayName = username.slice(0, 12)
  await expect(header.locator('.header-account__name')).toHaveText(displayName)
  await expect(header.locator('.header-account__avatar svg')).toBeVisible()
  await header
    .getByRole('link', { name: `进入${displayName}的厨房`, exact: true })
    .click()
  await expect(page).toHaveURL(/#\/profile$/)
  await page.reload()
  await expect(header.locator('.header-account__name')).toHaveText(displayName)
  await page.getByRole('button', { name: '退出登录 ↗' }).click()
  await expect(
    header.getByRole('link', { name: '注册或登录', exact: true }),
  ).toBeVisible()
  await page.setViewportSize({ width: 320, height: 844 })
  await expect(
    header.getByRole('link', { name: '注册或登录', exact: true }),
  ).toBeVisible()
  await page.getByRole('button', { name: '打开菜单' }).click()
  await page.locator('.mobile-menu__link--account').click()
  await expect(page).toHaveURL(/#\/login\?next=%2Fprofile$/)
  await expect(page.locator('#mobile-menu')).toHaveAttribute(
    'aria-hidden',
    'true',
  )
  await expect(page.locator('body')).not.toHaveClass(/is-locked/)
})

test('direct registration stays usable when the recipe catalog cannot be loaded', async ({
  page,
}) => {
  await page.route('**/catalog/recipes.json', (route) => route.abort('failed'))
  await page.goto('/app/#/register?next=https%3A%2F%2Fevil.example')
  await expect(page.locator('.k-auth-form')).toBeVisible()
  await expect(
    page.getByRole('button', { name: '创建账号', exact: true }),
  ).toBeEnabled()
  await expect(page.locator('.k-loading')).toHaveCount(0)
  await page
    .locator('.k-auth-tabs')
    .getByRole('link', { name: '登录', exact: true })
    .click()
  await expect(page).toHaveURL(/#\/login\?next=%2Fprofile$/)
  await page.reload()
  await expect(page.locator('.k-auth-form')).toBeVisible()
})
