import { useEffect, useEffectEvent, useRef } from 'react'
import { animate, useMotionValue } from 'motion/react'

type SwipeOptions = {
  enabled: boolean
  reduced: boolean
  index: number
  count: number
  select: (index: number) => void
}

export function useSwipe({ enabled, reduced, index, count, select }: SwipeOptions) {
  const ref = useRef<HTMLElement>(null)
  const offset = useMotionValue(0)
  const navigate = useEffectEvent(select)

  useEffect(() => {
    const main = ref.current
    if (!enabled || !main) {
      offset.jump(0)
      return
    }

    let start: { x: number; y: number; width: number } | null = null
    function settle() {
      start = null
      if (offset.get()) animate(offset, 0, { duration: 0.2, ease: 'easeOut' })
    }

    function begin(event: TouchEvent) {
      if (event.touches.length !== 1) return settle()
      if (!window.matchMedia('(max-width: 999px)').matches) return
      if ((event.target as Element).closest('input, textarea, select, a, [contenteditable], [role="dialog"]')) return
      if (document.activeElement?.matches('input, textarea, [contenteditable]')) return

      const { clientX: x, clientY: y } = event.touches[0]
      const width = window.innerWidth
      // Leave the edges for system back and forward gestures.
      if (x < 24 || x > width - 24) return
      start = { x, y, width }
      offset.jump(0)
    }

    function track(event: TouchEvent) {
      if (!start) return
      const end = event.type === 'touchend'
      if (start.width !== window.innerWidth || event.touches.length !== (end ? 0 : 1)) return settle()
      const touch = event.changedTouches[0]
      const dx = touch.clientX - start.x
      const distance = Math.abs(dx)
      const vertical = Math.abs(touch.clientY - start.y)
      if (Math.max(distance, vertical) < 8 && !end) return
      if (distance <= vertical * 1.5) return settle()

      const next = index + (dx < 0 ? 1 : -1)
      const inRange = next >= 0 && next < count
      if (!end) {
        // A native fling can swallow the next tap. Only claim horizontal drags.
        if (event.cancelable) event.preventDefault()
        if (!reduced) offset.set(Math.sign(dx) * Math.min(96, distance * (inRange ? 0.36 : 0.1)))
        return
      }

      if (inRange && distance >= Math.min(90, Math.max(48, start.width * 0.15))) {
        if (!reduced) offset.jump(-Math.sign(dx) * 48)
        navigate(next)
      }
      settle()
    }

    main.addEventListener('touchstart', begin, { passive: true })
    main.addEventListener('touchmove', track, { passive: false })
    main.addEventListener('touchend', track)
    main.addEventListener('touchcancel', settle)
    return () => {
      main.removeEventListener('touchstart', begin)
      main.removeEventListener('touchmove', track)
      main.removeEventListener('touchend', track)
      main.removeEventListener('touchcancel', settle)
    }
  }, [enabled, index, count, reduced, offset])

  return { ref, style: { x: offset } }
}
