import { useState, type ReactNode } from 'react'
import { useKitchen } from './context'
import { FoodIcon, type FoodIconName } from './FoodIcons'
import { editableFoodProfile, finishFoodProfile } from './food-profile-state'
import type { FoodProfile } from './types'
import { Modal } from './ui'

const cuisines = ['中式家常', '川湘风味', '粤式风味', '江浙风味', '日韩料理', '东南亚菜', '西式料理', '其他风味']
const spices = ['不吃辣', '微辣', '中辣', '重辣', '都可以']
const tastes = ['清淡', '鲜香', '酸甜', '浓郁', '都喜欢']
const diets = ['不限制', '蛋奶素', '纯素']
const allergens = ['牛奶及乳制品', '鸡蛋', '花生', '坚果', '大豆', '小麦', '鱼类', '虾蟹', '贝类', '芝麻']
const avoided = ['香菜', '葱', '蒜', '芹菜', '胡萝卜', '茄子', '蘑菇', '动物内脏', '牛肉', '羊肉', '猪肉']
const minutes = [
  { label: '15 min 内', value: 15 },
  { label: '30 min 内', value: 30 },
  { label: '60 min 内', value: 60 },
  { label: '时间不限', value: 0 },
]
const servings = ['1 人', '2 人', '3～4 人', '5 人及以上', '不固定']
const experience = [
  { label: '刚开始学', note: '希望步骤清楚，操作简单', icon: 'EggAlt' },
  { label: '会做几道家常菜', note: '熟悉基础做法，想换些花样', icon: 'SoupKitchen' },
  { label: '经常下厨', note: '愿意尝试更复杂的做法', icon: 'Restaurant' },
] satisfies Choice[]
const goals = [
  { label: '找到今天吃什么', note: '多一点日常做饭灵感', icon: 'Lightbulb' },
  { label: '学会做新菜', note: '从清晰的步骤开始', icon: 'MenuBook' },
  { label: '快手解决一餐', note: '优先发现省时的做法', icon: 'Timer' },
  { label: '尝试不同风味', note: '探索各地和世界料理', icon: 'Public' },
  { label: '记录自己的拿手菜', note: '整理、保存自己的做法', icon: 'EditNote' },
] satisfies Choice[]
const optionIcons: Record<string, FoodIconName> = {
  中式家常: 'SoupKitchen', 川湘风味: 'LocalFireDepartment', 粤式风味: 'SetMeal',
  江浙风味: 'RiceBowl', 日韩料理: 'RamenDining', 东南亚菜: 'RamenDining',
  西式料理: 'LocalPizza', 其他风味: 'Public', 鸡蛋: 'EggAlt',
  牛奶及乳制品: 'WaterDrop', 小麦: 'BakeryDining', 中辣: 'LocalFireDepartment',
  重辣: 'LocalFireDepartment', 鱼类: 'SetMeal', 虾蟹: 'SetMeal', 贝类: 'SetMeal',
  花生: 'Spa', 坚果: 'Spa', 芝麻: 'Spa', 大豆: 'Spa',
  香菜: 'Grass', 芹菜: 'Grass', 葱: 'Grass', 蒜: 'Grass',
}
const noAllergens = '没有已知项'

type Choice = { label: string; note: string; icon: FoodIconName }
type Change = (transform: (profile: FoodProfile) => FoodProfile) => void

function toggle(items: string[], value: string) {
  return items.includes(value) ? items.filter((item) => item !== value) : [...items, value]
}

function Question({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset className="k-tag-field">
      <legend>{title}{hint && <small> {hint}</small>}</legend>
      {children}
    </fieldset>
  )
}

function Chips({ options, selected, onChoose, icon }: {
  options: string[]
  selected: readonly (string | null)[]
  onChoose: (value: string) => void
  icon?: FoodIconName
}) {
  return (
    <div className={icon ? 'k-guide-chips' : 'k-tags k-food-chips'}>
      {[...new Set(options)].map((option) => {
        const active = selected.includes(option)
        return (
          <button type="button" key={option} className={active ? 'active' : ''} aria-pressed={active} onClick={() => onChoose(option)}>
            {icon && <FoodIcon name={active ? 'Check' : optionIcons[option] ?? icon} />}
            {option}
          </button>
        )
      })}
    </div>
  )
}

