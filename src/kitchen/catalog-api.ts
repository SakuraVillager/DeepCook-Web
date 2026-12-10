import { endpoint } from './api.ts'
import type { Recipe } from './types'
import type { Nutrition } from './nutrition.ts'

export interface ImageMapEntry {
  cover: string | null
  steps: Record<string, string>
}
export interface ImageMap {
  schema: number
  version: string
  recipes: Record<string, ImageMapEntry>
}

/**
 * Fetch the catalog image URL map from the community API.
 * Returns null when the API is unavailable so callers can keep the bundled
 * `photos/...` relative paths as a graceful fallback.
 */
export async function fetchImageMap(): Promise<ImageMap | null> {
  if (!endpoint) return null
  try {
    const response = await fetch(`${endpoint}/catalog/image-map`, {
      headers: { Accept: 'application/json' },
    })
    if (!response.ok) return null
    const data: unknown = await response.json()
    if (
      !data ||
      typeof data !== 'object' ||
      typeof (data as ImageMap).recipes !== 'object'
    )
      return null
    return data as ImageMap
  } catch {
    return null
  }
}

/** Overlay remote image URLs onto recipes, keeping the originals as fallback. */
export function applyImageMap(recipes: Recipe[], map: ImageMap | null): Recipe[] {
  if (!map) return recipes
  return recipes.map((recipe) => {
    const entry = map.recipes[recipe.id]
    if (!entry) return recipe
    const cover = entry.cover ?? recipe.cover
    let changed = cover !== recipe.cover
    const steps = recipe.steps.map((step) => {
      const url = entry.steps?.[String(step.order)]
      if (!url || url === step.image) return step
      changed = true
      return { ...step, image: url }
    })
    return changed ? { ...recipe, cover, steps } : recipe
  })
}

export interface CatalogMetaEntry {
  nutrition: Nutrition | null
  ratingCounts: number[]
}
export interface CatalogMeta {
  schema: number
  version: string
  recipes: Record<string, CatalogMetaEntry>
}

/** Fetch per-recipe nutrition + rating distribution from the community API. */
export async function fetchCatalogMeta(): Promise<CatalogMeta | null> {
  if (!endpoint) return null
  try {
    const response = await fetch(`${endpoint}/catalog/meta`, {
      headers: { Accept: 'application/json' },
    })
    if (!response.ok) return null
    const data: unknown = await response.json()
    if (
      !data ||
      typeof data !== 'object' ||
      typeof (data as CatalogMeta).recipes !== 'object'
    )
      return null
    return data as CatalogMeta
  } catch {
    return null
  }
}
