import { FoodWarning } from './FoodWarning'
import type { RecipeRevision } from './ai-revision'
import type { FoodProfile } from './types'

export function AiRevisionPreview({ proposal, profile, saving, disabled, onSave, onEdit, onRefine, onDiscard }: {
  proposal: RecipeRevision
  profile: FoodProfile
  saving: boolean
  disabled: boolean
  onSave: () => void
  onEdit: () => void
  onRefine: () => void
  onDiscard: () => void
}) {
  return <section className="k-ai-revision" aria-label="菜谱修改预览" tabIndex={-1}>
    <header><span>修改预览</span><h3>{proposal.originalTitle}</h3></header>
    {proposal.diff.map(({ title, lines }) => <section className="k-ai-diff" key={title} aria-label={title}>
      <h4>{title}</h4>
      {lines.map(({ kind, text }, index) => <div className={`k-ai-diff__line is-${kind}`} key={index}>
        <span aria-hidden="true">{kind === 'remove' ? '−' : '+'}</span>
        <span className="sr-only">{kind === 'remove' ? '删除：' : '新增：'}</span>
        {kind === 'remove' ? <del>{text}</del> : <ins>{text}</ins>}
      </div>)}
    </section>)}
    <FoodWarning recipe={proposal.recipe} profile={profile} />
    <div className="k-ai-revision__decision">
      <p>保存到「我的菜谱」吗？</p>
      <div className="k-ai-revision__actions">
        <button type="button" disabled={disabled} onClick={onSave}>{saving ? '保存中…' : '保存菜谱'}</button>
        <button type="button" disabled={disabled} onClick={onEdit}>手动编辑</button>
        <button type="button" disabled={disabled} onClick={onRefine}>继续让小厨修改</button>
        <button type="button" disabled={disabled} onClick={onDiscard}>放弃</button>
      </div>
    </div>
  </section>
}
