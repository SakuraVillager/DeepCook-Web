import { useEffect, useRef, useState } from 'react'
import { BrandMark } from '../components/BrandMark'
import type { Recipe } from './types'
import { Modal } from './ui'

type Message = { id: number; role: 'user' | 'assistant'; text: string }
export const AI_TEST_REPLY = '这是一条测试消息。AI 暂未接入，当前仅演示对话界面。'
const suggestions = ['这道菜缺了材料怎么办？', '帮我解释一下这一步', '我想修改这道菜的做法']

/** Interface preview only. No model calls and no conversation uploads. */
export function AiAssistant({ recipe }: { recipe?: Recipe }) {
  const [open, setOpen] = useState(false)
  const [input, setInput] = useState('')
  const [messages, setMessages] = useState<Message[]>([])
  const [busy, setBusy] = useState(false)
  const counter = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const log = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const launcher = useRef<HTMLButtonElement>(null)

  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    if (open) log.current?.scrollTo({ top: messages.length ? log.current.scrollHeight : 0, behavior: 'instant' })
  }, [messages, busy, open])
  const send = (text: string) => {
    const question = text.trim()
    if (!question || busy) return
    const questionMessage: Message = { id: ++counter.current, role: 'user', text: question.slice(0, 1000) }
    setMessages((current) => [...current, questionMessage].slice(-40))
    setInput('')
    setBusy(true)
    timer.current = setTimeout(() => {
      const reply: Message = { id: ++counter.current, role: 'assistant', text: AI_TEST_REPLY }
      setMessages((current) => [...current, reply].slice(-40))
      setBusy(false)
      field.current?.focus({ preventScroll: true })
    }, 500)
  }
  const clear = () => {
    clearTimeout(timer.current)
    setMessages([])
    setBusy(false)
    field.current?.focus({ preventScroll: true })
  }
  const close = () => {
    setOpen(false)
    requestAnimationFrame(() => launcher.current?.focus({ preventScroll: true }))
  }

  return <>
    <button ref={launcher} type="button" className="k-ai-launcher" aria-label="打开 AI 小厨" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
      <span className="k-ai-launcher__mark"><BrandMark /></span><span>AI 小厨</span><span aria-hidden="true">↗</span>
    </button>
    {open && <Modal title="AI 小厨" className="k-ai-dialog" onClose={close}>
      <div className="k-ai-dialog__status"><span><i aria-hidden="true" />界面预览 · 固定测试回复</span><button type="button" onClick={clear} disabled={!messages.length}>清空对话</button></div>
      <div className="k-ai-dialog__context"><span className="label">COOK A LITTLE SMARTER</span><p>{recipe ? `正在翻阅「${recipe.title}」` : '把下厨的小疑问，留给小厨。'}</p></div>
      <div className="k-ai-log" ref={log} role="log" aria-label="AI 对话记录" aria-live="polite" aria-relevant="additions text">
        {!messages.length && <div className="k-ai-welcome"><span className="k-ai-welcome__mark"><BrandMark /></span><h3>厨房里的事，<br />慢慢说。</h3><p>试试提问、缺料替代或修改菜谱。当前为界面预览，所有问题均返回测试消息。</p><div className="k-ai-suggestions">{suggestions.map((text) => <button type="button" key={text} onClick={() => send(text)}>{text}<span aria-hidden="true">↗</span></button>)}</div></div>}
        {messages.map((message) => <article className={`k-ai-message is-${message.role}`} key={message.id}><span className="k-ai-message__name">{message.role === 'user' ? '你' : '小厨'}</span><p>{message.text}</p></article>)}
        {busy && <div className="k-ai-typing" role="status" aria-label="正在生成测试回复"><span /><span /><span /></div>}
      </div>
      <form className="k-ai-composer" onSubmit={(event) => { event.preventDefault(); send(input) }}>
        <label className="sr-only" htmlFor="ai-question">向 AI 小厨提问</label>
        <textarea id="ai-question" ref={field} autoFocus rows={2} maxLength={1000} value={input} placeholder="想问什么，或想怎么修改菜谱？" onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(input) }
        }} />
        <div><small>Enter 发送 · Shift + Enter 换行</small><button type="submit" disabled={busy || !input.trim()} aria-label="发送消息">{busy ? '回复中…' : '发送 ↗'}</button></div>
      </form>
    </Modal>}
  </>
}
