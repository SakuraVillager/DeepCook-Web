import { useServings } from './ServingsPicker'
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { useKitchen } from './context'
import { visible } from './domain'
import type { Recipe } from './types'
import { Empty, Flip, Modal, Photo } from './ui'
import { useReaderSwipe } from './useReaderSwipe'
import { RevisionText } from './RevisionText'
import type { PageRevision } from './ai-revision'
import { FoodWarning } from './FoodWarning'
import { effectiveFoodProfile } from './food-recommendations'

export type ReaderNavigation = (direction: -1 | 1) => void

export function Reader({
  recipe: original,
  stepId,
  onRevise,
  preview,
  navigation,
}: {
  recipe?: Recipe
  stepId?: string
  onRevise?: (recipe: Recipe, stepId: string) => void
  preview?: PageRevision
  navigation?: Ref<ReaderNavigation>
}) {
  const { recipe } = useServings(original)
  const { user, go, notify } = useKitchen()
  const [directory, setDirectory] = useState(false)
  const [direction, setDirection] = useState<'next' | 'previous'>('next')
  const index = Math.max(
    0,
    recipe?.steps.findIndex((s) => s.id === stepId) ?? 0,
  )
  const step = recipe?.steps[index]
  const proposal = preview?.stepId === step?.id ? preview?.proposal : undefined
  const before = proposal?.original.steps.find((item) => item.id === step?.id) ?? step
  const after = proposal?.recipe.steps.find((item) => item.id === step?.id) ?? step
  const content = useRef<HTMLDivElement>(null)
  const copy = useRef<HTMLElement>(null)
  const move = useCallback(
    (n: number) => {
      const next = recipe?.steps[n]
      if (!recipe || !next || n === index) return
      setDirection(n > index ? 'next' : 'previous')
      go(
        `/read/${encodeURIComponent(recipe.id)}/${encodeURIComponent(next.id)}`,
      )
    },
    [recipe, index, go],
  )
  const moveBy = useCallback<ReaderNavigation>(
    (delta: -1 | 1) => move(index + delta),
    [index, move],
  )
  useImperativeHandle(navigation, () => moveBy, [moveBy])
  useReaderSwipe(content, Boolean(step) && !directory, moveBy)

  useEffect(() => {
    content.current?.scrollTo(0, 0)
    copy.current?.scrollTo(0, 0)
  }, [stepId])

  useEffect(() => {
    if (!user.preferences.keepScreenOn) return
    let lock: WakeLockSentinel | undefined,
      closed = false
    const acquire = async () => {
      if (document.visibilityState !== 'visible') return
      try {
        const next = await navigator.wakeLock.request('screen')
        if (closed) await next.release()
        else lock = next
      } catch {
        if (!closed) notify('当前浏览器无法保持屏幕常亮，阅读仍可继续。')
      }
    }
    if ('wakeLock' in navigator) void acquire()
    else notify('当前浏览器不支持保持屏幕常亮。')
    const onVisibility = () => {
      if (!lock || lock.released) void acquire()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      closed = true
      void lock?.release()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [user.preferences.keepScreenOn, notify])

  if (!recipe || !step)
    return (
      <Empty title="没有找到阅读内容。">
        <Flip onClick={() => go('/discover')}>回到找菜 ↗</Flip>
      </Empty>
    )
  const hasImage = Boolean(user.preferences.showStepImages && step.image)
  const stepNumber = String(index + 1).padStart(2, '0')
  const total = String(recipe.steps.length).padStart(2, '0')

  return (
    <div className={`k-reader k-reading-${user.preferences.readingSize}`}>
      <header className="k-reader__header">
        <Flip
          onClick={() => {
            go(`/recipe/${encodeURIComponent(recipe.id)}`)
            setTimeout(
              () =>
                document
                  .getElementById(`step-${step.id}`)
                  ?.scrollIntoView({ block: 'center' }),
              80,
            )
          }}
        >
          ← 返回菜谱
        </Flip>
        <div className="k-reader__recipe">
          <span className="label">DEEPCOOK / READER MODE</span>
          <span>{recipe.title}</span>
        </div>
        <Flip onClick={() => setDirectory(true)}>步骤目录 ≡</Flip>
      </header>

      <div
        className="k-reader__progress"
        role="progressbar"
        aria-label="阅读进度"
        aria-valuemin={1}
        aria-valuemax={recipe.steps.length}
        aria-valuenow={index + 1}
      >
        <i style={{ width: `${((index + 1) / recipe.steps.length) * 100}%` }} />
      </div>

      <div className="k-reader__content" ref={content}>
        <div
          className={`k-reader__stage k-reader__stage--${direction} ${hasImage ? 'k-reader__stage--photo' : 'k-reader__stage--text'}`}
          key={step.id}
        >
          <article
            className="k-reader__copy"
            ref={copy}
            tabIndex={0}
            aria-label="当前步骤正文"
          >
            <div className="k-reader__step-heading">
              <span className="k-reader__number" aria-hidden="true">
                {stepNumber}
              </span>
              <div>
                <span className="label">
                  THE METHOD / STEP {stepNumber} OF {total}
                </span>
                <h1><RevisionText before={before?.title} after={after?.title} /></h1>
              </div>
            </div>
            <p className="k-reader__instruction"><RevisionText before={before?.text} after={after?.text} /></p>
            {(visible(before?.cue) || visible(after?.cue)) && (
              <aside className="k-observation">
                <span className="label">A LITTLE DETAIL</span>
                <b>观察提示</b>
                <p><RevisionText before={visible(before?.cue) ? before?.cue : undefined} after={visible(after?.cue) ? after?.cue : undefined} /></p>
              </aside>
            )}
            {proposal && <FoodWarning recipe={proposal.recipe} profile={effectiveFoodProfile(user)} />}
            {onRevise && <button type="button" className="k-ai-edit-entry" onClick={() => onRevise(recipe, step.id)}>让小厨改这一步</button>}
          </article>

          {hasImage && (
            <aside className="k-reader__companion" aria-label="步骤配图">
              <figure className="k-reader__visual">
                <Photo
                  path={step.image}
                  alt={`${recipe.title}，${step.title}`}
                  eager
                />
                <figcaption>
                  <span className="k-reader__visual-caption">
                    A little care. A better meal.
                  </span>
                  <span className="label">第 {index + 1} 步 · 步骤配图</span>
                </figcaption>
              </figure>
            </aside>
          )}
        </div>
      </div>

      <footer className="k-reader__footer">
        <Flip disabled={index === 0} onClick={() => move(index - 1)}>
          ← 上一步
        </Flip>
        <div className="k-reader__position">
          <span aria-live="polite" aria-atomic="true">
            <b>{stepNumber}</b>
            <span>/ {total}</span>
          </span>
          <span className="label">一步一步，不慌不忙。</span>
          <span className="k-reader__swipe-hint">左右滑动切换步骤</span>
        </div>
        <Flip
          className="btn"
          onClick={() =>
            index === recipe.steps.length - 1
              ? go(`/recipe/${encodeURIComponent(recipe.id)}`)
              : move(index + 1)
          }
        >
          {index === recipe.steps.length - 1 ? '返回菜谱 ↗' : '下一步 →'}
        </Flip>
      </footer>

      {directory && (
        <Modal title="步骤目录" onClose={() => setDirectory(false)}>
          <ol className="k-directory">
            {recipe.steps.map((s, n) => (
              <li key={s.id}>
                <button
                  aria-current={n === index ? 'step' : undefined}
                  onClick={() => {
                    move(n)
                    setDirectory(false)
                  }}
                >
                  <span>{String(n + 1).padStart(2, '0')}</span>
                  {s.title}
                </button>
              </li>
            ))}
          </ol>
        </Modal>
      )}
    </div>
  )
}
