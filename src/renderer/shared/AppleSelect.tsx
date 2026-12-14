import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'

export interface SelectOption<T extends string = string> {
  value: T
  label: string
}

interface AppleSelectProps<T extends string = string> {
  value: T
  options: Array<SelectOption<T>>
  onChange: (value: T) => void
  className?: string
  size?: 'sm' | 'md'
  title?: string
}

export function AppleSelect<T extends string = string>({
  value,
  options,
  onChange,
  className = '',
  size = 'md',
  title
}: AppleSelectProps<T>) {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const selected = options.find((o) => o.value === value) ?? options[0]
  const paddingCls = size === 'sm' ? 'px-2 py-1 text-xs' : 'px-2.5 py-1.5 text-[13px]'

  return (
    <div ref={containerRef} className={`relative inline-block ${className}`} title={title}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`btn-press w-full flex items-center justify-between gap-1.5 rounded-xl border font-normal text-left ${paddingCls}`}
        style={{
          background: 'var(--bg-surface)',
          borderColor: open ? 'var(--accent)' : 'var(--border-strong)',
          color: 'var(--text-primary)'
        }}
      >
        <span className="truncate">{selected?.label ?? ''}</span>
        <ChevronDown
          size={size === 'sm' ? 12 : 14}
          className="shrink-0 transition-transform duration-150"
          style={{
            color: 'var(--text-tertiary)',
            transform: open ? 'rotate(180deg)' : 'rotate(0deg)'
          }}
        />
      </button>

      {open && (
        <div
          className="animate-bubble-in absolute left-0 mt-1.5 min-w-full w-max max-h-60 overflow-y-auto rounded-2xl border p-1.5 z-50"
          style={{
            background: 'var(--bg-surface)',
            borderColor: 'var(--border-hairline)',
            boxShadow: 'var(--shadow-md)'
          }}
        >
          {options.map((opt) => {
            const active = opt.value === value
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  onChange(opt.value)
                  setOpen(false)
                }}
                className="w-full flex items-center justify-between gap-3 px-2.5 py-1.5 rounded-xl text-xs text-left transition-colors hover:bg-[var(--bg-subtle)]"
                style={{
                  background: active ? 'var(--accent-soft)' : undefined,
                  color: active ? 'var(--accent)' : 'var(--text-primary)',
                  fontWeight: active ? 600 : 400
                }}
              >
                <span className="whitespace-nowrap">{opt.label}</span>
                {active && <Check size={13} className="shrink-0" />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
