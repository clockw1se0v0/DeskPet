import { useEffect, useRef, useState } from 'react'
import { Clock, X } from 'lucide-react'

interface TimePickerProps {
  value: string // HH:mm or ''
  onChange: (value: string) => void
  placeholder?: string
  allowClear?: boolean
  className?: string
}

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'))
const MINUTES = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, '0'))
const QUICK_TIMES = ['09:00', '12:00', '15:00', '18:00', '21:00']

export function TimePicker({
  value,
  onChange,
  placeholder = '选择时间',
  allowClear = true,
  className = ''
}: TimePickerProps) {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)

  const [curHour, curMin] = value && value.includes(':') ? value.split(':') : ['09', '00']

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

  return (
    <div ref={containerRef} className={`relative inline-block ${className}`}>
      <div
        onClick={() => setOpen((v) => !v)}
        className="btn-press flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl border text-xs cursor-pointer tabular-nums"
        style={{
          background: 'var(--bg-surface)',
          borderColor: open ? 'var(--accent)' : 'var(--border-strong)',
          color: value ? 'var(--text-primary)' : 'var(--text-tertiary)'
        }}
      >
        <span className="flex items-center gap-1.5">
          <Clock size={13} style={{ color: value ? 'var(--accent)' : 'var(--text-tertiary)' }} />
          <span className="font-medium">{value || placeholder}</span>
        </span>
        {allowClear && value && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onChange('')
            }}
            className="p-0.5 rounded-md hover:bg-[var(--bg-subtle)]"
            title="清除时间"
          >
            <X size={11} />
          </button>
        )}
      </div>

      {open && (
        <div
          className="animate-bubble-in absolute right-0 sm:left-auto mt-1.5 w-[228px] rounded-2xl border p-3 z-50 space-y-2.5"
          style={{
            background: 'var(--bg-surface)',
            borderColor: 'var(--border-hairline)',
            boxShadow: 'var(--shadow-md)'
          }}
        >
          {/* Quick presets */}
          <div className="flex flex-wrap gap-1">
            {QUICK_TIMES.map((qt) => (
              <button
                key={qt}
                type="button"
                onClick={() => {
                  onChange(qt)
                  setOpen(false)
                }}
                className="btn-press px-2 py-1 rounded-lg text-[11px] tabular-nums border"
                style={{
                  background: value === qt ? 'var(--accent)' : 'var(--bg-canvas)',
                  color: value === qt ? '#FFF' : 'var(--text-secondary)',
                  borderColor: value === qt ? 'var(--accent)' : 'var(--border-hairline)'
                }}
              >
                {qt}
              </button>
            ))}
          </div>

          {/* 2-column Hour / Minute grid */}
          <div className="grid grid-cols-2 gap-2 pt-1 border-t" style={{ borderColor: 'var(--border-hairline)' }}>
            <div>
              <div className="text-[10px] font-medium mb-1 px-1" style={{ color: 'var(--text-tertiary)' }}>
                小时
              </div>
              <div className="h-36 overflow-y-auto space-y-0.5 pr-1">
                {HOURS.map((h) => (
                  <button
                    key={h}
                    type="button"
                    onClick={() => onChange(`${h}:${curMin}`)}
                    className="w-full py-1 rounded-lg text-xs tabular-nums text-center"
                    style={{
                      background: value && curHour === h ? 'var(--accent-soft)' : 'transparent',
                      color: value && curHour === h ? 'var(--accent)' : 'var(--text-primary)',
                      fontWeight: value && curHour === h ? 600 : 400
                    }}
                  >
                    {h} 时
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="text-[10px] font-medium mb-1 px-1" style={{ color: 'var(--text-tertiary)' }}>
                分钟
              </div>
              <div className="h-36 overflow-y-auto space-y-0.5 pr-1">
                {MINUTES.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      onChange(`${curHour}:${m}`)
                      setOpen(false)
                    }}
                    className="w-full py-1 rounded-lg text-xs tabular-nums text-center"
                    style={{
                      background: value && curMin === m ? 'var(--accent-soft)' : 'transparent',
                      color: value && curMin === m ? 'var(--accent)' : 'var(--text-primary)',
                      fontWeight: value && curMin === m ? 600 : 400
                    }}
                  >
                    {m} 分
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
