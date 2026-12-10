import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { kitchenIndex, kitchenIntent, kitchenRecipeDetails, resolveKitchenRecipe, searchKitchenRecipes } from '../src/kitchen/ai-kitchen-tools.ts'
import { emptyFoodProfile } from '../src/kitchen/domain.ts'

const catalog = JSON.parse(readFileSync(new URL('../public/catalog/recipes.json', import.meta.url)))
const index = kitchenIndex(catalog)

test('favorite requests bind to the exact recipe, current page, or prior list', () => {
  assert.deepEqual(kitchenIntent('请帮我收藏这道菜'), { type: 'favorite', target: '这道菜', saved: true })
  assert.deepEqual(kitchenIntent('能帮我把这道菜加到收藏夹吗？'), { type: 'favorite', target: '这道菜', saved: true })
  assert.deepEqual(kitchenIntent('把第二道加入我的收藏夹'), { type: 'favorite', target: '第二道', saved: true })
  assert.deepEqual(kitchenIntent('取消收藏第二道'), { type: 'favorite', target: '第二道', saved: false })
  assert.equal(kitchenIntent('以后再收藏这道菜'), undefined)
  assert.equal(kitchenIntent('怎么收藏这道菜？'), undefined)
  assert.equal(kitchenIntent('少油会影响口感吗？'), undefined)
  assert.equal(resolveKitchenRecipe(index, '《红烧肉》', 'steamed-fish', []).id, 'braised-pork')
  assert.equal(resolveKitchenRecipe(index, '这道菜', 'steamed-fish', ['braised-pork']).id, 'steamed-fish')
  assert.equal(resolveKitchenRecipe(index, '第二道', 'braised-pork', ['braised-pork', 'steamed-fish']).id, 'steamed-fish')
  assert.equal(resolveKitchenRecipe(index, '第二道', 'braised-pork', ['steamed-fish']), undefined)
  assert.equal(resolveKitchenRecipe(index, '这道菜', undefined, ['braised-pork', 'steamed-fish']), undefined)
})

test('catalog and favorite search apply actual ingredient and time filters', () => {
  const intent = kitchenIntent('推荐两道用西红柿的20分钟以内的菜')
  const result = searchKitchenRecipes(index, intent.search)
  assert.equal(result.choices.length, 2)
  for (const { id } of result.choices) assert.ok(index.byId.get(id).minutes <= 20)
  const favoriteSearch = kitchenIntent('我收藏了哪些鱼菜？')
  assert.equal(favoriteSearch.type, 'favorites')
  const fakeFish = catalog.find(({ title }) => title === '鱼香肉丝')
  const filtered = searchKitchenRecipes(index, favoriteSearch.search, undefined, [fakeFish.id, 'steamed-fish'])
  assert.deepEqual(filtered.choices.map(({ id }) => id), ['steamed-fish'])
})

test('light-recipe ranking reads steps, distinguishes seasonings and leaves missing values unknown', () => {
  const request = kitchenIntent('最近有点高血压，想吃点少油少脂的菜')
  const pumpkin = catalog.find(({ title }) => title === '清蒸南瓜')
  const dishes = kitchenIndex([
    ...catalog.filter(({ title }) => ['日式味噌汤', '巴基斯坦牛肉咖喱', '完美水煮蛋'].includes(title)),
    pumpkin,
  ])
  const result = searchKitchenRecipes(dishes, request.search)
  assert.deepEqual(result.choices.map(({ title }) => title), ['清蒸南瓜', '完美水煮蛋', '日式味噌汤'])
  assert.match(result.choices[0].summary, /每份估算脂肪.*钠/)
  assert.match(result.choices[2].summary, /味噌.*钠.*\d+\s*mg/)
  assert.match(kitchenRecipeDetails(pumpkin), /南瓜.*300 g/)
  const preferences = { ...emptyFoodProfile(), avoided: ['南瓜'] }
  assert.ok(!searchKitchenRecipes(dishes, request.search, preferences).choices.some(({ id }) => id === pumpkin.id))
})
