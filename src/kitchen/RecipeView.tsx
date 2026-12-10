import { ServingsPicker, useServings } from './ServingsPicker'
import { FoodWarning } from './FoodWarning'
import { effectiveFoodProfile } from './food-recommendations'
import { useEffect, useRef, useState } from 'react'
import { useCommunity } from './useCommunity'
import { useRecipeInteractions } from './RecipeInteractions'
import { removeRecipeCommunity } from './community-storage'
import { RecipeNutrition } from './RecipeNutrition'
import { useKitchen } from './context'
import { isMine, lines, recordVisit, safeUrl, visible } from './domain'
import type { Recipe } from './types'
import { Empty, Flip, Modal, Photo, Star } from './ui'
import { cleanAmount } from './servings'
import { RevisionText } from './RevisionText'
import { revisionRows, type RecipeRevision } from './ai-revision'

export function RecipeView({ recipe: original, onRevise, preview }: {
  recipe?: Recipe
  onRevise?: (recipe: Recipe) => void
  preview?: RecipeRevision
}) {
  const { recipe: scaled, selection, select } = useServings(original)
  const recipe = preview?.original ?? scaled
  const usingServings = !preview && Boolean(selection)
  const { go, user, commit, favorite, ready, notify } = useKitchen()
  const community = useCommunity(original)
  const interactions = useRecipeInteractions({
    recipeId: recipe?.id ?? '',
    community,
  })
  const recorded = useRef('')
  const [activeSection, setActiveSection] = useState('ingredients')
  useEffect(() => {
    if (!recipe) return
    let frame = 0
    const update = () => {
      frame = 0
      const sections = Array.from(
        document.querySelectorAll<HTMLElement>('.k-detail-section'),
      )
      const current = sections
        .reverse()
        .find(
          (section) =>
            section.getBoundingClientRect().top <=
            Math.min(innerHeight * 0.35, 240),
        )
      setActiveSection(current?.id ?? 'ingredients')
    }
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    update()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
      cancelAnimationFrame(frame)
    }
  }, [recipe?.id])
  useEffect(() => {
    if (!recipe || !ready || recorded.current === recipe.id) return
    const timer = setTimeout(() => {
      recorded.current = recipe.id
      void commit((d) => recordVisit(d, recipe.id)).catch(() => {})
    }, 320)
    return () => clearTimeout(timer)
  }, [recipe, ready, commit])
  const saved = user.favorites.some((f) => f.recipeId === recipe?.id)
  const [deleting, setDeleting] = useState(false),
    [busy, setBusy] = useState(false)
  if (!recipe)
    return (
      <Empty
        title="没有找到这道菜。"
        text="它可能已被删除，回到菜谱库重新找找。"
      >
        <Flip className="btn" onClick={() => go('/discover')}>
          回到找菜 ↗
        </Flip>
      </Empty>
    )
  const edited = preview?.recipe ?? recipe
  const preparation = lines(recipe.preparation)
  const editedPreparation = preview ? lines(edited.preparation) : preparation
  const notes = lines(recipe.notes)
  const editedNotes = preview ? lines(edited.notes) : notes
  const sections = [
    ['ingredients', '材料'],
    ...(preparation.length || editedPreparation.length ? [['preparation', '准备']] : []),
    ['steps', '步骤'],
    ...(notes.length || editedNotes.length ? [['notes', '注意事项']] : []),
    ['source', '来源'],
    ['community', '交流'],
  ]
  const sourceUrl = safeUrl(recipe.source.url)
  return (
    <>
      <div className="k-breadcrumb">
        <Flip onClick={() => go('/discover')}>← 回到菜谱</Flip>
        <span className="label">
          {recipe.collection || 'RECIPE'} / {recipe.region}
        </span>
      </div>
      <div className="k-detail-hero">
        <figure className="k-recipe-visual">
          <Photo eager path={recipe.cover} alt={recipe.title} />
          <figcaption>
            <span className="k-recipe-visual__caption">
              A little care. A better meal.
            </span>
            <span className="label">DEEPCOOK / RECIPE BOOK</span>
          </figcaption>
        </figure>
        <div className="k-detail-intro">
          <div className="k-recipe-eyebrow">
            <span className="label">THE RECIPE / 好好做一道菜</span>
            <span className="k-recipe-region">
              <RevisionText before={visible(recipe.region) ? recipe.region : '厨房手记'} after={visible(edited.region) ? edited.region : '厨房手记'} />
            </span>
          </div>
          <h1><RevisionText before={recipe.title} after={edited.title} /></h1>
          <div className="k-recipe-tags">
            {revisionRows(recipe.categories, edited.categories, (category) => category).map(({ before, after }, index) => (
              <span key={index}><RevisionText before={before} after={after} /></span>
            ))}
          </div>
          <p><RevisionText before={recipe.description} after={edited.description} /></p>
          <FoodWarning recipe={edited} profile={effectiveFoodProfile(user)} />
          <div className="k-metadata">
            <div>
              <span>参考用时</span>
              <b>
                <RevisionText before={String(recipe.minutes ?? '无')} after={String(edited.minutes ?? '无')} />
                <small>{edited.minutes == null ? '' : ' MIN'}</small>
              </b>
            </div>
            <div>
              <span>烹饪难度</span>
              <b>
                <RevisionText before={String(recipe.difficulty ?? '无')} after={String(edited.difficulty ?? '无')} />
                <small>{edited.difficulty == null ? '' : ' / 5'}</small>
              </b>
            </div>
            <div>
              <span>{usingServings ? '当前份量' : '原始份量'}</span>
              <b className="k-servings"><RevisionText before={recipe.servings.replace(/^原始份量\s*[·・:：]?\s*/, '')} after={edited.servings.replace(/^原始份量\s*[·・:：]?\s*/, '')} /></b>
            </div>
          </div>
          {!preview && <ServingsPicker key={`${original!.id}/${original!.version}`} original={original!} selection={selection} select={select} />}
          {interactions.rating}
          <RecipeNutrition nutrition={community.content.nutrition} />
          <div className="k-detail-actions">
            <Flip
              className="btn"
              onClick={() =>
                go(
                  `/read/${encodeURIComponent(recipe.id)}/${encodeURIComponent(recipe.steps[0]!.id)}`,
                )
              }
            >
              进入分步阅读 ↗
            </Flip>
            <button
              className={`k-save ${saved ? 'is-saved' : ''}`}
              disabled={!ready}
              onClick={() => favorite(recipe)}
              aria-pressed={saved}
            >
              <Star active={saved} />
              {saved ? '已收藏' : '收藏这道菜'}
            </button>
            {onRevise && <button type="button" className="k-ai-edit-entry" onClick={() => onRevise(recipe)}>让小厨改菜谱</button>}
          </div>
          <div className="k-recipe-summary">
            <span>
              <b>{String(recipe.ingredients.length).padStart(2, '0')}</b> 样材料
            </span>
            <span>
              <b>{String(recipe.steps.length).padStart(2, '0')}</b> 个步骤
            </span>
            <span className="k-recipe-summary__note">备好食材，慢慢来。</span>
          </div>
        </div>
      </div>
      <nav className="k-detail-nav" aria-label="菜谱分段">
        <span className="k-detail-nav__title">{recipe.title}</span>
        <div className="k-detail-nav__links">
          {sections.map(([id, label]) => (
            <a
              key={id}
              href={`#${id}`}
              aria-current={activeSection === id ? 'location' : undefined}
              onClick={(e) => {
                e.preventDefault()
                document.getElementById(id!)?.scrollIntoView({
                  behavior: matchMedia('(prefers-reduced-motion: reduce)')
                    .matches
                    ? 'instant'
                    : 'smooth',
                  block: 'start',
                })
              }}
            >
              {label}
            </a>
          ))}
        </div>
        <Flip
          className="k-detail-nav__reader"
          onClick={() =>
            go(
              `/read/${encodeURIComponent(recipe.id)}/${encodeURIComponent(recipe.steps[0]!.id)}`,
            )
          }
        >
          分步阅读 ↗
        </Flip>
      </nav>
      <div
        className={`k-detail-content k-reading-${user.preferences.readingSize}`}
      >
        <section id="ingredients" className="k-detail-section">
          <div className="k-section-title">
            <span className="label">01 / INGREDIENTS</span>
            <h2>先备好，这些。</h2>
            <p>当前材料用量 · {recipe.servings}</p>
          </div>
          <div className="k-ingredient-sheet">
            <div className="k-ingredient-sheet__head">
              <span className="label">WHAT YOU’LL NEED</span>
              <span>{usingServings ? '换算用量' : '原始用量'}</span>
            </div>
            <ul className="k-ingredients">
              {revisionRows(recipe.ingredients, edited.ingredients, (ingredient) => ingredient.id).map(({ before, after }) => (
                <li key={before?.id ?? `added-${after!.id}`}>
                  <span><RevisionText before={before?.name} after={after?.name} /></span>
                  <span><RevisionText before={before && cleanAmount(before.amount || '无')} after={after && cleanAmount(after.amount || '无')} /></span>
                </li>
              ))}
            </ul>
            <p className="k-ingredient-sheet__note">
              明确用量按人数换算；适量等模糊描述保留原文。
            </p>
          </div>
        </section>
        {(preparation.length > 0 || editedPreparation.length > 0) && (
          <section id="preparation" className="k-detail-section">
            <div className="k-section-title">
              <span className="label">PREPARATION</span>
              <h2>开火之前。</h2>
            </div>
            <ul className="k-prose-list">
              {revisionRows(preparation, editedPreparation, (line) => line).map(({ before, after }, index) => (
                <li key={index}><RevisionText before={before} after={after} /></li>
              ))}
            </ul>
          </section>
        )}
        <section id="steps" className="k-detail-section">
          <div className="k-section-title">
            <span className="label">02 / THE METHOD</span>
            <h2>
              一步一步，
              <br />
              不慌不忙。
            </h2>
            <p>{recipe.steps.length} 个步骤，慢慢来。</p>
          </div>
          <ol className="k-method">
            {revisionRows(recipe.steps, edited.steps, (step) => step.id).map(({ before, after }) => (
              <li key={before?.id ?? `added-${after!.id}`} id={before ? `step-${before.id}` : undefined}>
                <span className="k-method__number">
                  {String((after ?? before)!.order).padStart(2, '0')}
                </span>
                <div>
                  <div className="k-method__heading">
                    <h3><RevisionText before={before?.title} after={after?.title} /></h3>
                    {before && after && <Flip
                      onClick={() =>
                        go(
                          `/read/${encodeURIComponent(recipe.id)}/${encodeURIComponent(before.id)}`,
                        )
                      }
                    >
                      放大阅读 ↗
                    </Flip>}
                  </div>
                  <p><RevisionText before={before?.text} after={after?.text} /></p>
                  {user.preferences.showStepImages && before?.image && (
                    <Photo path={before.image} alt={`${recipe.title}，${before.title}`} />
                  )}
                  {(visible(before?.cue) || visible(after?.cue)) && (
                    <aside className="k-observation">
                      <b>观察提示</b>
                      <p><RevisionText before={visible(before?.cue) ? before?.cue : undefined} after={visible(after?.cue) ? after?.cue : undefined} /></p>
                    </aside>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </section>
        {(notes.length > 0 || editedNotes.length > 0) && (
          <section id="notes" className="k-detail-section">
            <div className="k-section-title">
              <span className="label">03 / LITTLE NOTES</span>
              <h2>再多懂一点。</h2>
            </div>
            <ul className="k-prose-list">
              {revisionRows(notes, editedNotes, (line) => line).map(({ before, after }, index) => (
                <li key={index}><RevisionText before={before} after={after} /></li>
              ))}
            </ul>
          </section>
        )}
        <section id="source" className="k-detail-section k-source">
          <div className="k-section-title">
            <span className="label">SOURCE & CREDITS</span>
            <h2>每一道，都有来处。</h2>
          </div>
          <div className="k-recipe-source-card">
            <span className="label">FROM THE ORIGINAL / 保留每一份来处</span>
            <h3>{recipe.source.author}</h3>
            <p>{recipe.source.license}</p>
            {sourceUrl && (
              <a
                className="k-text-link"
                href={sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                查看原始来源 ↗
              </a>
            )}
            {isMine(recipe) && (
              <div className="k-detail-actions">
                <Flip
                  onClick={() => go(`/edit/${encodeURIComponent(recipe.id)}`)}
                >
                  编辑这道菜 ↗
                </Flip>
                <Flip className="k-danger" onClick={() => setDeleting(true)}>
                  删除菜谱
                </Flip>
              </div>
            )}
          </div>
        </section>
        {interactions.section}
      </div>
      {interactions.dialogs}
      {deleting && (
        <Modal
          title="删除这道菜谱？"
          onClose={() => {
            if (!busy) setDeleting(false)
          }}
        >
          <p>
            这道菜谱、封面、评分、评论、作业及对应的收藏和浏览记录会一并移除。
          </p>
          <div className="k-modal-actions">
            <Flip onClick={() => setDeleting(false)} disabled={busy}>
              先留着
            </Flip>
            <Flip
              className="btn"
              disabled={busy}
              onClick={async () => {
                setBusy(true)
                try {
                  await commit((d) => ({
                    ...d,
                    recipes: d.recipes.filter((r) => r.id !== recipe.id),
                    favorites: d.favorites.filter(
                      (r) => r.recipeId !== recipe.id,
                    ),
                    recent: d.recent.filter((r) => r.recipeId !== recipe.id),
                  }))
                  let cleaned = true
                  try {
                    await removeRecipeCommunity(recipe.id)
                  } catch {
                    cleaned = false
                  }
                  go('/mine')
                  notify(
                    cleaned
                      ? '已删除这道菜谱及对应记录。'
                      : '菜谱已删除，互动记录清理失败，原记录已保留。',
                  )
                } catch {
                  setBusy(false)
                }
              }}
            >
              {busy ? '正在删除…' : '确认删除'}
            </Flip>
          </div>
        </Modal>
      )}
    </>
  )
}
