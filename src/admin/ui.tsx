import { useEffect, useState, type ReactNode, type RefObject } from 'react'
import { errorMessage, type AdminRequest } from './api'

const paths = {
  database: <><ellipse cx="12" cy="5" rx="8" ry="3" /><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" /></>,
  chart: <><path d="M3 3v18h18M7 15l4-5 4 3 5-7" /><path d="M17 6h3v3" /></>,
  chat: <path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6 3V6a2 2 0 0 1 2-2Zm2 5h10M7 13h7" />,
  users: <><circle cx="9" cy="8" r="3" /><path d="M2.5 20v-2a4 4 0 0 1 4-4h5a4 4 0 0 1 4 4v2M16 5a3 3 0 0 1 0 6m5.5 9v-2a4 4 0 0 0-3.5-4" /></>,
  table: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M3 14.5h18M9 9v11" /></>,
  search: <><circle cx="10.5" cy="10.5" r="6" /><path d="m15 15 5 5" /></>,
  refresh: <><path d="M20 10a8 8 0 1 0-2 7M20 4v6h-6" /></>,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  left: <path d="m15 6-6 6 6 6" />,
  right: <path d="m9 6 6 6-6 6" />,
  logout: <><path d="M9 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4m5-4 4-4-4-4m-5 4h12" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4m0-14.2-1.4 1.4M6.3 17.7l-1.4 1.4" /></>,
  moon: <path d="M20.7 15.1a8.8 8.8 0 0 1-11.8-11.8 9 9 0 1 0 11.8 11.8Z" />,
}

export function Icon({ name, size = 17 }: { name: keyof typeof paths; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>
}

export function useAdminGet<T>(request: AdminRequest, path: string | null) {
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: path !== null })
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    if (path === null) return
    const controller = new AbortController()
    setState({ loading: true })
    void request<T>(path, { signal: controller.signal }).then((data) => {
      if (!controller.signal.aborted) setState({ data, loading: false })
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setState({ error: errorMessage(error), loading: false })
    })
    return () => controller.abort()
  }, [request, path, revision])
  return { ...state, refresh: () => setRevision((value) => value + 1) }
}

export function Notice({ children, type = 'status' }: { children: ReactNode; type?: 'status' | 'alert' }) {
  return <p className={`notice notice--${type}`} role={type}>{children}</p>
}

export function PageButton({ direction, disabled, onClick }: {
  direction: 'left' | 'right'; disabled: boolean; onClick: () => void
}) {
  return <button type="button" className="icon-button" aria-label={direction === 'left' ? '上一页' : '下一页'} disabled={disabled} onClick={onClick}><Icon name={direction} /></button>
}

export function Drawer({ title, children, onClose, dialogRef }: {
  title: string
  children: ReactNode
  onClose: () => void
  dialogRef: RefObject<HTMLDialogElement | null>
}) {
  useEffect(() => {
    const dialog = dialogRef.current
    dialog?.showModal()
    return () => { dialog?.close() }
  }, [dialogRef])
  return <dialog ref={dialogRef} className="drawer" aria-label={title} onCancel={(event) => {
    event.preventDefault()
    onClose()
  }} onClick={(event) => {
    if (event.target === event.currentTarget) {
      const bounds = event.currentTarget.getBoundingClientRect()
      if (event.clientX < bounds.left || event.clientX > bounds.right) onClose()
    }
  }}>
    <div className="drawer-head"><h2>{title}</h2><button type="button" className="icon-button" aria-label="关闭" autoFocus onClick={onClose}><Icon name="close" /></button></div>
    <div className="drawer-body">{children}</div>
  </dialog>
}
