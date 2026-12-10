import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { effectiveFoodProfile, foodAssessment, rankedRecommendations } from '../src/kitchen/food-recommendations.ts'
import { editableFoodProfile, finishFoodProfile } from '../src/kitchen/food-profile-state.ts'
const { recipes, cases } = JSON.parse(readFileSync(new URL('./fixtures/food-recommendations.json', import.meta.url)))
for (const scenario of cases) test(`shared food ranking: ${scenario.name}`, () => {
  const profile = effectiveFoodProfile({ foodSetup: { profile: scenario.profile }, profile: { likes: [], avoids: [], ...scenario.userProfile } })
  const entries = rankedRecommendations(recipes, profile)
  assert.deepEqual(entries.map((entry) => entry.recipe.id), scenario.ids)
  assert.ok(entries.every((entry) => entry.reasons.length > 0))
  assert.ok(entries.every((entry) => foodAssessment(entry.recipe, profile).eligible))
})

test('legacy Taste Notes tags appear in the shared settings and can be removed there', () => {
  const user = {
    foodSetup: { profile: { ...cases[0].profile, tastes: ['鲜香'], avoided: ['牛肉'] }, draft: null, page: 0, completed: true },
    profile: { name: '我的厨房', avatar: null, likes: ['甜'], avoids: ['香菜'] },
  }
  const editable = editableFoodProfile(user)
  assert.deepEqual(editable.tastes, ['鲜香', '甜'])
  assert.deepEqual(editable.avoided, ['牛肉', '香菜'])
  const saved = finishFoodProfile(user, { ...editable, avoided: ['牛肉'] })
  assert.deepEqual(effectiveFoodProfile(saved).avoided, ['牛肉'])
  assert.deepEqual(effectiveFoodProfile(saved).tastes, ['鲜香', '甜'])
  assert.equal(saved.profile.name, user.profile.name)
})
test('restriction notices identify the type and matched ingredients, including incomplete data', () => {
  const profile = { ...cases[0].profile, allergens: ['大豆'], avoided: ['猪肉'] }
  const assessment = foodAssessment(recipes[0], profile)
  assert.deepEqual(assessment.conflicts.map(({kind,label,ingredients}) => [kind,label,ingredients]), [['allergen','大豆',['生抽']],['avoid','猪肉',['五花肉']]])
  assert.equal(foodAssessment(recipes.find((r) => r.id === 'unknown'), profile).incomplete, true)
  const trace = foodAssessment(recipes.find((r) => r.id === 'soup'), {...profile, allergens:['花生']})
  assert.match(trace.conflicts[0].ingredients.join(''), /步骤或准备/)
  assert.equal(foodAssessment(recipes.find((r) => r.id === 'mushroom'), profile).conflicts.length, 0)
})
test('excluded tastes lose priority and repeat ids cannot duplicate recommendations', () => {
  const profile = effectiveFoodProfile({ foodSetup:{profile:{...cases[0].profile,tastes:['辣']}}, profile:{likes:['辣','酸甜'],avoids:['辣']} })
  assert.deepEqual(profile.tastes, ['酸甜'])
  assert.deepEqual(rankedRecommendations([...recipes,...recipes],profile).map((e)=>e.recipe.id),rankedRecommendations(recipes,profile).map((e)=>e.recipe.id))
})

test('allergies and dislikes retain independent warning levels and no hit produces no conflicts', () => {
  const profile = { ...cases[0].profile, allergens: ['西红柿'], avoided: ['鸡蛋'] }
  const tomato = recipes.find((recipe) => recipe.id === 'tomato')
  assert.deepEqual(foodAssessment(tomato, profile).conflicts.map((item) => [item.label, item.level]), [['西红柿', 'attention'], ['鸡蛋', 'warning']])
  assert.deepEqual(foodAssessment(recipes.find((recipe) => recipe.id === 'mushroom'), profile).conflicts, [])
  assert.deepEqual(foodAssessment(recipes.find((recipe) => recipe.id === 'unknown'), profile).conflicts, [])
  const reversed = { ...tomato, ingredients: [{ name: '西红柿酱' }], steps: [], preparation: [] }
  assert.equal(foodAssessment(reversed, { ...profile, allergens: ['番茄'], avoided: [] }).conflicts[0].ingredients[0], '西红柿酱')
  assert.equal(foodAssessment(tomato, { ...profile, allergens: ['对西红柿过敏'], avoided: [] }).conflicts[0].level, 'attention')
})
