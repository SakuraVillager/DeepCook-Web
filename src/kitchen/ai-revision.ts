import type { Ingredient, Recipe, Step } from './types'

type DiffLine = { kind: 'remove' | 'add'; text: string }
type DiffSection = { title: string; lines: DiffLine[] }
export type RecipeRevision = { recipe: Recipe; originalTitle: string; diff: DiffSection[] }
export const REVISION_LIMIT = 16_000
const SHAPE_ERROR = '小厨返回的修改格式不完整，请重试或缩小修改范围。'
const fields = ['title', 'region', 'description', 'categories', 'minutes', 'difficulty', 'servings', 'ingredients', 'preparation', 'steps', 'notes']
const revisionMarker = '```deepcook-revision'
const revisionStart = /^```deepcook-revision[ \t]*(?:\r?\n|$)/m
const revisionEnd = /^```[ \t]*(?:\r?\n|$)/m

export function readRevisionReply(output: string, finished = false) {
  const start = revisionStart.exec(output)
  if (!start) {
    // A stream chunk can end anywhere in the opening marker.
    const lastLine = output.lastIndexOf('\n') + 1
    const trailing = output.slice(lastLine).trimEnd()
    const before = !finished && revisionMarker.startsWith(trailing) ? output.slice(0, lastLine) : output
    return { before, after: '', revision: undefined, incomplete: false }
  }
  const before = output.slice(0, start.index).trimEnd()
  const remaining = output.slice(start.index + start[0].length)
  const end = revisionEnd.exec(remaining)
  if (!end) return { before, after: '', revision: undefined, incomplete: true }
  const after = remaining.slice(end.index + end[0].length).trimStart()
  if (revisionStart.test(after)) return { before, after: '', revision: undefined, incomplete: true }
  const lastLine = after.lastIndexOf('\n') + 1
  const safeAfter = !finished && revisionMarker.startsWith(after.slice(lastLine).trimEnd()) ? after.slice(0, lastLine) : after
  return { before, after: safeAfter, revision: remaining.slice(0, end.index), incomplete: false }
}

// Positions are only a reference to the snapshot shown to the model.
export function revisionContext(recipe: Recipe) {
  const { title, region, description, categories, minutes, difficulty, servings, preparation, notes } = recipe
  return JSON.stringify({
    title, region, description, categories, minutes, difficulty, servings, preparation, notes,
    ingredients: recipe.ingredients.map(({ name, amount }, index) => ({ from: index + 1, name, amount })),
    steps: recipe.steps.map(({ title, text, cue }, index) => ({ from: index + 1, title, text, cue: cue ?? '' })),
  })
}

function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error(SHAPE_ERROR)
  return value as Record<string, unknown>
}

function text(value: unknown, maximum: number, required = false) {
  if (typeof value !== 'string' || value.length > maximum || (required && !value.trim())) throw new Error(SHAPE_ERROR)
  return value.trim()
}

function number(value: unknown, maximum: number) {
  if (value === null) return null
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > maximum) throw new Error(SHAPE_ERROR)
  return value
}

function list(value: unknown, required = false): unknown[] {
  if (!Array.isArray(value) || value.length > 200 || (required && !value.length)) throw new Error(SHAPE_ERROR)
  return value
}

function originalIndex(value: unknown, size: number, claimed: Set<number>) {
  if (value === null) return null
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > size || claimed.has(value)) throw new Error(SHAPE_ERROR)
  claimed.add(value)
  return value - 1
}

function ingredientsForCopy(value: unknown, original: Ingredient[]) {
  const claimed = new Set<number>()
  return list(value, true).map((item) => {
    const row = record(item)
    const index = originalIndex(row.from, original.length, claimed)
    return {
      id: index === null ? `i-${crypto.randomUUID()}` : original[index]!.id,
      name: text(row.name, 2000, true),
      amount: text(row.amount, 2000) || '无',
    }
  })
}

function stepsForCopy(value: unknown, original: Step[]) {
  const claimed = new Set<number>()
  return list(value, true).map((item, order) => {
    const row = record(item)
    const index = originalIndex(row.from, original.length, claimed)
    const source = index === null ? undefined : original[index]
    const title = text(row.title, 200) || `第 ${order + 1} 步`
    const body = text(row.text, 20_000, true)
    const cue = text(row.cue ?? '', 2000)
    const unchanged = source?.title === title && source.text === body && (source.cue ?? '') === cue
    return {
      ...(unchanged ? source : {}),
      id: source?.id ?? `s-${crypto.randomUUID()}`,
      order: order + 1,
      title,
      text: body,
      cue,
    }
  })
}

function diffLines(before: string[], after: string[]): DiffLine[] {
  const shared = Array.from({ length: before.length + 1 }, () => new Uint16Array(after.length + 1))
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      shared[i]![j] = before[i] === after[j]
        ? 1 + shared[i + 1]![j + 1]!
        : Math.max(shared[i + 1]![j]!, shared[i]![j + 1]!)
    }
  }
  const changes: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i] === after[j]) {
      i++
      j++
    } else if (i < before.length && (j === after.length || shared[i + 1]![j]! >= shared[i]![j + 1]!)) {
      changes.push({ kind: 'remove', text: before[i++]! })
    } else {
      changes.push({ kind: 'add', text: after[j++]! })
    }
  }
  return changes
}

