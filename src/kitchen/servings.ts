import type { Recipe } from './types'

/** Remove HowToCook's "×份数 / 份数 *" formula that can leak into amounts. */
export const cleanAmount = (amount: string) =>
  amount.replace(/[×*]\s*份数|份数\s*[×*]|份数/gi, '').replace(/\s+/g, ' ').trim() || '无'

const number = String.raw`(?:\d+(?:\.\d+)?(?:\s*/\s*\d+)?|半|[一二两三四五六七八九十百千]+)`
const units = ['千克','公斤','毫克','毫升','大汤匙','小茶匙','汤匙','茶匙','大勺','小勺','kg','mg','ml','克','斤','两','升','g','l','勺','杯','碗','滴','撮','片','瓣','根','枚','个','只','条','颗','粒','块','盒','罐','袋','包','张']
const measured = new RegExp(String.raw`(?<![\d./])(${number})(\s*[~～\-—–至到]\s*(${number}))?(\s*)(${units.join('|')})(?![a-zA-Z])`, 'gi')
const mass = /^(千克|公斤|毫克|毫升|kg|mg|ml|克|斤|两|升|g|l|大汤匙|小茶匙|汤匙|茶匙|大勺|小勺|勺|杯|碗|滴|撮)$/i
const digits: Record<string, number> = {一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9}
function value(token: string): number {
  token = token.replace(/\s/g, '')
  if (token === '半') return 0.5
  if (token.includes('/')) { const [a,b] = token.split('/').map(Number); return b ? a! / b : NaN }
  if (/^\d/.test(token)) return Number(token)
  let result = 0, digit = 0
  for (const char of token) {
    const unit = ({十:10,百:100,千:1000} as Record<string, number>)[char]
    if (unit) { result += (digit || 1) * unit; digit = 0 } else digit = digits[char] ?? 0
  }
  return result + digit
}
function format(n: number) {
  const rounded = Math.round(n * 100) / 100
  const fractions: [number,string][] = [[.125,'1/8'],[.25,'1/4'],[1/3,'1/3'],[.5,'1/2'],[2/3,'2/3'],[.75,'3/4']]
  if (Number.isInteger(rounded)) return String(rounded)
  return fractions.find(([v]) => Math.abs(rounded-v) < .005)?.[1] ?? String(rounded)
}
export function parseServings(text: string): number | null {
  const match = text.match(new RegExp(`(${number})(?:\\s*[~～\\-—–至到]\\s*${number})?\\s*(?:人|份)`))
  const n = match ? value(match[1]!) : NaN
  return n >= .5 && n <= 100 ? n : null
}
export function scaleText(text: string, factor: number, names: string[] = [], amount = false): string {
  if (!(factor > 0) || !Number.isFinite(factor) || Math.abs(factor - 1) < .0001) return text
  if (amount && /份数|人数|斤数|[%％]|[×*]|按口味/.test(text)) return text
  if (amount && new RegExp(`^${number}$`).test(text.trim())) return format(value(text.trim()) * factor)
  return text.replace(measured, (full: string, first: string, range: string | undefined, second: string | undefined, space: string, unit: string, offset: number) => {
    const before = text.slice(Math.max(0, offset - 12), offset)
    const after = text.slice(offset + full.length, offset + full.length + 14)
    if (!amount) {
      if (/每\s*$|分成\s*$|切成\s*$|切为\s*$|厚\s*$|长\s*$|宽\s*$/.test(before) || /^(?:小时|钟头|分钟|厘米|毫米|大小|见方)/.test(after)) return full
      if (!mass.test(unit) && !names.some((name) => {
        const simple = name.split(/[（(、，,]/)[0]!.trim()
        return simple.length > 0 && (before + after).includes(simple)
      })) return full
    }
    const a = value(first), b = second ? value(second) : null
    if (!Number.isFinite(a) || (b != null && !Number.isFinite(b))) return full
    return format(a * factor) + (range && b != null ? range.replace(second!, format(b * factor)) : '') + space + unit
  })
}
export function scaleAmount(amount: string, factor: number, target: number | null = null) {
  const relative = /[×*]\s*(?:份数|人数|n\b)/gi
  if (target && relative.test(amount)) return scaleText(amount.replace(relative, '').trim(), target, [], true)
  return scaleText(amount, factor, [], true)
}
export function scaledRecipe(recipe: Recipe, base: number | null, target: number | null): Recipe {
  if (!base || !target || base <= 0 || target <= 0) return recipe
  const factor = target / base, names = recipe.ingredients.map((i) => i.name)
  return { ...recipe, servings: `${target} 人份`,
    ingredients: recipe.ingredients.map((i) => ({ ...i, amount: scaleAmount(i.amount, factor, target) })),
    preparation: recipe.preparation.map((s) => scaleText(s, factor, names)),
    steps: recipe.steps.map((s) => ({ ...s, title: scaleText(s.title, factor, names), text: scaleText(s.text, factor, names), cue: s.cue ? scaleText(s.cue, factor, names) : s.cue })),
    notes: recipe.notes.map((s) => scaleText(s, factor, names)),
  }
}
