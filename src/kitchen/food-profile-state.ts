import type { FoodProfile, UserData } from './types'

export function editableFoodProfile(user: UserData): FoodProfile {
  if (user.foodSetup.draft) return user.foodSetup.draft
  const profile = user.foodSetup.profile
  return {
    ...profile,
    tastes: [...new Set([...profile.tastes, ...user.profile.likes])],
    avoided: [...new Set([...profile.avoided, ...user.profile.avoids])],
  }
}

export function finishFoodProfile(user: UserData, profile: FoodProfile): UserData {
  return {
    ...user,
    profile: { ...user.profile, likes: [], avoids: [] },
    foodSetup: { profile, draft: null, page: 0, completed: true },
  }
}
