import { useEffect, useState } from 'react'
import { useKitchen } from './context'
import type { Recipe } from './types'
import { parseServings, scaledRecipe } from './servings'

export function useServings(recipe?: Recipe) {
  const { account } = useKitchen()
  const key = `deepcook-servings/${account.account?.id ?? 'guest'}/${recipe?.id}/${recipe?.version}`
  const readSelection = (): { base: number; target: number } | null => {
    try { const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null'); return saved?.base >= .5 && saved.base <= 100 && Number.isInteger(saved.target) && saved.target >= 1 && saved.target <= 100 ? saved : null } catch { return null }
  }
  const [stored, setStored] = useState(() => ({ key, value: readSelection() }))
  const selection = stored.key === key ? stored.value : null
  useEffect(() => {
    if (stored.key !== key) setStored({ key, value: readSelection() })
  }, [key, stored.key])
  const select = (base: number, target: number | null) => {
    const next = target == null ? null : { base, target }
    setStored({ key, value: next })
    try { if (next) sessionStorage.setItem(key, JSON.stringify(next)); else sessionStorage.removeItem(key) } catch { /* Selection still works without session storage. */ }
  }
  return { recipe: recipe ? scaledRecipe(recipe, selection?.base ?? null, selection?.target ?? null) : undefined, selection, select }
}
export function ServingsPicker({ original, selection, select }: {
  original: Recipe
  selection: { base: number; target: number } | null
  select: (base: number, target: number | null) => void
}) {
  const [base, setBase] = useState(String(selection?.base ?? parseServings(original.servings) ?? ''))
  const [target, setTarget] = useState(String(selection?.target ?? ''))
  useEffect(() => { setTarget(String(selection?.target ?? '')) }, [selection])
  const validBase = Number(base) >= .5 && Number(base) <= 100
  return <form className="k-servings-picker" aria-label="调整用餐人数" onSubmit={(event) => { event.preventDefault(); if (validBase) select(Number(base), Number(target)) }}>
    <div className="k-servings-picker__quick"><span>用餐人数</span>{[1,2,4,6].map((n) => <button type="button" key={n} disabled={!validBase} aria-pressed={selection?.target === n} onClick={() => select(Number(base), n)}>{n} 人份</button>)}<button type="button" onClick={() => select(Number(base) || 1, null)}>原始份量</button></div>
    <div className="k-servings-picker__custom"><label>原配方人数<input type="number" required min="0.5" max="100" step="0.5" value={base} onChange={(e) => setBase(e.target.value)} /></label><label>自定义人数<input type="number" required min="1" max="100" step="1" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="例如 3" /></label><button type="submit">换算 ↗</button></div>
    <p>{selection ? `已按 ${selection.base} → ${selection.target} 人份换算。` : `原始份量：${original.servings}。`}{!parseServings(original.servings) ? '请先填写原配方人数。' : /[~～\-—–至到]/.test(original.servings) ? '范围份量按较小人数预填，可调整。' : ''}明确用量同步更新；时间、温度、切块尺寸及“适量”等保留原文，调味请按口味调整。营养估算对应原配方。</p>
  </form>
}
