import type { FoodProfile, Recipe } from './types'
import { foodAssessment } from './food-recommendations'

export function FoodWarning({ recipe, profile }: { recipe: Recipe; profile: FoodProfile }) {
  const { conflicts } = foodAssessment(recipe, profile)
  if (!conflicts.length) return null
  const attention = conflicts.some((item) => item.level === 'attention')
  return (
    <aside className={`k-food-warning is-${attention ? 'attention' : 'warning'}`} aria-label="饮食与过敏原提醒">
      <h2>这道菜与你的饮食限制有冲突</h2>
      {(['attention', 'warning'] as const).map((level) => {
        const matched = conflicts.filter((item) => item.level === level)
        if (!matched.length) return null
        return <section className={`k-food-warning__group is-${level}`} data-level={level} key={level}>
          <h3><span className="k-food-warning__badge">{level.toUpperCase()}</span>{level === 'attention' ? '过敏 / 不耐受' : '饮食偏好'}</h3>
          <ul>{matched.map((conflict, index) => <li key={`${conflict.kind}-${index}`}><b>{conflict.kind === 'allergen' ? '过敏 / 不耐受' : conflict.kind === 'avoid' ? '不喜欢 / 忌口' : conflict.kind === 'diet' ? '饮食方式' : '辣度'}：{conflict.label}</b> · {conflict.ingredients.join('、')}</li>)}</ul>
        </section>
      })}
    </aside>
  )
}
