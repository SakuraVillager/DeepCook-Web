import { useRef, useState } from 'react'
import { dateTime, number, type AdminRequest, type Cell, type Column, type RecordRow, type TableInfo, type TableRows } from './api'
import { Drawer, Icon, Notice, PageButton, useAdminGet } from './ui'
import { RecordEditor, type RecordOperation } from './RecordEditor'

const groups = [['community', '社区数据库'], ['ai', 'AI 网关数据库']] as const
const types: Record<Column['type'], string> = {
  text: 'text', seconds: 'datetime', milliseconds: 'datetime',
  boolean: 'boolean', bytes: 'bytes', integer: 'integer', date: 'date',
}

function display(column: Column, value: Cell) {
  if (value === null || value === undefined) return 'NULL'
  if (typeof value !== 'number') return value
  switch (column.type) {
    case 'seconds': return dateTime.format(new Date(value * 1000))
    case 'milliseconds': return dateTime.format(new Date(value))
    case 'boolean': return value ? 'true' : 'false'
    case 'bytes': return `${number.format(value)} B`
    default: return number.format(value)
  }
}

function RecordDetail({ table, row, columns, onClose, onEdit, onDelete }: {
  table: TableInfo; row: RecordRow; columns: Column[]; onClose: () => void; onEdit: () => void; onDelete: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  return <Drawer title="查看记录" onClose={onClose} dialogRef={dialog}>
    <p className="detail-caption mono">{table.name}</p>
    <dl className="record-details">{columns.map((column) => <div key={column.name}>
      <dt className="mono">{column.name}<small>{types[column.type]}</small></dt>
      <dd className={row[column.name] == null ? 'muted' : ''}>{display(column, row[column.name]) || '空字符串'}</dd>
    </div>)}</dl>
    {table.write === 'accounts' && <a href="#users" className="button" onClick={onClose}>前往用户管理</a>}
    {(table.write === 'records' || table.write === 'delete') && <div className="record-actions">
      {table.write === 'records' && <button type="button" className="button button--primary" onClick={onEdit}>编辑记录</button>}
      <button type="button" className="button button--danger" onClick={onDelete}>删除记录</button>
    </div>}
  </Drawer>
}

export function DataGrid({ table, request }: { table: TableInfo; request: AdminRequest }) {
  const [query, setQuery] = useState('')
  const [column, setColumn] = useState('')
  const [search, setSearch] = useState({ q: '', column: '' })
  const [sort, setSort] = useState<{ name: string; direction: 'asc' | 'desc' }>()
  const [page, setPage] = useState(1)
  const [size, setSize] = useState(25)
  const [view, setView] = useState<'data' | 'columns'>('data')
  const [row, setRow] = useState<RecordRow | null>(null)
  const [operation, setOperation] = useState<RecordOperation>()
  const [notice, setNotice] = useState('')
  const params = new URLSearchParams({ table: table.name, page: String(page), size: String(size), ...search })
  if (sort) {
    params.set('sort', sort.name)
    params.set('direction', sort.direction)
  }
  const { data, error, loading, refresh } = useAdminGet<TableRows>(request, '/database/rows?' + params)
  const columns = data?.columns ?? []
  const activePage = data?.page ?? page
  const maxPage = data ? Math.max(1, Math.ceil(data.total / data.size)) : 1
  return <section className="data-workspace" aria-label={table.label}>
    <div className="dataset-tabs">
      <button type="button" aria-pressed={view === 'data'} onClick={() => setView('data')}>数据</button>
      <button type="button" aria-pressed={view === 'columns'} onClick={() => setView('columns')}>字段</button>
      <span className="badge dataset-mode">{table.write === 'delete' ? '可删除' : table.write ? '可管理' : '只读'}</span>
      <button type="button" className="icon-button dataset-refresh" aria-label="刷新数据" title="刷新数据" onClick={refresh} disabled={loading}><Icon name="refresh" /></button>
    </div>
    {view === 'data' && <form className="data-filters" onSubmit={(event) => {
      event.preventDefault()
      setSearch({ q: query.trim(), column })
      setPage(1)
    }}>
      <label className="field-icon"><Icon name="search" /><input type="search" aria-label="搜索表内记录" placeholder="搜索表内记录" value={query} maxLength={120} onChange={(event) => setQuery(event.target.value)} /></label>
      <select aria-label="搜索字段" value={column} onChange={(event) => setColumn(event.target.value)}>
        <option value="">所有字段</option>
        {columns.map((field) => <option key={field.name} value={field.name}>{field.name}</option>)}
      </select>
      <button type="submit" className="button">筛选</button>
      {search.q && <button type="button" className="button button--subtle" onClick={() => {
        setQuery('')
        setColumn('')
        setSearch({ q: '', column: '' })
        setPage(1)
      }}>清除</button>}
      {table.write === 'records' && <button type="button" className="button button--primary" onClick={() => {
        setRow(null)
        setOperation('create')
        setNotice('')
      }}>新增记录</button>}
      {table.write === 'accounts' && <a className="button" href="#users">前往用户管理</a>}
    </form>}
    {notice && <Notice>{notice}</Notice>}
    {error && <Notice type="alert">{error}</Notice>}
    {loading && <Notice>正在加载表数据…</Notice>}
    {data && view === 'columns' && <div className="table-scroll">
      <table className="grid-table">
        <thead><tr><th scope="col">字段</th><th scope="col">显示类型</th></tr></thead>
        <tbody>{columns.map((field) => <tr key={field.name}><td className="mono">{field.name}</td><td className="mono muted">{types[field.type]}</td></tr>)}</tbody>
      </table>
    </div>}
    {data && view === 'data' && <>
      <div className="table-scroll">
        <table className="grid-table data-grid">
          <thead><tr><th scope="col" className="row-actions"><span className="visually-hidden">详情</span></th>{columns.map((field) => {
            const active = data.sort === field.name
            return <th key={field.name} scope="col" aria-sort={active ? data.direction === 'asc' ? 'ascending' : 'descending' : 'none'}>
              <button type="button" onClick={() => {
                setSort({ name: field.name, direction: active && data.direction === 'asc' ? 'desc' : 'asc' })
                setPage(1)
              }}><span>{field.name}</span><small>{types[field.type]}</small>{active && <span aria-hidden="true">{data.direction === 'asc' ? '↑' : '↓'}</span>}</button>
            </th>
          })}</tr></thead>
          <tbody>
            {data.rows.map((value, index) => <tr key={index}>
              <td className="row-actions"><button type="button" className="icon-button row-detail" aria-label={`查看第 ${(activePage - 1) * size + index + 1} 条记录`} onClick={() => setRow(value)}><Icon name="right" size={13} /></button></td>
              {columns.map((field) => <td key={field.name} className={value[field.name] == null ? 'muted' : ''}><span className="cell">{display(field, value[field.name])}</span></td>)}
            </tr>)}
            {!data.rows.length && <tr><td colSpan={columns.length + 1} className="empty-row">{search.q ? '没有匹配的记录' : '这张表暂无记录'}</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="grid-footer">
        <span>{number.format(data.total)} 条记录</span>
        <label>每页 <select aria-label="每页记录数" value={size} onChange={(event) => { setSize(Number(event.target.value)); setPage(1) }}>
          <option value="25">25</option><option value="50">50</option><option value="100">100</option>
        </select></label>
        <div><PageButton direction="left" disabled={activePage <= 1} onClick={() => setPage(activePage - 1)} /><span>{activePage} / {maxPage}</span><PageButton direction="right" disabled={activePage >= maxPage} onClick={() => setPage(activePage + 1)} /></div>
      </div>
    </>}
    {row && !operation && <RecordDetail table={table} row={row} columns={columns} onClose={() => setRow(null)}
      onEdit={() => setOperation('update')} onDelete={() => setOperation('delete')} />}
    {operation && <RecordEditor request={request} table={table} row={row ?? undefined} operation={operation}
      onClose={() => setOperation(undefined)} onDone={() => {
        setNotice(operation === 'delete' ? '记录已删除。' : '记录已保存。')
        setRow(null)
        setOperation(undefined)
        refresh()
      }} />}
  </section>
}

export function Database({ request }: { request: AdminRequest }) {
  const { data, error, loading, refresh } = useAdminGet<{ tables: TableInfo[] }>(request, '/database')
  const [selected, setSelected] = useState('accounts')
  const [filter, setFilter] = useState('')
  const table = data?.tables.find((item) => item.name === selected)
  const visible = data?.tables.filter((item) => `${item.name} ${item.label}`.toLowerCase().includes(filter.trim().toLowerCase())) ?? []
  return <>
    {error && <Notice type="alert">{error} <button className="button button--subtle" type="button" onClick={refresh}>重试</button></Notice>}
    {loading && <Notice>正在连接数据库…</Notice>}
    {data && <div className="database-layout">
      <aside className="table-picker" aria-label="数据表列表">
        <label className="field-icon"><Icon name="search" /><input type="search" aria-label="查找数据表" placeholder="查找数据表" value={filter} onChange={(event) => setFilter(event.target.value)} /></label>
        {groups.map(([group, label]) => {
          const items = visible.filter((item) => item.source === group)
          return items.length ? <section key={group}><h3>{label}</h3>{items.map((item) => <button type="button" key={item.name} aria-current={item.name === selected ? 'true' : undefined} onClick={() => setSelected(item.name)}>
            <Icon name="table" size={15} /><span className="mono">{item.name}</span>
          </button>)}</section> : null
        })}
        {!visible.length && <p className="muted table-picker-empty">没有匹配的数据表。</p>}
      </aside>
      {table && <DataGrid key={table.name} table={table} request={request} />}
    </div>}
  </>
}