function Choices({ options, selected, onChoose, single, guided }: {
  options: Choice[]
  selected: readonly (string | null)[]
  onChoose: (value: string) => void
  single?: boolean
  guided: boolean
}) {
  if (!guided) return <Chips options={options.map(({ label }) => label)} selected={selected} onChoose={onChoose} />
  return (
    <div className="k-guide-choices">
      {options.map(({ label, note, icon }) => {
        const active = selected.includes(label)
        return (
          <button type="button" key={label} aria-pressed={active} onClick={() => onChoose(label)}>
            <span className="k-guide-choice-icon"><FoodIcon name={icon} /></span>
            <span className="k-guide-choice-text"><b>{label}</b><small>{note}</small></span>
            <span className={single ? 'k-guide-radio' : 'k-guide-check'} aria-hidden="true">
              {!single && active && <FoodIcon name="Check" />}
            </span>
          </button>
        )
      })}
    </div>
  )
}

function AddIngredient({ kind, existing, add, guided }: {
  kind: 'allergens' | 'avoided'
  existing: string[]
  add: (value: string) => void
  guided: boolean
}) {
  const [input, setInput] = useState('')
  const [open, setOpen] = useState(false)
  const value = input.trim()
  const duplicate = existing.includes(value) || kind === 'allergens' && value === noAllergens
  const allowed = Boolean(value) && !duplicate && existing.length < 100
  const allergen = kind === 'allergens'
  const title = allergen ? '添加需要避开的食材' : '添加其他忌口'
  const label = allergen ? '添加过敏食材' : '添加忌口食材'
  const close = () => { setOpen(false); setInput('') }
  const submit = () => {
    if (!allowed) return
    add(value)
    close()
  }
  const inputField = (
    <input
      aria-label={label}
      placeholder={guided ? '例如：秋葵' : title}
      maxLength={guided ? 30 : 80}
      value={input}
      onChange={(event) => setInput(event.target.value)}
      onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); submit() } }}
    />
  )
  if (!guided) {
    return (
      <div className="k-food-add">
        {inputField}
        <button type="button" onClick={submit} disabled={!allowed}>添加</button>
      </div>
    )
  }
  return (
    <>
      <button type="button" className="k-guide-text-button k-guide-add" onClick={() => setOpen(true)}>
        <FoodIcon name="Add" />
        添加其他食材
      </button>
      {open && (
        <Modal title={title} onClose={close} className="k-guide-dialog">
          <label>食材名称{inputField}</label>
          <p>{duplicate ? '已添加这项食材' : '每次添加一种，最多 30 个字'}</p>
          <div className="k-modal-actions">
            <button type="button" className="k-guide-text-button" onClick={close}>取消</button>
            <button type="button" className="k-guide-text-button" onClick={submit} disabled={!allowed}>添加</button>
          </div>
        </Modal>
      )}
    </>
  )
}

