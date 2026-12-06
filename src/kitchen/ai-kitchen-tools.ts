import { canonical, emptyFoodProfile } from './domain.ts'
import { matchesFoodExclusions } from './food-recommendations.ts'
import { recipeNutrition } from './nutrition.ts'
import type { FoodProfile, Recipe } from './types'

export interface RecipeChoice {
  id: string
  title: string
  summary?: string
}

type Diet = { oil: boolean; fat: boolean; salt: boolean }
type Search = { query: string; avoid: string[]; diet: Diet; minutes?: number; limit: number }
export type KitchenIntent =
  | { type: 'favorite'; target: string; saved: boolean }
  | { type: 'favorites'; search: Search }
  | { type: 'search'; search: Search }
  | { type: 'details'; target: string }

const hypertension = /高血压|血压(?:偏高|有点高|有些高|高)/
const oil = /少油|低油|控油|无油|清淡|控脂|减脂/
const fat = /少脂|低脂|控脂|减脂|少肥肉/
const salt = /低盐|少盐|低钠|少钠|控盐|少咸/
const ordinal = '一二三四五'
const reference = /^(?:第([一二三四五1-5])[道个项]|([一二三四五1-5])号)(?:菜(?:谱)?)?$/
const currentReference = /^(?:这(?:道|个)(?:菜(?:谱)?)?|当前(?:这道)?菜(?:谱)?|现在这道菜?|它)$/
const previousReference = /^(?:上一道|刚才那道|上面那道|刚推荐的(?:那道)?)(?:菜(?:谱)?)?$/
const quotedTitle = /^[《「“"']|[》」”"']$/g

function searchCriteria(text: string): Search {
  const bloodPressure = hypertension.test(text)
  const diet = {
    oil: bloodPressure || oil.test(text),
    fat: bloodPressure || fat.test(text),
    salt: bloodPressure || salt.test(text),
  }
  const minutes = text.match(/(\d{1,3})\s*分钟(?:以内|之内|内)|(?:不超过|最多)\s*(\d{1,3})\s*分钟/)
  const count = text.match(/(?:推荐|找|搜|来|做|给我|前)\s*([一二两三四五1-5])[道个]/)
  const number = count?.[1]
  const limit = number === '两' ? 2 : number ? Number(number) || ordinal.indexOf(number) + 1 : 0
  const avoid: string[] = []
  const query = text.split(/[，,。；;！!?？]/).map((part) => part
    .replace(/(?:不要放|别放|不放|不要|不吃|避开|去掉)([\p{L}]{1,18}?)(?=的菜|的食物|$)|对([\p{L}]{1,18}?)(?:过敏|不耐受)/gu,
      (_match, excluded?: string, allergen?: string) => { avoid.push((excluded ?? allergen)!.trim()); return '' })
    .replace(/(?:我|他|她)?(?:最近|这两天)?(?:有点|有些|有|是)?(?:高血压|血压(?:偏高|有点高|有些高|高))/g, '')
    .replace(/(?:查找|能不能|可不可以|请|可以|我想|想要|帮我|给我|给他|给她|告诉我|小厨|想吃|适合吃|适合|推荐|建议|挑选|找找|找|搜索|查询|查一下|搜一下|搜|做什么|吃什么|还有哪些|有哪些|哪几道|哪些|有没有|有啥|看看|看一下|查看|打开|列出|我的|我|收藏夹里|收藏夹|已收藏|收藏了|收藏的|收藏|里有)/g, '')
    .replace(/\d{1,3}\s*分钟(?:以内|之内|内)|(?:不超过|最多)\s*\d{1,3}\s*分钟|[几两一二三四五1-5][道个]|几种|一些|一点|几款|哪道|什么|这样|的|一下|吗|呢|吧/g, '')
    .replace(/少油|低油|控油|无油|清淡|少脂|低脂|控脂|减脂|少肥肉|低盐|少盐|低钠|少钠|控盐|少咸/g, '')
    .replace(/菜谱|食谱|晚饭|午饭|午餐|晚餐|下饭菜|食物|菜式|菜品|料理|做菜|饭菜/g, '')
    .replace(/^(?:(?:想做|能做|想|要|用|来|有|吃|点|些|比如|里|看)\s*)+/, '')
    .trim(),
  ).filter((part) => part && part !== '菜').join(' ')
  return { query, avoid, diet, minutes: minutes ? Number(minutes[1] ?? minutes[2]) : undefined, limit }
}

export function kitchenIntent(question: string): KitchenIntent | undefined {
  const text = question.trim().replace(/^小厨(?:小厨)?[\s，,、]*/, '').replace(/[\s。！？.!?]+$/, '')
  const polite = /^(?:请|可以|可不可以|能不能|能|帮我|麻烦)/
  const request = text.replace(/^(?:(?:请|可以|可不可以|能不能|能|帮我|麻烦|给我|我想要|我想|想要|帮忙)[\s，,]*)+/, '')
  const direct = polite.test(text) ? request.replace(/(?:好吗|行吗|可以吗|吗|吧)$/, '') : request.replace(/吧$/, '')
  const favoriteList = /^(?:(?:查看|看看|打开|列出)(?:一下)?(?:我的)?收藏(?:夹)?|我的收藏(?:夹)?|收藏夹)$/.test(direct)
    || (/收藏(?:夹|了|有|的)|已收藏|有哪些收藏|我的收藏/.test(text)
      && /什么|哪些|有没有|看|列|查|找|推荐/.test(text))

  // Only a direct request can change a favorite. Free-form model replies stay read-only.
  const before = /^(取消收藏|(?:添加到|加到|加入|存到)(?:我的)?收藏夹?|收藏)(.*)$/.exec(direct)
  const after = /^(?:把|将)(.+?)(?:给我|帮我)?(取消收藏|(?:添加到|加到|加入|存到)(?:我的)?收藏夹?|收藏(?:起来|一下|到(?:我的)?收藏夹?)?)$/.exec(direct)
  const operation = before?.[1] ?? after?.[2]
  if (operation) {
    const target = (before?.[2] ?? after?.[1] ?? '').trim().replace(/^一下\s*|(?:一下|起来|吧|到(?:我的)?收藏夹?)$/g, '')
    if (!favoriteList && !/^(?:有|了|过|会|该|是|可以)|怎么|如何|还是|或者|之前|以后|[，,、。；;!?？]/.test(target)) {
      return { type: 'favorite', target, saved: operation !== '取消收藏' }
    }
  }
  if (favoriteList) return { type: 'favorites', search: searchCriteria(text) }

  const details = /^(?:查看|看一下|看看|介绍一下)(.+?)(?:的详情|的做法|的材料|的步骤|的营养|详情)$/.exec(direct)
    ?? /^(.+?)(?:怎么做|用哪些材料|需要什么材料|要什么材料|的做法|的详情|的步骤|的营养|的材料|(?:钠|脂肪|油|盐)有多少)$/.exec(direct)
  const detailTarget = details?.[1] ?? /^(?:查看|看下|看一下|看看)(第[一二三四五1-5][道个项])$/.exec(direct)?.[1]
  if (detailTarget) {
    return { type: 'details', target: detailTarget.replace(/^菜谱[《「“]?/, '') }
  }
  const asksForDishes = /推荐|(?:搜|找)(?:一[下道]|几道|个|菜谱|食谱|点|些)|(?:查|看)(?:一[下道])?.*菜谱|想吃|吃什么|有什么|有哪些|有没有/.test(text) || /^(?:查一下|查询)/.test(direct)
  if (asksForDishes || (hypertension.test(text) && /吃|食物|菜/.test(text))) {
    if (/^有没有.+(?:可以)?替代|材料怎么办|怎么搭配|哪种调料|怎么替换/.test(text)) return
    const search = searchCriteria(text)
    if (/推荐|(?:菜|食物|食谱|吃|晚饭|午饭|早餐|午餐|晚餐)/.test(text) || search.query) return { type: 'search', search }
  }
}

const topicTerms: Record<string, string[]> = {
  鸡肉: ['鸡肉', '鸡胸', '鸡腿', '公鸡', '母鸡', '全鸡', '整鸡', '童子鸡'],
  蔬菜: ['素食', '生菜', '青菜', '白菜', '菠菜', '西兰花', '花菜', '西葫芦', '胡萝卜'],
  素菜: ['素食'], 家常: ['家常菜'], 面条: ['面食', '面条'], 快手: ['快手菜'],
}
const fishTopics = ['鱼', '鱼菜', '鱼类', '鱼肉']
const fishIngredient = /^(?:鲜|冰冻|冷冻|净)?(?:鱼肉|鱼片|鱼块|鱼排|整鱼|鲈鱼|鲤鱼|鲫鱼|草鱼|鲢鱼|鳙鱼|鳜鱼|鲳鱼|黑鱼|武昌鱼|带鱼|鳕鱼|巴沙鱼|三文鱼|黄花鱼|龙利鱼|罗非鱼|金枪鱼|鲅鱼|鲷鱼|鲭鱼|石斑鱼|鲶鱼|鲷|鱼$)/

function indexLabel(value: string) {
  return canonical(value).replace(/\d+.*$/, '')
}

export function kitchenIndex(recipes: Recipe[]) {
  const byId = new Map<string, Recipe>()
  for (const recipe of recipes) if (!byId.has(recipe.id)) byId.set(recipe.id, recipe)
  const entries = [...byId.values()].map((recipe) => {
    const names = [recipe.title, ...(recipe.aliases ?? [])].map(canonical).filter(Boolean)
    const ingredients = recipe.ingredients.map((item) => indexLabel(item.name)).filter(Boolean)
    const terms = [...names, ...recipe.categories.map(canonical), canonical(recipe.region), ...ingredients].filter(Boolean)
    return { id: recipe.id, names, terms, ingredients, minutes: recipe.minutes }
  })
  const vocabulary = [...new Set([...Object.keys(topicTerms),
    ...entries.flatMap(({ terms }) => terms.filter((term) => term.length >= 2 && term.length <= 16)),
    ...fishTopics, '虾', '蟹', '鸡', '鸭', '蛋',
  ])].sort((left, right) => right.length - left.length)
  return { byId, entries, vocabulary }
}
type KitchenIndex = ReturnType<typeof kitchenIndex>

export function resolveKitchenRecipe(index: KitchenIndex, target: string, currentId: string | undefined, lastChoices: string[]) {
  let value = target.trim()
  if (value.endsWith('菜谱') && !currentReference.test(value) && !reference.test(value)) value = value.slice(0, -2)
  value = value.replace(quotedTitle, '')
  const position = value.match(reference)?.slice(1).find(Boolean)
  let id: string | undefined
  if (position) id = lastChoices[(Number(position) || ordinal.indexOf(position) + 1) - 1]
  else if (!value || currentReference.test(value)) id = currentId ?? (lastChoices.length === 1 ? lastChoices[0] : undefined)
  else if (previousReference.test(value)) id = lastChoices.length === 1 ? lastChoices[0] : undefined
  else {
    const name = canonical(value)
    const exact = index.entries.filter((entry) => entry.names.includes(name))
    const matches = exact.length || name.length < 2 ? exact : index.entries.filter((entry) => entry.names.some((part) => part.includes(name)))
    if (matches.length === 1) id = matches[0]!.id
    else if (matches.length > 1 && currentId && matches.some((entry) => entry.id === currentId)) id = currentId
  }
  return id ? index.byId.get(id) : undefined
}

const gentle = /清蒸|白灼|水煮|隔水蒸|大火蒸|上锅蒸|蒸熟|蒸至|蒸\d|小火煮|煮熟|煮至|炖|汆|凉拌|煮沸/
const heavy = /油炸|复炸|炸至|炸制|过油|糖醋|干锅|干煸|红烧|油焖|水煮(?:肉片|鱼|牛肉)/
const addedOil = /食用油|植物油|色拉油|菜籽油|玉米油|橄榄油|花生油|大豆油|葵花籽油|香油|麻油|芝麻油|猪油|牛油|辣油|红油|黄油|起锅烧油|倒(?:入|少许)油|淋(?:入|上)?热油|油锅|(?:下|加|放|倒|用)[^。，；、]{0,12}(?:汤匙油|大勺油|勺油|少许油|热油|一层油)|油[量温热锅]|^油$/
const fatty = /五花肉|肥肉|猪蹄|猪油|牛油|肥牛|肥羊|黄油|淡奶油|椰浆/
const highSalt = /(?:^盐(?:$|[、，,])|食用盐|食盐|海盐|粗盐|精盐|少许盐|加盐|抹盐|盐调味|盐腌|盐水|生抽|老抽|酱油|豉油|蚝油|虾皮|鱼露|味噌|味增|高汤料|味精|鸡精|豆瓣酱|榨菜|咸菜|咸蛋|剁椒|泡椒|培根|腊肉|火腿|浓汤宝|腐乳|豆豉|Masala)/i
const strongSalt = /腌制|盐焗|咸蛋|咸菜|榨菜|腊肉|火腿|培根/
const nonMeal = /饮品|甜点|烘焙|酱料|半成品/

function nutrients(recipe: Recipe, keys: ('fat' | 'sodium')[] = ['fat', 'sodium']) {
  const data = recipeNutrition(recipe)
  const basis = data?.basis === 'serving' ? '每份估算' : '整道配方估算'
  const values = keys.filter((key) => data?.[key] != null)
    .map((key) => key === 'fat' ? `脂肪 ${data!.fat} g` : `钠 ${data!.sodium} mg`)
  const missing = keys.filter((key) => data?.[key] == null).map((key) => key === 'fat' ? '脂肪' : '钠')
  return [values.length && `${basis}${values.join('、')}`, missing.length && `${missing.join('、')}暂无估算`].filter(Boolean).join('；')
}

function inspectDish(recipe: Recipe, diet: Diet) {
  const instructions = [...recipe.preparation, ...recipe.steps.map(({ title, text }) => `${title} ${text}`)]
  const names = recipe.ingredients.map(({ name }) => name)
  const text = [recipe.title, ...instructions].join(' ')
  const method = recipe.title.match(gentle)?.[0] ?? instructions.findLast((step) => gentle.test(step))?.match(gentle)?.[0]
  if (!method || heavy.test(text) || recipe.categories.some((category) => nonMeal.test(category))) return
  const listOil = recipe.ingredients.filter(({ name }) => addedOil.test(name))
  const oilInSteps = addedOil.test(text)
  const seasonings = recipe.ingredients.filter(({ name }) => highSalt.test(name))
  const saltInSteps = highSalt.test(text)
  if ((diet.fat || diet.oil) && (names.some((name) => fatty.test(name)) || /(?:一层|大量|足量)(?:的)?油/.test(text))) return
  if (diet.salt && strongSalt.test([recipe.title, ...names].join(' '))) return
  const data = recipeNutrition(recipe)
  const oilEvidence = listOil.length ? `配方用${listOil.slice(0, 2).map(({ name, amount }) => `${name}${amount && amount !== '无' ? ` ${amount}` : ''}`).join('、')}` : oilInSteps ? '步骤提到用油，可按清淡口味少放' : '配料表和步骤未见明显的加油用量'
  const saltEvidence = seasonings.length ? `配方有${seasonings.slice(0, 3).map(({ name }) => name).join('、')}，可按清淡口味酌减` : saltInSteps ? '步骤还提到加盐或含钠调味料' : '配料表和步骤未见明显的含钠调味料'
  const notes = [`菜谱步骤含「${method.replace(/\d$/, '')}」`, diet.oil || diet.fat ? oilEvidence : '', diet.salt ? saltEvidence : '']
  const keys: ('fat' | 'sodium')[] = []
  if (diet.fat || diet.oil) keys.push('fat')
  if (diet.salt) keys.push('sodium')
  const fatPenalty = diet.fat && data?.basis === 'serving' && data.fat != null ? Math.min(12, data.fat / 2) : 0
  const sodiumPenalty = diet.salt && data?.basis === 'serving' && data.sodium != null ? Math.min(16, data.sodium / 60) : 0
  return {
    score: (diet.oil || diet.fat ? (listOil.length || oilInSteps ? -10 : 10) : 0)
      + (diet.salt ? (seasonings.length || saltInSteps ? -5 * Math.max(seasonings.length, 1) : 10) : 0)
      + (data?.basis === 'serving' && keys.every((key) => data[key] != null) ? 2 : 0) - fatPenalty - sodiumPenalty,
    summary: `${notes.filter(Boolean).join('，')}。${nutrients(recipe, keys)}。`,
  }
}

export function searchKitchenRecipes(index: KitchenIndex, search: Search, profile?: FoodProfile, favorites?: string[]) {
  const isDietSearch = Object.values(search.diet).some(Boolean)
  const terms = search.query.split(/\s+/).flatMap((part) => {
    let rest = canonical(part)
    if (rest.endsWith('菜') && !index.vocabulary.includes(rest)) rest = rest.slice(0, -1)
    const hits: string[] = []
    for (const term of index.vocabulary) {
      if (!rest.includes(term)) continue
      hits.push(term)
      rest = rest.replaceAll(term, '')
    }
    rest = rest.replace(/^(?:几道|用|点|些|给他|能吃|好吃|比较|想|选|给|来|适宜|菜|食|简单|清爽|今天|晚上)+$/g, '')
    return rest ? [canonical(part)] : hits
  }).filter(Boolean)
  let entries = index.entries
  if (favorites) {
    const positions = new Map(favorites.map((id, i) => [id, i]))
    entries = entries.filter(({ id }) => positions.has(id)).sort((a, b) => positions.get(a.id)! - positions.get(b.id)!)
  }
  const candidates = entries.filter((entry) => {
    if (search.minutes != null && (entry.minutes == null || entry.minutes > search.minutes)) return false
    return terms.every((term) => fishTopics.includes(term)
      ? entry.ingredients.some((value) => fishIngredient.test(value))
      : (topicTerms[term] ?? [term]).some((word) => entry.terms.some((value) => value.includes(word))))
  })
  const preferences = (favorites === undefined || isDietSearch ? profile : undefined) ?? emptyFoodProfile()
  const restrictions = search.avoid.length ? { ...preferences, avoided: [...preferences.avoided, ...search.avoid] } : preferences
  const visible = candidates.flatMap((entry) => {
    const recipe = index.byId.get(entry.id)!
    if (!matchesFoodExclusions(recipe, restrictions)) return []
    const score = terms.filter((term) => entry.names.some((name) => name.includes(term))).length * 4
    if (!isDietSearch) return [{ id: recipe.id, title: recipe.title, summary: recipe.minutes == null ? undefined : `${recipe.minutes} 分钟`, score }]
    const details = inspectDish(recipe, search.diet)
    return details ? [{ id: recipe.id, title: recipe.title, summary: details.summary, score: score + details.score }] : []
  }).sort((a, b) => b.score - a.score)
  return {
    total: visible.length,
    choices: visible.slice(0, search.limit || (favorites ? 5 : 3)),
    isDietSearch,
  }
}

export function kitchenRecipeDetails(recipe: Recipe) {
  const ingredients = recipe.ingredients.slice(0, 10).map(({ name, amount }) => [name, amount === '无' ? '' : amount].filter(Boolean).join(' ')).join('、')
  const steps = recipe.steps.slice(0, 3).map(({ title, text }, index) => `${index + 1}. ${title && !text.startsWith(title) ? `${title}。` : ''}${text}`)
  return [
    `《${recipe.title}》${recipe.servings && recipe.servings !== '无' ? `（${recipe.servings}）` : ''}`,
    `材料：${ingredients}${recipe.ingredients.length > 10 ? '等' : ''}`,
    ...steps,
    recipe.steps.length > 3 ? '其余步骤可打开菜谱查看。' : '',
    `${nutrients(recipe)}。`,
  ].filter(Boolean).join('\n')
}
