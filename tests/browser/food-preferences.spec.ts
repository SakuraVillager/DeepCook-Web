import { test, expect } from '@playwright/test'

test('saved kitchen restrictions affect recommendations and recipe-opening warnings', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/app/#/profile')
  const avoid = page.locator('fieldset').filter({ has: page.locator('legend', { hasText: '有不喜欢或不吃的食材吗' }) })
  await expect(avoid.getByRole('button', { name: '牛肉', exact: true })).toBeEnabled()
  await avoid.getByRole('button', { name: '牛肉', exact: true }).click()
  const allergy = page.locator('fieldset').filter({ has: page.locator('legend', { hasText: '有过敏或不耐受的食材吗' }) })
  await allergy.getByRole('button', { name: '大豆', exact: true }).click()
  // A reload verifies persistence rather than relying on the button's optimistic state.
  await expect.poll(() => page.evaluate(() => new Promise<boolean>((resolve) => {
    const request = indexedDB.open('deepcook-kitchen', 1)
    request.onsuccess = () => {
      const db = request.result
      const read = db.transaction('data').objectStore('data').get('user')
      read.onsuccess = () => { resolve(Boolean(read.result?.foodSetup?.profile.allergens?.includes('大豆'))); db.close() }
    }
  }))).toBe(true)
  await page.goto('/app/#/recipe/braised-pork')
  const warning = page.getByRole('complementary', { name: '饮食与过敏原提醒' })
  await expect(warning).toContainText('这道菜与你的饮食限制有冲突')
  await expect(warning).toContainText('过敏 / 不耐受：大豆')
  await expect(warning).toContainText('生抽')
  await page.reload()
  await expect(warning).toBeVisible()
  await page.goto('/app/#/discover')
  await expect(page.locator('.k-featured')).toContainText('为你推荐')
  await expect(page.locator('.k-featured')).not.toContainText('红烧肉')
  await expect(page.locator('.k-card__reason').first()).toBeVisible()
  // Search remains complete, and checking a known conflicting recipe still shows the warning.
  await page.getByRole('searchbox').fill('简易红烧肉 五花肉')
  await expect(page.locator('.k-count')).toHaveText('1')
})

test('custom food synonyms show independent levels and unmatched recipes have no warning', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/app/#/profile')
  const allergy = page.locator('fieldset').filter({ has: page.locator('legend', { hasText: '有过敏或不耐受的食材吗' }) })
  await allergy.getByLabel('添加过敏食材').fill('西红柿')
  await allergy.getByRole('button', { name: '添加', exact: true }).click()
  const saved = (kind: 'allergens' | 'avoided', value: string) => page.evaluate(({kind,value}) => new Promise<boolean>((resolve) => {
    const request = indexedDB.open('deepcook-kitchen', 1)
    request.onsuccess = () => {
      const db = request.result
      const read = db.transaction('data').objectStore('data').get('user')
      read.onsuccess = () => { resolve(Boolean(read.result?.foodSetup?.profile[kind]?.includes(value))); db.close() }
    }
  }), { kind, value })
  await expect.poll(() => saved('allergens', '西红柿')).toBe(true)
  const avoid = page.locator('fieldset').filter({ has: page.locator('legend', { hasText: '有不喜欢或不吃的食材吗' }) })
  await avoid.getByLabel('添加忌口食材').fill('鸡蛋')
  await avoid.getByRole('button', { name: '添加', exact: true }).click()
  await expect.poll(() => saved('avoided', '鸡蛋')).toBe(true)
  await page.goto('/app/#/recipe/world-shakshouka')
  const warning = page.getByRole('complementary', { name: '饮食与过敏原提醒' })
  await expect(warning.locator('[data-level=attention]')).toContainText('ATTENTION')
  await expect(warning.locator('[data-level=attention]')).toContainText('西红柿')
  await expect(warning.locator('[data-level=attention]')).toContainText('小番茄')
  await expect(warning.locator('[data-level=warning]')).toContainText('WARNING')
  await expect(warning.locator('[data-level=warning]')).toContainText('鸡蛋')
  await expect(warning).not.toContainText('材料信息可能不完整')
  await page.goto('/app/#/recipe/silky-eggs')
  await expect(warning.locator('[data-level=warning]')).toBeVisible()
  await expect(warning.locator('[data-level=attention]')).toHaveCount(0)
  await page.goto('/app/#/recipe/world-brigadeiro')
  await expect(page.getByRole('heading', { name: '巴西炼乳巧克力球', exact: true })).toBeVisible()
  await expect(warning).toHaveCount(0)
})
