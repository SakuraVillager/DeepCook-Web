import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'

type Anchor = { center: number; bottom: number }
const storageKey = 'deepcook-assistant-position'
const clamp = (value: number, min: number, max: number) => Math.min(Math.max(min, max), Math.max(min, value))

function savedAnchor(): Anchor | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null')
    if (saved && Number.isFinite(saved.center) && Number.isFinite(saved.bottom)) {
      return { center: clamp(saved.center, 0, 1), bottom: clamp(saved.bottom, 0, 1) }
    }
  } catch { /* Keep the default position when storage is unavailable. */ }
}

function viewport() {
  const view = window.visualViewport
  return {
    left: view?.offsetLeft ?? 0,
    top: view?.offsetTop ?? 0,
    width: view?.width ?? window.innerWidth,
    height: view?.height ?? window.innerHeight,
  }
}

function position(element: HTMLElement, anchor: Anchor, morph: boolean) {
  const view = viewport()
  const edge = clamp(view.width * 0.03, 18, 48)
  const right = view.width - edge - element.offsetWidth
  const freeLeft = clamp(anchor.center * view.width - element.offsetWidth / 2, edge, right)
  const snappedLeft = anchor.center < .5 ? edge : Math.max(edge, right)
  const openWidth = Math.min(480, window.innerWidth - 2 * clamp(window.innerWidth * .03, 18, 48), view.width - 36)
  // Follow the same width transition from its snapped edge to the remembered center.
  const progress = morph ? clamp((element.offsetWidth - 56) / Math.max(1, openWidth - 56), 0, 1) : 1
  const left = snappedLeft + (freeLeft - snappedLeft) * progress
  const top = clamp(anchor.bottom * view.height - element.offsetHeight, 12, view.height - 12 - element.offsetHeight)
  return { left: view.left + left, top: view.top + top }
}

function anchorFor(element: HTMLElement, left: number, top: number): Anchor {
  const view = viewport()
  return {
    center: clamp((left - view.left + element.offsetWidth / 2) / view.width, 0, 1),
    bottom: clamp((top - view.top + element.offsetHeight) / view.height, 0, 1),
  }
}

type Drag = {
  pointer: number; x: number; y: number; left: number; top: number
  moved?: Anchor
}

export function useAssistantPosition(floating: boolean) {
  const dock = useRef<HTMLDivElement>(null)
  const [anchor, setAnchor] = useState(savedAnchor)
  const drag = useRef<Drag | null>(null)
  const ignoreClick = useRef(false)

  function place(value: Anchor | undefined, morph: boolean) {
    const element = dock.current
    if (!element) return
    const view = viewport()
    element.style.setProperty('--ai-view-width', `${view.width}px`)
    element.style.setProperty('--ai-view-height', `${view.height}px`)
    if (!value) {
      element.style.removeProperty('left')
      element.style.removeProperty('top')
      element.style.removeProperty('right')
      element.style.removeProperty('bottom')
      return
    }
    const { left, top } = position(element, value, morph)
    element.style.left = `${left}px`
    element.style.top = `${top}px`
    element.style.right = 'auto'
    element.style.bottom = 'auto'
  }

  useLayoutEffect(() => {
    const element = dock.current
    if (!element) return
    const update = () => place(drag.current?.moved ?? anchor, !drag.current?.moved)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    window.addEventListener('resize', update)
    window.visualViewport?.addEventListener('resize', update)
    window.visualViewport?.addEventListener('scroll', update)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', update)
      window.visualViewport?.removeEventListener('resize', update)
      window.visualViewport?.removeEventListener('scroll', update)
    }
  }, [anchor, floating])

  function remember(next: Anchor) {
    setAnchor(next)
    place(next, true)
    try { localStorage.setItem(storageKey, JSON.stringify(next)) } catch { /* Position still applies for this visit. */ }
  }

  function moveFloating(next: Anchor) {
    const center = anchor?.center ?? .9
    const sameSide = (center < .5) === (next.center < .5)
    const mirrored = next.center < .5 ? Math.min(1 - center, .5 - Number.EPSILON) : 1 - center
    return { center: sameSide ? center : mirrored, bottom: next.bottom }
  }

  function start(event: PointerEvent<HTMLButtonElement>) {
    if (!dock.current || !event.isPrimary || event.button !== 0) return
    const { left, top } = dock.current.getBoundingClientRect()
    drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, left, top }
    ignoreClick.current = false
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function move(event: PointerEvent<HTMLButtonElement>) {
    const current = drag.current
    const element = dock.current
    if (!current || !element || current.pointer !== event.pointerId) return
    const x = event.clientX - current.x
    const y = event.clientY - current.y
    if (!current.moved && Math.hypot(x, y) < 5) return
    ignoreClick.current = true
    current.moved = anchorFor(element, current.left + x, current.top + y)
    place(current.moved, false)
  }

  function finish(event: PointerEvent<HTMLButtonElement>) {
    if (drag.current?.pointer !== event.pointerId) return
    const { moved } = drag.current
    drag.current = null
    if (moved) remember(floating ? moveFloating(moved) : moved)
  }

  function cancel() {
    if (!drag.current) return
    drag.current = null
    place(anchor, true)
  }

  function moveByKey(event: KeyboardEvent<HTMLButtonElement>) {
    const element = dock.current
    const offsets: Record<string, [number, number]> = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }
    const offset = offsets[event.key]
    if (!element || !offset) return
    event.preventDefault()
    const { left, top } = element.getBoundingClientRect()
    let next = anchorFor(element, left + offset[0], top + offset[1])
    if (floating && offset[0]) next = { ...next, center: offset[0] < 0 ? 0 : 1 }
    remember(floating ? moveFloating(next) : next)
  }

  return {
    dock,
    side: anchor && anchor.center < .5 ? 'left' : 'right',
    dragHandlers: { onPointerDown: start, onPointerMove: move, onPointerUp: finish, onPointerCancel: cancel, onLostPointerCapture: cancel, onKeyDown: moveByKey },
    allowLauncherClick: () => {
      const allowed = !ignoreClick.current
      ignoreClick.current = false
      return allowed
    },
  }
}
