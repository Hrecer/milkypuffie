import { AnimatePresence, motion } from 'motion/react'
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'

/**
 * Toast：底部居中、墨底、同一时刻最多一条（新消息替换旧的，不排队）。
 * 用受控状态而不是库，保证"最多一条"的语义不会被队列破坏。
 */
interface ToastItem {
  id: number
  text: string
}

const ToastContext = createContext<(text: string) => void>(() => {})

export function useToast(): (text: string) => void {
  return useContext(ToastContext)
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [item, setItem] = useState<ToastItem | null>(null)
  const timer = useRef<number | null>(null)
  const nextId = useRef(1)

  const toast = useCallback((text: string) => {
    if (timer.current) window.clearTimeout(timer.current)
    setItem({ id: nextId.current++, text })
    timer.current = window.setTimeout(() => setItem(null), 2000)
  }, [])

  const value = useMemo(() => toast, [toast])

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-7 z-[200] h-0" aria-live="polite">
        <AnimatePresence>
          {item && (
            <motion.div
              key={item.id}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 4 }}
              transition={{ duration: 0.18, ease: [0.2, 0.7, 0.2, 1] }}
              className="absolute bottom-0 left-1/2 w-max max-w-[80vw] -translate-x-1/2 rounded-sm bg-ink/92 px-4 py-2 text-[13px] leading-5 text-ink-inverse shadow-float"
            >
              {item.text}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  )
}
