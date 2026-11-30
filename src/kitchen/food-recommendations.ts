import rules from '../data/food-rules.json' with { type: 'json' }
import type { FoodProfile, Recipe, UserData } from './types'

const foodSynonyms: Record<string, string> = rules.synonyms
const foodAliasPattern = new RegExp(Object.keys(foodSynonyms).sort((a, b) => b.length - a.length)
  .map((alias) => alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g')
const normalizeFood = (text: string) => text.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '')
  .replace(foodAliasPattern, (alias) => foodSynonyms[alias]!)
const has = (value: string, terms: string[]) => {
  const normalized = normalizeFood(value)
  return terms.some((term) => { const food = normalizeFood(term); return food.length > 0 && normalized.includes(food) })
}
const customFoodTerms = (label: string) => label.split(/[、,，/|；;（）()]+/)
  .map((term) => term.trim().replace(/^(?:不喜欢吃|不喜欢|不想吃|不吃|对)/, '').replace(/(?:过敏|不耐受)$/, '').trim())
  .filter(Boolean)
const ingredientTerms = (label: string) => aliases[label] ?? customFoodTerms(label).flatMap((term) => aliases[normalizeFood(term)] ?? [term])

const aliases: Record<string, string[]> = rules.aliases
const cuisines: Record<string, string[]> = rules.cuisines
const tastes: Record<string, string[]> = rules.tastes

/** Include both generations of cloud preferences; exclusions always take priority. */
export function effectiveFoodProfile(user: Pick<UserData, 'foodSetup' | 'profile'>): FoodProfile {
  const profile = user.foodSetup.profile
  const avoided = [...new Set([...profile.avoided, ...user.profile.avoids])]
  return { ...profile, avoided, tastes: [...new Set([...profile.tastes, ...user.profile.likes])].filter((taste) => !avoided.includes(taste)) }
}
export function hasFoodAnswers(profile: FoodProfile) {
  return profile.cuisines.length > 0 || profile.spice != null || profile.tastes.length > 0 ||
    profile.diet != null || profile.allergens != null || profile.avoided.length > 0 ||
    profile.experience != null || profile.minutes != null || profile.servings != null || profile.goals.length > 0
}
export function hasFoodRestrictions(profile: FoodProfile) {
  return Boolean(profile.allergens?.length || profile.avoided.length || profile.spice === '不吃辣' || ['蛋奶素', '纯素'].includes(profile.diet ?? ''))
}
export interface FoodConflict { kind: 'allergen' | 'avoid' | 'diet' | 'spice'; level: 'attention' | 'warning'; label: string; ingredients: string[] }
export function foodAssessment(recipe: Recipe, profile: FoodProfile) {
  const names = recipe.ingredients.map((item) => item.name.trim())
  // Also inspect cooking instructions: some recipes mention a seasoning only in a step.
  const instructions = [...recipe.preparation, ...recipe.steps.map((step) => step.text)]
  const conflicts: FoodConflict[] = []
  const add = (kind: FoodConflict['kind'], label: string, terms: string[], clean: (text: string) => string = (text) => text) => {
    const ingredients = names.filter((name) => has(clean(name), terms))
    if (instructions.some((text) => has(clean(text), terms))) ingredients.push('步骤或准备中提及相关食材')
    if (ingredients.length) conflicts.push({ kind, level: kind === 'allergen' ? 'attention' : 'warning', label, ingredients: [...new Set(ingredients)] })
  }
  const plantFree = (text: string) => rules.plantNames.reduce((value, term) => value.replaceAll(term, ''), text)
  const aliasClean = (term: string) => ['牛奶及乳制品', '鱼类', '贝类', '海鲜', '动物内脏', '内脏'].includes(term) ? plantFree : (text: string) => text
  for (const term of profile.allergens ?? []) add('allergen', term, ingredientTerms(term), aliasClean(term))
  for (const term of profile.avoided) add('avoid', term, ingredientTerms(term), aliasClean(term))
  if (profile.spice === '不吃辣') add('spice', '不吃辣', aliases['辣']!)
  if (['蛋奶素', '纯素'].includes(profile.diet ?? ''))
    add('diet', profile.diet!, rules.animal, (text) => plantFree(text).replaceAll('鸡蛋', '').replaceAll('鸭蛋', '').replaceAll('鹌鹑蛋', ''))
  if (profile.diet === '纯素') add('diet', '纯素（蛋奶及蜂蜜）', rules.nonVegan, plantFree)
  const incomplete = hasFoodRestrictions(profile) && (!names.length || names.some((name) => !name || name === '无'))
  return { conflicts, incomplete, eligible: !incomplete && conflicts.length === 0 }
}
export const matchesFoodExclusions = (recipe: Recipe, profile: FoodProfile) => foodAssessment(recipe, profile).eligible

export interface FoodRecommendation { recipe: Recipe; score: number; reasons: string[] }
/** Deterministic ranking, with catalog order as the tie breaker; never fill with excluded dishes. */
export function rankedRecommendations(recipes: Recipe[], profile: FoodProfile): FoodRecommendation[] {
  const unique = [...new Map(recipes.map((recipe) => [recipe.id, recipe])).values()]
  if (!hasFoodAnswers(profile)) return unique.filter((recipe) => recipe.featured).slice(0, 6).map((recipe) => ({ recipe, score: 1, reasons: ['精选菜谱'] }))
  return unique.filter((recipe) => matchesFoodExclusions(recipe, profile)).map((recipe) => {
    const text = [recipe.title, recipe.description, recipe.region, ...recipe.categories, ...recipe.ingredients.map((item) => item.name)].join(' ')
    const reasons: string[] = []
    let score = recipe.featured ? rules.weights.featured : 0
    const reward = (condition: boolean, weight: number, reason: string) => { if (condition) { score += weight; reasons.push(reason) } }
    const cuisineMatches = profile.cuisines.filter((choice) => has(text, cuisines[choice] ?? []))
    reward(cuisineMatches.length > 0, rules.weights.cuisine, cuisineMatches.join('、'))
    const tasteMatches = profile.tastes.filter((taste) => taste !== '都喜欢' && has(text, tastes[taste] ?? [taste]))
    reward(tasteMatches.length > 0, rules.weights.taste * Math.min(tasteMatches.length, 3), `口味：${tasteMatches.join('、')}`)
    reward(profile.minutes != null && profile.minutes > 0 && recipe.minutes != null && recipe.minutes <= profile.minutes, rules.weights.time, '符合用时偏好')
    reward(profile.experience === '刚开始学' && recipe.difficulty != null && recipe.difficulty <= 2, rules.weights.beginner, '新手易上手')
    reward(profile.goals.includes('快手解决一餐') && recipe.minutes != null && recipe.minutes <= 30, rules.weights.quick, '快手一餐')
    reward(profile.goals.includes('学会做新菜') && recipe.difficulty != null && recipe.difficulty <= 2, rules.weights.learn, '适合学做新菜')
    reward(profile.goals.includes('尝试不同风味') && !['中式', '无'].includes(recipe.region), rules.weights.explore, '探索不同风味')
    reward(['中辣', '重辣'].includes(profile.spice ?? '') && recipe.ingredients.some((item) => has(item.name, aliases['辣']!)), rules.weights.spicy, '偏爱的辣味')
    return { recipe, score, reasons: reasons.length ? reasons : ['换一道日常灵感'] }
  }).sort((a, b) => b.score - a.score).slice(0, 6)
}
export const recommendRecipes = (recipes: Recipe[], profile: FoodProfile) => rankedRecommendations(recipes, profile).map((entry) => entry.recipe)