export function FoodProfileFields({ profile, onChange, step }: {
  profile: FoodProfile
  onChange: Change
  step?: number
}) {
  const guided = step !== undefined
  const icon = (name: FoodIconName) => guided ? name : undefined
  const select = (key: 'spice' | 'diet' | 'experience' | 'servings', value: string) =>
    onChange((p) => ({ ...p, [key]: p[key] === value ? null : value }))
  const selectedTime = minutes.find(({ value }) => value === profile.minutes)?.label
  return (
    <>
      {(!guided || step === 0) && (
        <>
          <Question title="喜欢哪些菜系？" hint="可多选">
            <Chips options={cuisines} selected={profile.cuisines} icon={icon('Restaurant')} onChoose={(value) => onChange((p) => ({ ...p, cuisines: toggle(p.cuisines, value) }))} />
          </Question>
          <Question title="平时吃多辣？" hint="选一项，也可以不选">
            <Chips options={spices} selected={[profile.spice]} icon={icon('LocalFireDepartment')} onChoose={(value) => select('spice', value)} />
          </Question>
          <Question title="偏爱哪些味道？" hint="可多选">
            <Chips options={[...tastes, ...profile.tastes]} selected={profile.tastes} icon={icon('Spa')} onChoose={(value) => onChange((p) => ({
              ...p,
              tastes: value === '都喜欢' ? (p.tastes.includes(value) ? [] : [value]) : toggle(p.tastes.filter((taste) => taste !== '都喜欢'), value),
            }))} />
          </Question>
        </>
      )}
      {(!guided || step === 1) && (
        <>
          <Question title="有固定的饮食方式吗？">
            <Chips options={diets} selected={[profile.diet]} icon={icon('Eco')} onChoose={(value) => select('diet', value)} />
          </Question>
          <Question title="有过敏或不耐受的食材吗？" hint="与普通忌口分开记录">
            <Chips
              options={[...allergens, ...(profile.allergens ?? []), noAllergens]}
              selected={profile.allergens?.length === 0 ? [noAllergens] : profile.allergens ?? []}
              icon={icon('Shield')}
              onChoose={(value) => onChange((p) => {
                const values = toggle(p.allergens ?? [], value)
                return { ...p, allergens: value === noAllergens ? (p.allergens?.length === 0 ? null : []) : (values.length ? values : null) }
              })}
            />
            <AddIngredient kind="allergens" existing={profile.allergens ?? []} guided={guided} add={(value) => onChange((p) => ({ ...p, allergens: [...(p.allergens ?? []), value] }))} />
          </Question>
          <Question title="有不喜欢或不吃的食材吗？" hint="可多选，也可以自己添加">
            <Chips options={[...avoided, ...profile.avoided]} selected={profile.avoided} icon={icon('Grass')} onChoose={(value) => onChange((p) => ({ ...p, avoided: toggle(p.avoided, value) }))} />
            <AddIngredient kind="avoided" existing={profile.avoided} guided={guided} add={(value) => onChange((p) => ({ ...p, avoided: [...p.avoided, value] }))} />
          </Question>
          <p className="k-food-safety">推荐会按已记录的材料避开相关菜谱，材料信息可能不完整，下厨前请核对实际食材及调料。</p>
        </>
      )}
      {(!guided || step === 2) && (
        <>
          <Question title="你的下厨经验？">
            <Choices options={experience} selected={[profile.experience]} guided={guided} single onChoose={(value) => select('experience', value)} />
          </Question>
          <Question title="通常愿意花多久？">
            <Chips options={minutes.map(({ label }) => label)} selected={[selectedTime ?? null]} icon={icon('Schedule')} onChoose={(label) => {
              const choice = minutes.find((item) => item.label === label)
              if (choice) onChange((p) => ({ ...p, minutes: p.minutes === choice.value ? null : choice.value }))
            }} />
          </Question>
          <Question title="通常给几个人做饭？">
            <Chips options={servings} selected={[profile.servings]} icon={icon('PeopleOutline')} onChoose={(value) => select('servings', value)} />
          </Question>
        </>
      )}
      {(!guided || step === 3) && (
        <Question title="你想从 DeepCook 收获什么？" hint="可多选">
          <Choices options={goals} selected={profile.goals} guided={guided} onChoose={(value) => onChange((p) => ({ ...p, goals: toggle(p.goals, value) }))} />
          {!guided && <p className="k-food-goal-notes">{goals.filter(({ label }) => profile.goals.includes(label)).map(({ note }) => note).join(' · ')}</p>}
        </Question>
      )}
    </>
  )
}

export function FoodProfileSetup() {
  const { user, commit, ready } = useKitchen()
  const [pending, setPending] = useState<FoodProfile | null>(null)
  const profile = pending ?? editableFoodProfile(user)

  const update: Change = (transform) => {
    if (!ready) return
    const next = transform(profile)
    setPending(next)
    void commit((data) => finishFoodProfile(data, next))
      .then(() => setPending((current) => current === next ? null : current))
      .catch(() => {})
  }

  return <div inert={!ready}><FoodProfileFields profile={profile} onChange={update} /></div>
}