function compare(before: Recipe, after: Recipe): DiffSection[] {
  const metadata = [
    ['菜名', before.title, after.title],
    ['菜系', before.region, after.region],
    ['简介', before.description, after.description],
    ['参考用时', before.minutes == null ? '' : `${before.minutes} 分钟`, after.minutes == null ? '' : `${after.minutes} 分钟`],
    ['烹饪难度', before.difficulty == null ? '' : `${before.difficulty} / 5`, after.difficulty == null ? '' : `${after.difficulty} / 5`],
    ['份量', before.servings, after.servings],
  ] as const
  const ingredientLine = ({ name, amount }: Ingredient) => [name, amount].filter(Boolean).join(' · ')
  const stepLine = ({ title, text, cue }: Step) => [title, text, cue ? `提示：${cue}` : ''].filter(Boolean).join('\n')
  const sections: Array<[string, string[], string[]]> = [
    ...metadata.map(([label, oldValue, newValue]): [string, string[], string[]] => [label, oldValue ? [oldValue] : [], newValue ? [newValue] : []]),
    ['分类', before.categories, after.categories],
    ['材料', before.ingredients.map(ingredientLine), after.ingredients.map(ingredientLine)],
    ['准备工作', before.preparation, after.preparation],
    ['步骤', before.steps.map(stepLine), after.steps.map(stepLine)],
    ['注意事项', before.notes, after.notes],
  ]
  return sections.map(([title, oldValue, newValue]) => ({ title, lines: diffLines(oldValue, newValue) })).filter(({ lines }) => lines.length)
}

function parseReply(response: string) {
  let decoded: unknown
  try {
    const trimmed = response.trim()
    const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
    decoded = JSON.parse(fenced ? fenced[1]! : trimmed)
  } catch {
    throw new Error(SHAPE_ERROR)
  }
  return record(decoded)
}

function finishRevision(original: Recipe, draft: Recipe): RecipeRevision {
  const refs = new Set(draft.ingredients.map(({ id }) => id))
  const recipe: Recipe = {
    ...draft,
    id: `user-${crypto.randomUUID()}`,
    version: 1,
    featured: false,
    steps: draft.steps.map((step) => ({
      ...step, ingredientRefs: step.ingredientRefs?.filter((ref) => refs.has(ref)),
    })),
    source: { ...original.source, license: `${original.source.license.slice(0, 1960)} · 由小厨协助修订` },
    collection: '我的菜谱',
  }
  const diff = compare(original, recipe)
  if (!diff.length) throw new Error('这次没有生成可保存的改动，请更具体地描述你想调整的地方。')
  return { recipe, originalTitle: original.title, diff }
}

export function parseRecipeRevision(base: Recipe, response: string, original = base): RecipeRevision {
  const result = parseReply(response)
  if (Object.keys(result).some((key) => !fields.includes(key))) throw new Error(SHAPE_ERROR)
  const supplied = (key: string) => Object.hasOwn(result, key)
  return finishRevision(original, {
    ...base,
    title: supplied('title') ? text(result.title, 200, true) : base.title,
    region: supplied('region') ? text(result.region, 200) || '无' : base.region,
    description: supplied('description') ? text(result.description, 20_000) : base.description,
    categories: supplied('categories') ? [...new Set(list(result.categories).map((item) => text(item, 200, true)))] : base.categories,
    minutes: supplied('minutes') ? number(result.minutes, 100_000) : base.minutes,
    difficulty: supplied('difficulty') ? number(result.difficulty, 5) : base.difficulty,
    servings: supplied('servings') ? text(result.servings, 200) || '无' : base.servings,
    ingredients: supplied('ingredients') ? ingredientsForCopy(result.ingredients, base.ingredients) : base.ingredients,
    preparation: supplied('preparation') ? list(result.preparation).map((item) => text(item, 20_000, true)) : base.preparation,
    steps: supplied('steps') ? stepsForCopy(result.steps, base.steps) : base.steps,
    notes: supplied('notes') ? list(result.notes).map((item) => text(item, 20_000, true)) : base.notes,
  })
}

export function parseStepRevision(base: Recipe, stepIndex: number, response: string, original = base) {
  const result = parseReply(response)
  if (result.scope === 'recipe') {
    return { type: 'whole' as const, suggestion: text(result.suggestion, 3000, true) }
  }
  const source = base.steps[stepIndex]
  if (result.scope !== 'step' || !source || Object.keys(result).some((key) => key !== 'scope' && key !== 'step')) {
    throw new Error(SHAPE_ERROR)
  }
  const values = record(result.step)
  if (Object.keys(values).some((key) => !['title', 'text', 'cue'].includes(key))) throw new Error(SHAPE_ERROR)
  const title = text(values.title, 200)
  const body = text(values.text, 20_000, true)
  const cue = text(values.cue ?? '', 2000)
  const revised = base.steps.map((item, index) => index !== stepIndex ? item : {
    ...item, title, text: body, cue,
    image: body === item.text && title === item.title ? item.image : undefined,
  })
  return { type: 'preview' as const, proposal: finishRevision(original, { ...base, steps: revised }) }
}
