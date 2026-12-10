import estimates from '../data/nutrition-estimates.json' with { type: 'json' }
import type { Recipe } from './types'

export interface Nutrition {
  calories: number | null
  fat: number | null
  protein: number | null
  carbs: number | null
  fiber: number | null
  sodium: number | null
  basis: 'serving' | 'recipe'
  servings: number | null
  note: string
}

type Entry = { recipeKey: string[]; values: Nutrition }
const entries = estimates.recipes as Record<string, Entry>

// Server-provided nutrition (GET /catalog/meta) overrides the bundled estimates.
let remote: Record<string, Nutrition> = {}
export function setRemoteNutrition(map: Record<string, Nutrition>) {
  remote = map
}

export function recipeNutrition(recipe: Recipe): Nutrition | null {
  if (recipe.nutrition)
    return {
      calories: recipe.nutrition.calories,
      fat: recipe.nutrition.fat,
      protein: recipe.nutrition.protein,
      carbs: recipe.nutrition.carbs,
      fiber: null,
      sodium: null,
      basis: 'serving',
      servings: null,
      note: '由你手动填写；仅供饮食参考。',
    }
  const remoteHit = remote[recipe.id]
  if (remoteHit) return remoteHit
  const entry = entries[recipe.id]
  if (!entry) return null
  const key = [
    recipe.servings,
    ...recipe.ingredients.flatMap((i) => [i.name, i.amount]),
  ]
  if (
    key.length !== entry.recipeKey.length ||
    key.some((value, i) => value !== entry.recipeKey[i])
  )
    return null
  return entry.values
}
