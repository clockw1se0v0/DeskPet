import { useCallback, useEffect, useRef, useState } from 'react'
import { BookOpen, Check, Coffee, Pause, Play, Square, Timer } from 'lucide-react'
import type { FocusSessionState, FocusSummaryToday, Todo } from '@shared/types'
import { AppleSelect } from '@renderer/shared/AppleSelect'

function formatCountdown(sec: number): string {
  const safe = Math.max(0, Math.floor(sec))
  const m = Math.floor(safe / 60)
  const s = safe % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function formatClockTime(ts: number): string {
  const d = new Date(ts)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

const IDLE_STATE: FocusSessionState = {
  phase: 'idle',
  label: '',
  todo_id: null,
  duration_sec: 0,
  remaining_sec: 0,
  paused: false,
  started_at: null
}

export function FocusPage({ refreshKey }: { refreshKey: number }) {
  const [focusState, setFocusState] = useState<FocusSessionState>(IDLE_STATE)
  const [summary, setSummary] = useState<FocusSummaryToday>({ count: 0, total_minutes: 0, sessions: [] })
  const [defaultMinutes, setDefaultMinutes] = useState(30)
  const [autoLogJournal, setAutoLogJournal] = useState(false)
  const [minutes, setMinutes] = useState(30)
  const [minutesInput, setMinutesInput] = useState('30')
  const [label, setLabel] = useState('')
  const [todoId, setTodoId] = useState('')
  const [pendingTodos, setPendingTodos] = useState<Todo[]>([])
  const [toast, setToast] = useState<string | null>(null)
  const initializedMinRef = useRef(false)
  const toastTimerRef = useRef<number | null>(null)

  const showToast = (msg: string) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    setToast(msg)
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2200)
  }

  const loadData = useCallback(async () => {
    const [st, sum, settings, todos] = await Promise.all([
      window.deskPet.focus.getState(),
      window.deskPet.focus.getTodaySummary(),
      window.deskPet.settings.get(),
      window.deskPet.todos.list('all')
    ])
    setFocusState(st)
    setSummary(sum)
    const defMin = settings.focus_default_minutes || 30
    setDefaultMinutes(defMin)
    setAutoLogJournal(Boolean(settings.focus_auto_log_journal))
    if (!initializedMinRef.current) {
      initializedMinRef.current = true
      setMinutes(defMin)
      setMinutesInput(String(defMin))
    }
    setPendingTodos(todos.filter((t) => !t.parent_id && t.status === 'pending'))
  }, [])

  useEffect(() => {
    void loadData()
  }, [loadData, refreshKey])

  useEffect(() => {
    const off = window.deskPet.on.focusState((st) => {
      setFocusState(st)
      if (st.phase === 'idle') {
        void window.deskPet.focus.getTodaySummary().then(setSummary)
      }
    })
    return () => off()
  }, [])

  const isRunning = focusState.phase !== 'idle'
  const progressPct =
    isRunning && focusState.duration_sec > 0
      ? Math.max(
          2,
          Math.min(100, ((focusState.duration_sec - focusState.remaining_sec) / focusState.duration_sec) * 100)
        )
      : 0

  const setMinutesSynced = (val: number) => {
    const clamped = Math.max(1, Math.min(180, Math.round(val)))
    setMinutes(clamped)
    setMinutesInput(String(clamped))
  }

  const handleStartFocus = async () => {
    const parsed = Math.max(1, Math.min(180, Math.round(Number(minutesInput)) || minutes || 30))
    setMinutesSynced(parsed)
    const matchedTodo = pendingTodos.find((t) => t.id === todoId)
    const finalLabel = label.trim() || matchedTodo?.title || ''
    await window.deskPet.focus.start({
      minutes: parsed,
      label: finalLabel,
      todoId: todoId || null,
      phase: 'focus'
    })
  }

  const handleSaveDefault = async () => {
    const clamped = Math.max(1, Math.min(180, Math.round(Number(minutesInput)) || minutes || 30))
    setMinutesSynced(clamped)
    await window.deskPet.settings.update({ focus_default_minutes: clamped })
    setDefaultMinutes(clamped)
    showToast(`默认专注时长已设为 ${clamped} 分钟`)
  }

  const handleLogToJournal = async (session: { label: string; minutes: number }) => {
    await window.deskPet.reminders.triggerNotificationAction('focus-manual', 'focus_log_journal', {
      minutes: session.minutes,
      label: session.label
    })
    showToast('已写入今日记录')
  }

  const presetList: Array<{ value: number; text: string }> = [
    { value: 30, text: '30 分钟' },
    { value: 60, text: '1 小时' }
  ]
  if (defaultMinutes !== 30 && defaultMinutes !== 60) {
    presetList.unshift({ value: defaultMinutes, text: `默认 ${defaultMinutes} 分钟` })
  }

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <header
        className="px-6 py-4 border-b flex items-center justify-between shrink-0"
        style={{ borderColor: 'var(--border-hairline)', background: 'var(--bg-surface)' }}
      >
        <h1 className="text-[18px] font-semibold tracking-tight">专注模式</h1>
        <div
          className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs tabular-nums"
          style={{ background: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
        >
          <Timer size={13} style={{ color: 'var(--accent)' }} />
          <span>今日 {summary.count} 次 · 累计 {summary.total_minutes} 分钟</span>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto p-6">
        <div className="max-w-4xl w-full mx-auto space-y-5">
          {/* Main Focus Timer Card */}
          <section
            className="rounded-2xl border p-6 space-y-6"
            style={{
              background: 'var(--bg-surface)',
              borderColor: 'var(--border-hairline)',
              boxShadow: 'var(--shadow-sm)'
            }}
          >
            <div className="flex flex-col items-center text-center space-y-3 pt-2">
              <span
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium"
                style={{
                  background: isRunning
                    ? focusState.phase === 'break'
                      ? 'rgba(52, 199, 89, 0.14)'
                      : 'var(--accent-soft)'
                    : 'var(--bg-subtle)',
                  color: isRunning
                    ? focusState.phase === 'break'
                      ? 'var(--success)'
                      : 'var(--accent)'
                    : 'var(--text-secondary)'
                }}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${isRunning && !focusState.paused ? 'animate-pulse' : ''}`}
                  style={{
                    background: isRunning
                      ? focusState.phase === 'break'
                        ? 'var(--success)'
                        : 'var(--accent)'
                      : 'var(--text-tertiary)'
                  }}
                />
                {!isRunning
                  ? '准备专注'
                  : focusState.phase === 'break'
                    ? focusState.paused
                      ? '休息已暂停'
                      : '短休息中'
                    : focusState.paused
                      ? '专注已暂停'
                      : '专注中'}
              </span>

              <div className="text-[64px] leading-none font-semibold tracking-tight tabular-nums py-2">
                {isRunning ? formatCountdown(focusState.remaining_sec) : formatCountdown(minutes * 60)}
              </div>

              {isRunning && focusState.label && (
                <div className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
                  {focusState.label}
                </div>
              )}

              <div className="w-full max-w-md h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--bg-subtle)' }}>
                <div
                  className="h-full rounded-full transition-all duration-500"
                  style={{
                    width: `${progressPct}%`,
                    background: focusState.phase === 'break' ? 'var(--success)' : 'var(--accent)'
                  }}
                />
              </div>
            </div>

            {!isRunning ? (
              <div className="space-y-4 pt-1">
                {/* Duration Presets & Custom Default */}
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {presetList.map((preset) => {
                    const active = minutes === preset.value
                    return (
                      <button
                        key={preset.value}
                        onClick={() => setMinutesSynced(preset.value)}
                        className="btn-press px-3.5 py-2 rounded-xl text-xs font-medium border transition-colors"
                        style={{
                          background: active ? 'var(--accent-soft)' : 'var(--bg-canvas)',
                          borderColor: active ? 'var(--accent)' : 'var(--border-hairline)',
                          color: active ? 'var(--accent)' : 'var(--text-primary)'
                        }}
                      >
                        {preset.text}
                      </button>
                    )
                  })}

                  <div
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs"
                    style={{ background: 'var(--bg-canvas)', borderColor: 'var(--border-hairline)' }}
                  >
                    <span style={{ color: 'var(--text-secondary)' }}>自定义</span>
                    <input
                      type="number"
                      min={1}
                      max={180}
                      value={minutesInput}
                      onChange={(e) => {
                        setMinutesInput(e.target.value)
                        const n = Number(e.target.value)
                        if (Number.isFinite(n) && n >= 1 && n <= 180) {
                          setMinutes(Math.round(n))
                        }
                      }}
                      onBlur={() => {
                        const n = Number(minutesInput)
                        setMinutesSynced(Number.isFinite(n) && n >= 1 ? n : minutes)
                      }}
                      className="w-12 px-1 py-0.5 rounded-md border bg-transparent text-center font-medium tabular-nums outline-none focus:border-[var(--accent)]"
                      style={{ borderColor: 'var(--border-strong)' }}
                    />
                    <span style={{ color: 'var(--text-secondary)' }}>分钟</span>
                  </div>

                  {minutes !== defaultMinutes ? (
                    <button
                      onClick={() => void handleSaveDefault()}
                      className="btn-press px-3 py-2 rounded-xl text-xs border transition-colors hover:border-[var(--accent)]"
                      style={{
                        borderColor: 'var(--border-hairline)',
                        color: 'var(--text-secondary)',
                        background: 'var(--bg-surface)'
                      }}
                    >
                      设为默认
                    </button>
                  ) : (
                    <span
                      className="inline-flex items-center gap-1 px-2.5 py-2 text-[11px]"
                      style={{ color: 'var(--text-tertiary)' }}
                    >
                      <Check size={12} /> 当前默认
                    </span>
                  )}
                </div>

                {/* Topic & Optional Todo */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    placeholder="专注主题（可选）"
                    className="px-3.5 py-2.5 rounded-xl border bg-transparent text-xs outline-none focus:border-[var(--accent)]"
                    style={{ borderColor: 'var(--border-strong)' }}
                  />
                  <AppleSelect
                    value={todoId}
                    options={[
                      { value: '', label: '关联待办（可选）' },
                      ...pendingTodos.slice(0, 20).map((t) => ({ value: t.id, label: t.title }))
                    ]}
                    onChange={(nextId) => {
                      setTodoId(nextId)
                      const picked = pendingTodos.find((t) => t.id === nextId)
                      if (picked && !label.trim()) setLabel(picked.title)
                    }}
                    className="w-full"
                  />
                </div>

                {/* Start Controls */}
                <div className="flex items-center justify-center gap-3 pt-1">
                  <button
                    onClick={() => void handleStartFocus()}
                    className="btn-press inline-flex items-center gap-2 px-6 py-2.5 rounded-xl text-sm font-medium text-white"
                    style={{ background: 'var(--accent)' }}
                  >
                    <Play size={15} /> 开始专注
                  </button>
                  <button
                    onClick={() =>
                      void window.deskPet.focus.start({ minutes: 5, label: '短休息', phase: 'break' })
                    }
                    className="btn-press inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-medium border hover:bg-[var(--bg-subtle)]"
                    style={{ borderColor: 'var(--border-strong)', color: 'var(--text-secondary)' }}
                  >
                    <Coffee size={14} /> 休息 5 分钟
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-center gap-3 pt-1">
                <button
                  onClick={() => void window.deskPet.focus.togglePause()}
                  className="btn-press inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-medium text-white"
                  style={{ background: 'var(--accent)' }}
                >
                  {focusState.paused ? <Play size={15} /> : <Pause size={15} />}
                  {focusState.paused ? '继续' : '暂停'}
                </button>
                <button
                  onClick={() => void window.deskPet.focus.stop()}
                  className="btn-press inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-medium border"
                  style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}
                >
                  <Square size={13} /> 结束
                </button>
              </div>
            )}
          </section>

          {/* Today's Completed Focus Sessions */}
          <section
            className="rounded-2xl border p-5 space-y-3"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold">今日专注记录</h2>
                <span className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                  （结束或满 1 分钟提前结束将自动记录）
                </span>
              </div>
              <div className="flex items-center gap-3">
                <label
                  className="inline-flex items-center gap-1.5 text-xs cursor-pointer"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <input
                    type="checkbox"
                    checked={autoLogJournal}
                    onChange={async (e) => {
                      const next = e.target.checked
                      setAutoLogJournal(next)
                      await window.deskPet.settings.update({ focus_auto_log_journal: next })
                      showToast(next ? '已开启：专注结束自动写入今日记录' : '已关闭自动写入今日记录')
                    }}
                    className="w-3.5 h-3.5 accent-[var(--accent)]"
                  />
                  <span>自动写入今日记录</span>
                </label>
                <span className="text-xs tabular-nums" style={{ color: 'var(--text-tertiary)' }}>
                  共 {summary.count} 条
                </span>
              </div>
            </div>

            {summary.sessions.length === 0 ? (
              <p className="text-xs text-center py-6" style={{ color: 'var(--text-tertiary)' }}>
                今天还没有完成的专注时段
              </p>
            ) : (
              <div className="space-y-2">
                {[...summary.sessions].reverse().map((s, idx) => (
                  <div
                    key={`${s.finished_at}-${idx}`}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border text-xs"
                    style={{ borderColor: 'var(--border-hairline)', background: 'var(--bg-canvas)' }}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="px-2 py-0.5 rounded-md font-medium tabular-nums shrink-0"
                        style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                      >
                        {s.minutes} 分钟
                      </span>
                      <span className="font-medium truncate">{s.label}</span>
                      <span className="text-[11px] tabular-nums shrink-0" style={{ color: 'var(--text-tertiary)' }}>
                        {formatClockTime(s.finished_at)}
                      </span>
                    </div>
                    <button
                      onClick={() => void handleLogToJournal(s)}
                      className="btn-press inline-flex items-center gap-1 px-2.5 py-1 rounded-lg hover:bg-[var(--bg-subtle)] shrink-0"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      <BookOpen size={12} /> 记入今日记录
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>

      {toast && (
        <div
          className="fixed bottom-6 right-6 px-4 py-2.5 rounded-xl text-xs font-medium text-white shadow-lg z-50"
          style={{ background: 'var(--text-primary)' }}
        >
          {toast}
        </div>
      )}
    </div>
  )
}
