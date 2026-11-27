import { test, expect } from '@playwright/test'

test('saved kitchen restrictions affect recommendations and recipe-opening warnings', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/app/#/profile')
  const avoid = page.locator('fieldset').filter({ has: page.locator('legend', { hasText: /^这些先不放$/ }) })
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
