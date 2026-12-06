import { useRef, useState } from 'react'
import { errorMessage, type AdminRequest, type RecordRow, type TableInfo } from './api'
import { Drawer, Notice } from './ui'

type Field = { name: string; label: string; kind: 'text' | 'number' | 'date' | 'select' | 'body' | 'boolean'; max?: number; min?: number; initial?: string }

const recipe: Field = { name: 'recipe', label: '菜谱 ID', kind: 'text', max: 128 }
const author: Field = { name: 'username', label: '作者用户名', kind: 'text', max: 24 }
const kind: Field = { name: 'kind', label: '类型', kind: 'select', initial: '评论' }
const body: Field = { name: 'body', label: '内容', kind: 'body', max: 2000 }
const usageLabels = {
  requests: '请求次数', completed: '完成次数', failed: '失败次数', cancelled: '取消次数',
  usage_reported: '用量上报次数', input_tokens: '输入 Token', output_tokens: '输出 Token',
}
const usage: Field[] = Object.entries(usageLabels).map(([name, label]) => ({ name, label, kind: 'number', max: 1_000_000_000, min: 0, initial: '0' }))
const definitions: Record<string, { keys: string[]; fields: Field[]; extra: Field[] }> = {
  ratings: { keys: ['recipe', 'record_key'], fields: [{ name: 'score', label: '评分', kind: 'number', min: 1, max: 10 }], extra: [recipe, author] },
  posts: { keys: ['id'], fields: [kind, body], extra: [recipe, author] },
  ai_account_access: {
    keys: ['account_id'], fields: [{ name: 'enabled', label: '允许使用小厨', kind: 'boolean' },
      { name: 'daily_limit', label: '每日对话次数', kind: 'number', min: 1, max: 200, initial: '20' }],
    extra: [{ name: 'account_id', label: '账号 ID', kind: 'text', max: 128 }],
  },
  ai_daily_usage: { keys: ['day'], fields: usage, extra: [{ name: 'day', label: '日期', kind: 'date' }] },
  ai_chat_log: { keys: ['id'], fields: [], extra: [] },
}

export type RecordOperation = 'create' | 'update' | 'delete'

export function RecordEditor({ table, row, operation, request, onClose, onDone }: {
  table: TableInfo; row?: RecordRow; operation: RecordOperation; request: AdminRequest
  onClose: () => void; onDone: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const definition = definitions[table.name]
  const fields = operation === 'create' ? [...definition.extra, ...definition.fields] : [...definition.fields]
  if (operation === 'update' && table.name === 'posts' && row?.kind === '作业') {
    fields.push({ name: 'removePhoto', label: '移除现有附图', kind: 'boolean' })
  }
  const [values, setValues] = useState<Record<string, string | boolean>>(() => Object.fromEntries(fields.map((field) => [
    field.name, field.kind === 'boolean' ? Boolean(row?.[field.name]) : String(row?.[field.name] ?? field.initial ?? ''),
  ])))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [postId] = useState(() => operation === 'create' && table.name === 'posts' ? 'post-' + crypto.randomUUID() : undefined)
  const update = (name: string, value: string | boolean) => setValues((previous) => ({ ...previous, [name]: value }))
  const title = { create: '新增记录', update: '编辑记录', delete: '删除记录' }[operation]
  return <Drawer title={title} onClose={() => { if (!busy) onClose() }} dialogRef={dialog}>
    <p className="detail-caption">{table.label}</p>
    <form className="access-form" onSubmit={async (event) => {
      event.preventDefault()
      if (busy) return
      setBusy(true)
      setError('')
      try {
        await request('/database/rows', { body: {
          table: table.name, operation,
          key: row ? Object.fromEntries(definition.keys.map((name) => [name, row[name]])) : {},
          values: operation === 'delete' ? {} : {
            ...Object.fromEntries(fields.map(({ name, kind }) => [name, kind === 'number' ? Number(values[name]) : values[name]])),
            ...(postId ? { id: postId } : {}),
            ...(operation === 'update' && table.name === 'posts' ? { removePhoto: Boolean(values.removePhoto) } : {}),
          },
        } })
        onDone()
      } catch (failure) { setError(errorMessage(failure)) }
      finally { setBusy(false) }
    }}>
      {operation === 'delete' ? <p>确定删除这条记录？删除后无法通过后台恢复。{table.name === 'posts' && '作业附图也会一并移除。'}</p> :
        fields.map((field) => {
          const value = String(values[field.name])
          const change = (event: { target: { value: string } }) => update(field.name, event.target.value)
          if (field.kind === 'boolean') return <label className="check" key={field.name}><input type="checkbox"
            checked={Boolean(values[field.name])} disabled={busy} onChange={(event) => update(field.name, event.target.checked)} />{field.label}</label>
          return <label key={field.name}>{field.label}
            {field.kind === 'select' ? <select value={value} disabled={busy} onChange={change}><option>评论</option><option>作业</option></select> :
              field.kind === 'body' ? <textarea rows={6} value={value} required maxLength={field.max} disabled={busy} onChange={change} /> :
                <input type={field.kind} value={value} required disabled={busy} onChange={change}
                  autoComplete="off" min={field.min} max={field.kind === 'number' ? field.max : undefined}
                  step={field.kind === 'number' ? 1 : undefined} maxLength={field.kind === 'text' ? field.max : undefined} />}
          </label>
        })}
      {operation === 'update' && row?.kind === '作业' && values.kind === '评论' && <Notice>转为评论后会移除附图。</Notice>}
      {error && <Notice type="alert">{error}</Notice>}
      <div className="record-actions">
        <button type="submit" className={`button ${operation === 'delete' ? 'button--danger' : 'button--primary'}`} disabled={busy}>
          {busy ? '正在提交…' : operation === 'delete' ? '确认删除' : '保存记录'}
        </button>
        <button type="button" className="button" disabled={busy} onClick={onClose}>取消</button>
      </div>
    </form>
  </Drawer>
}
