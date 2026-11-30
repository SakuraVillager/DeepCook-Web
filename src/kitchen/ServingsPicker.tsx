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
  const originalBase = parseServings(original.servings)
  const base = selection?.base ?? originalBase ?? 1
  const count = selection?.target ?? base
  const [input, setInput] = useState(String(count))
  useEffect(() => setInput(String(count)), [count])

  const validCount = (value: number) => Number.isInteger(value) && value >= 1 && value <= 100
  const change = (value: number) => {
    if (!validCount(value)) return
    setInput(String(value))
    select(base, value)
  }
  const finishInput = () => {
    if (input.trim() && validCount(Number(input)) && Number(input) !== count) change(Number(input))
    else setInput(String(count))
  }
  return (
    <div className="k-servings-picker" role="group" aria-label="调整用餐人数">
      <span className="k-servings-picker__label">用餐人数</span>
      <div className="k-servings-picker__controls">
        <div className="k-servings-picker__stepper">
          <button type="button" aria-label="减少用餐人数" disabled={count <= 1} onClick={() => change(Math.ceil(count) - 1)}>−</button>
          <label className="k-servings-picker__count">
            <input
              type="number"
              aria-label="用餐人数"
              min="1"
              max="100"
              step="1"
              inputMode="numeric"
              value={input}
              onChange={(event) => {
                const next = event.target.value
                setInput(next)
                if (next.trim() && validCount(Number(next))) select(base, Number(next))
              }}
              onBlur={finishInput}
              onKeyDown={(event) => {
                if (event.key === 'Enter') { event.preventDefault(); finishInput(); event.currentTarget.blur() }
              }}
            />
            <span aria-hidden="true">人</span>
          </label>
          <button type="button" aria-label="增加用餐人数" disabled={count >= 100} onClick={() => change(Math.floor(count) + 1)}>+</button>
        </div>
        <button type="button" className="k-servings-picker__reset" aria-label="恢复原份量" title="恢复原份量" disabled={!selection} onClick={() => { setInput(String(originalBase ?? 1)); select(base, null) }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 10a9 9 0 1 1 2.7 8.4" /><path d="M3 4v6h6" />
          </svg>
        </button>
      </div>
    </div>
  )
}
