import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, Flame, Timer, X, CalendarDays } from 'lucide-react'
import { formatLocalDate } from '@shared/date'
import type { AnnualHeatmapData } from '@shared/types'

interface AnnualHeatmapModalProps {
  open: boolean
  onClose: () => void
  onSelectDate: (date: string) => void
}

function getHeatLevel(entryCount: number, focusMinutes: number): 0 | 1 | 2 | 3 | 4 {
  const score = entryCount * 25 + focusMinutes
  if (score <= 0) return 0
  if (score < 30) return 1
  if (score < 75) return 2
  if (score < 150) return 3
  return 4
}

const LEVEL_OPACITY: Record<0 | 1 | 2 | 3 | 4, number> = {
  0: 0,
  1: 0.25,
  2: 0.5,
  3: 0.75,
  4: 1
}

export function AnnualHeatmapModal({ open, onClose, onSelectDate }: AnnualHeatmapModalProps) {
  const [data, setData] = useState<AnnualHeatmapData | null>(null)
  const [loading, setLoading] = useState(false)
  const [hovered, setHovered] = useState<{
    date: string
    entryCount: number
    focusMinutes: number
  } | null>(null)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setLoading(true)
    void window.deskPet.focus
      .getAnnualHeatmap()
      .then((res) => {
        if (!cancelled) setData(res)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [open])

  // Build 26 weeks (182 days) ending on this Saturday
  const { weeks, monthLabels } = useMemo(() => {
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const end = new Date(today)
    // Align end to Saturday (day 6) so columns are clean Sun..Sat
    end.setDate(end.getDate() + (6 - end.getDay()))
    const totalWeeks = 26
    const start = new Date(end)
    start.setDate(start.getDate() - (totalWeeks * 7 - 1))

    const cols: Array<Array<{ date: string; future: boolean }>> = []
    const months: Array<{ colIndex: number; label: string }> = []
    let lastMonth = -1

    for (let w = 0; w < totalWeeks; w++) {
      const col: Array<{ date: string; future: boolean }> = []
      for (let d = 0; d < 7; d++) {
        const cur = new Date(start)
        cur.setDate(start.getDate() + w * 7 + d)
        const dateStr = formatLocalDate(cur)
        col.push({ date: dateStr, future: cur.getTime() > today.getTime() })
        if (d === 0 && cur.getMonth() !== lastMonth) {
          lastMonth = cur.getMonth()
          months.push({ colIndex: w, label: `${cur.getMonth() + 1}月` })
        }
      }
      cols.push(col)
    }
    return { weeks: cols, monthLabels: months }
  }, [])

  if (!open) return null

  const totalHours = data ? (data.totalFocusMinutes / 60).toFixed(1) : '0.0'

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(0,0,0,0.36)', backdropFilter: 'blur(4px)' }}
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-3xl border p-6 space-y-5 shadow-2xl"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">记录与专注回顾</h2>
            <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-tertiary)' }}>
              统计近半年每日记录与专注时长，点击任意格子可直接跳转查看当天记录
            </p>
          </div>
          <button
            onClick={onClose}
            className="btn-press p-1.5 rounded-xl hover:bg-[var(--bg-subtle)]"
            style={{ color: 'var(--text-secondary)' }}
            title="关闭"
          >
            <X size={16} />
          </button>
        </div>

        {/* 4 Summary Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div
            className="rounded-2xl border p-3 space-y-1"
            style={{ background: 'var(--bg-canvas)', borderColor: 'var(--border-hairline)' }}
          >
            <div className="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
              <CalendarDays size={12} style={{ color: 'var(--accent)' }} /> 累计活跃
            </div>
            <div className="text-lg font-semibold tabular-nums">
              {data?.totalActiveDays ?? 0} <span className="text-xs font-normal">天</span>
            </div>
          </div>
          <div
            className="rounded-2xl border p-3 space-y-1"
            style={{ background: 'var(--bg-canvas)', borderColor: 'var(--border-hairline)' }}
          >
            <div className="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
              <Flame size={12} style={{ color: 'var(--warning)' }} /> 最长连续
            </div>
            <div className="text-lg font-semibold tabular-nums">
              {data?.longestStreak ?? 0} <span className="text-xs font-normal">天</span>
            </div>
          </div>
          <div
            className="rounded-2xl border p-3 space-y-1"
            style={{ background: 'var(--bg-canvas)', borderColor: 'var(--border-hairline)' }}
          >
            <div className="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
              <Timer size={12} style={{ color: 'var(--accent)' }} /> 累计专注
            </div>
            <div className="text-lg font-semibold tabular-nums">
              {totalHours} <span className="text-xs font-normal">小时</span>
            </div>
          </div>
          <div
            className="rounded-2xl border p-3 space-y-1"
            style={{ background: 'var(--bg-canvas)', borderColor: 'var(--border-hairline)' }}
          >
            <div className="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
              <CheckCircle2 size={12} style={{ color: 'var(--success)' }} /> 已完成待办
            </div>
            <div className="text-lg font-semibold tabular-nums">
              {data?.completedTodos ?? 0} <span className="text-xs font-normal">项</span>
            </div>
          </div>
        </div>

        {/* 26-Week Contribution Heatmap */}
        <div
          className="rounded-2xl border p-4 space-y-2.5 overflow-x-auto"
          style={{ background: 'var(--bg-canvas)', borderColor: 'var(--border-hairline)' }}
        >
          {loading ? (
            <div className="py-10 text-center text-xs" style={{ color: 'var(--text-tertiary)' }}>
              正在生成热力图...
            </div>
          ) : (
            <>
              {/* Month labels */}
              <div className="relative h-4 text-[10px] pl-6" style={{ color: 'var(--text-tertiary)' }}>
                {monthLabels.map((m) => (
                  <span
                    key={`${m.colIndex}-${m.label}`}
                    className="absolute"
                    style={{ left: `${24 + m.colIndex * 21}px` }}
                  >
                    {m.label}
                  </span>
                ))}
              </div>

              <div className="flex items-start gap-1.5">
                {/* Weekday axis */}
                <div
                  className="flex flex-col justify-between h-[119px] text-[10px] pr-1 pt-0.5 select-none"
                  style={{ color: 'var(--text-tertiary)' }}
                >
                  <span>日</span>
                  <span>三</span>
                  <span>六</span>
                </div>

                {/* Grid columns */}
                <div className="flex gap-[5px]">
                  {weeks.map((col, wIdx) => (
                    <div key={wIdx} className="flex flex-col gap-[5px]">
                      {col.map((cell) => {
                        const info = data?.days[cell.date]
                        const entryCount = info?.entryCount ?? 0
                        const focusMinutes = info?.focusMinutes ?? 0
                        const level = cell.future ? 0 : getHeatLevel(entryCount, focusMinutes)
                        return (
                          <button
                            key={cell.date}
                            type="button"
                            disabled={cell.future}
                            onMouseEnter={() =>
                              setHovered({ date: cell.date, entryCount, focusMinutes })
                            }
                            onMouseLeave={() => setHovered(null)}
                            onClick={() => {
                              onSelectDate(cell.date)
                              onClose()
                            }}
                            className="w-4 h-4 rounded-[4px] transition-transform hover:scale-110 disabled:opacity-25 disabled:cursor-default"
                            style={{
                              background:
                                level === 0 ? 'var(--bg-subtle)' : 'var(--accent)',
                              opacity: level === 0 ? 1 : LEVEL_OPACITY[level]
                            }}
                            title={`${cell.date}：${entryCount} 篇记录，专注 ${focusMinutes} 分钟`}
                          />
                        )
                      })}
                    </div>
                  ))}
                </div>
              </div>

              {/* Footer hover info & legend */}
              <div className="flex items-center justify-between pt-1 text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                <span className="tabular-nums">
                  {hovered
                    ? `${hovered.date} · ${hovered.entryCount} 篇记录 · 专注 ${hovered.focusMinutes} 分钟`
                    : '悬停查看每日详情，点击格子可跳转'}
                </span>
                <div className="flex items-center gap-1">
                  <span>少</span>
                  {([0, 1, 2, 3, 4] as const).map((lv) => (
                    <span
                      key={lv}
                      className="w-3 h-3 rounded-[3px]"
                      style={{
                        background: lv === 0 ? 'var(--bg-subtle)' : 'var(--accent)',
                        opacity: lv === 0 ? 1 : LEVEL_OPACITY[lv]
                      }}
                    />
                  ))}
                  <span>多</span>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
