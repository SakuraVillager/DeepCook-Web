import type { FoodProfile, Recipe } from './types'
import { foodAssessment, foodNotice, hasFoodRestrictions } from './food-recommendations'

export function FoodWarning({ recipe, profile }: { recipe: Recipe; profile: FoodProfile }) {
  if (!hasFoodRestrictions(profile)) return null
  const { conflicts, incomplete } = foodAssessment(recipe, profile)
  return (
    <aside className={`k-food-warning${conflicts.length || incomplete ? ' has-conflict' : ''}`} aria-label="饮食与过敏原提醒">
      <h2>{conflicts.length ? '这道菜与你的饮食限制有冲突' : incomplete ? '食材信息不完整，请先核对' : '下厨前，请核对你的饮食限制'}</h2>
      {conflicts.length > 0 && <ul>{conflicts.map((conflict, index) => <li key={`${conflict.kind}-${index}`}><b>{conflict.kind === 'allergen' ? '过敏 / 不耐受' : conflict.kind === 'avoid' ? '忌口' : conflict.kind === 'diet' ? '饮食方式' : '辣度'}：{conflict.label}</b> · {conflict.ingredients.join('、')}</li>)}</ul>}
      {!conflicts.length && <p>已记录：{[...(profile.allergens ?? []), ...profile.avoided, ...(['蛋奶素', '纯素'].includes(profile.diet ?? '') ? [profile.diet] : []), ...(profile.spice === '不吃辣' ? ['不吃辣'] : [])].join('、')}。</p>}
      <p>{foodNotice}</p>
    </aside>
  )
}
