import { createContext, useContext } from 'react'
import type { Recipe, SavedRecipe, UserData } from './types'
import type { AccountState } from './useAccount'
export type Go = (path: string, options?: { replace?: boolean }) => void
export interface KitchenContext {
  catalog: Recipe[]
  user: UserData
  account: AccountState
  ready: boolean
  interactive: boolean
  go: Go
  commit: (transform: (data: UserData) => UserData) => Promise<void>
  refreshUser: () => Promise<{ data: UserData; cached: boolean } | undefined>
  notify: (text: string, undo?: () => void) => void
  favorite: (recipe: Recipe) => void
  setFavorite: (recipeId: string, saved: boolean) => Promise<SavedRecipe | undefined>
  guard: { current: (() => boolean) | null }
}
export const Kitchen = createContext<KitchenContext | null>(null)
export function useKitchen() {
  const context = useContext(Kitchen)
  if (!context) throw new Error('Kitchen provider missing')
  return context
}
