import crypto from 'node:crypto'
import { formatLocalDate } from '@shared/date'
import type {
  FocusModePhase,
  FocusSessionState,
  FocusSummaryToday,
  PetBubbleNotification
} from '@shared/types'
import type { AppDatabase } from '../db'

const IDLE_STATE: FocusSessionState = {
  phase: 'idle',
  label: '',
  todo_id: null,
  duration_sec: 0,
  remaining_sec: 0,
  paused: false,
  started_at: null
}

export interface FocusServiceCallbacks {
  onStateChange?: (state: FocusSessionState) => void
  onFocusActiveChange?: (active: boolean) => void
  onPetStateChange?: (state: 'idle' | 'thinking' | 'sleeping' | 'happy') => void
  onNotify?: (notification: PetBubbleNotification) => void
  onSessionRecorded?: (info: { label: string; minutes: number; todoId: string | null; now: Date }) => void
}

export class FocusService {
  private state: FocusSessionState = { ...IDLE_STATE }
  private timer: NodeJS.Timeout | null = null

  constructor(
    private readonly database: AppDatabase,
    private readonly callbacks: FocusServiceCallbacks = {}
  ) {}

  public getState(): FocusSessionState {
    return { ...this.state }
  }

  public getTodaySummary(now = new Date()): FocusSummaryToday {
    const key = `focus_history_${formatLocalDate(now)}`
    const raw = this.database.getLocalState(key)
    if (!raw) return { count: 0, total_minutes: 0, sessions: [] }
    try {
      const parsed = JSON.parse(raw)
      if (!Array.isArray(parsed)) return { count: 0, total_minutes: 0, sessions: [] }
      const sessions = parsed
        .filter(
          (x): x is { label: string; minutes: number; finished_at: number } =>
            Boolean(x && typeof x.minutes === 'number' && typeof x.finished_at === 'number')
        )
        .map((x) => ({
          label: typeof x.label === 'string' ? x.label : '专注',
          minutes: Math.max(1, Math.round(x.minutes)),
          finished_at: x.finished_at
        }))
      const total_minutes = sessions.reduce((acc, s) => acc + s.minutes, 0)
      return { count: sessions.length, total_minutes, sessions }
    } catch {
      return { count: 0, total_minutes: 0, sessions: [] }
    }
  }

  private recordCompletedSession(label: string, minutes: number, now = new Date()): void {
    const key = `focus_history_${formatLocalDate(now)}`
    const cur = this.getTodaySummary(now)
    const next = [
      ...cur.sessions,
      { label: label.trim() || '专注时段', minutes: Math.max(1, Math.round(minutes)), finished_at: now.getTime() }
    ].slice(-40)
    this.database.setLocalState(key, JSON.stringify(next))
  }

  public start(options: {
    minutes: number
    label?: string
    todoId?: string | null
    phase?: Exclude<FocusModePhase, 'idle'>
  }): FocusSessionState {
    this.clearTimer()
    const phase = options.phase ?? 'focus'
    const clampedMin = Math.max(1, Math.min(180, Math.round(options.minutes)))
    const durationSec = clampedMin * 60

    this.state = {
      phase,
      label: (options.label ?? '').trim(),
      todo_id: options.todoId ?? null,
      duration_sec: durationSec,
      remaining_sec: durationSec,
      paused: false,
      started_at: Date.now()
    }

    this.startTimer()
    this.callbacks.onFocusActiveChange?.(phase === 'focus')
    this.callbacks.onPetStateChange?.(phase === 'focus' ? 'thinking' : 'sleeping')
    this.emitState()
    return this.getState()
  }

  public togglePause(): FocusSessionState {
    if (this.state.phase === 'idle') return this.getState()
    this.state.paused = !this.state.paused
    if (this.state.paused) {
      this.clearTimer()
      this.callbacks.onFocusActiveChange?.(false)
      this.callbacks.onPetStateChange?.('idle')
    } else {
      this.startTimer()
      this.callbacks.onFocusActiveChange?.(this.state.phase === 'focus')
      this.callbacks.onPetStateChange?.(this.state.phase === 'focus' ? 'thinking' : 'sleeping')
    }
    this.emitState()
    return this.getState()
  }

  public stop(now = new Date()): FocusSessionState {
    const stopped = { ...this.state }
    const wasActive = stopped.phase !== 'idle'
    this.clearTimer()
    this.state = { ...IDLE_STATE }
    if (stopped.phase === 'focus') {
      const elapsedSec = Math.max(0, stopped.duration_sec - stopped.remaining_sec)
      if (elapsedSec >= 60) {
        const minutes = Math.max(1, Math.round(elapsedSec / 60))
        this.recordCompletedSession(stopped.label, minutes, now)
        this.callbacks.onSessionRecorded?.({
          label: stopped.label,
          minutes,
          todoId: stopped.todo_id,
          now
        })
      }
    }
    if (wasActive) {
      this.callbacks.onFocusActiveChange?.(false)
      this.callbacks.onPetStateChange?.('idle')
    }
    this.emitState()
    return this.getState()
  }

  public getFocusHistoryByDate(): Record<string, { count: number; minutes: number }> {
    const rows = this.database.db
      .prepare("SELECT key, value FROM local_state WHERE key LIKE 'focus_history_%'")
      .all() as Array<{ key: string; value: string }>
    const map: Record<string, { count: number; minutes: number }> = {}
    for (const row of rows) {
      const date = row.key.slice('focus_history_'.length)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue
      try {
        const parsed = JSON.parse(row.value)
        if (!Array.isArray(parsed)) continue
        let count = 0
        let minutes = 0
        for (const item of parsed) {
          if (item && typeof item.minutes === 'number') {
            count += 1
            minutes += Math.max(1, Math.round(item.minutes))
          }
        }
        if (count > 0) {
          map[date] = { count, minutes }
        }
      } catch {
        // ignore corrupt row
      }
    }
    return map
  }

  /** Exposed for unit tests to simulate countdown ticks deterministically */
  public tickOnce(now = new Date()): FocusSessionState {
    if (this.state.phase === 'idle' || this.state.paused) return this.getState()
    this.state.remaining_sec = Math.max(0, this.state.remaining_sec - 1)
    if (this.state.remaining_sec <= 0) {
      this.finishCurrentSession(now)
    } else {
      this.emitState()
    }
    return this.getState()
  }

  private finishCurrentSession(now = new Date()): void {
    const finished = { ...this.state }
    const minutes = Math.max(1, Math.round(finished.duration_sec / 60))
    this.clearTimer()
    this.state = { ...IDLE_STATE }
    this.callbacks.onFocusActiveChange?.(false)
    this.emitState()

    if (finished.phase === 'focus') {
      this.recordCompletedSession(finished.label, minutes, now)
      this.callbacks.onSessionRecorded?.({
        label: finished.label,
        minutes,
        todoId: finished.todo_id,
        now
      })
      this.callbacks.onPetStateChange?.('happy')
      const summary = this.getTodaySummary(now)
      const topicText = finished.label ? `「${finished.label}」` : ''
      const actions: PetBubbleNotification['actions'] = [
        { id: 'focus_break_5', label: '休息 5 分钟', kind: 'primary' },
        {
          id: 'focus_restart',
          label: '再来一轮',
          kind: 'secondary',
          payload: { minutes, label: finished.label, todoId: finished.todo_id }
        },
        {
          id: 'focus_log_journal',
          label: '记入今日记录',
          kind: 'ghost',
          payload: { minutes, label: finished.label, todoId: finished.todo_id }
        }
      ]
      if (finished.todo_id) {
        actions.splice(1, 0, {
          id: 'complete_todo',
          label: '完成该待办',
          kind: 'secondary',
          payload: { todoId: finished.todo_id }
        })
      }
      this.callbacks.onNotify?.({
        id: crypto.randomUUID(),
        kind: 'focus_done',
        title: `专注完成（${minutes} 分钟）`,
        body: `${topicText ? `${topicText} ` : ''}这轮专注结束啦，歇一歇眼睛吧～今日已累计专注 ${summary.total_minutes} 分钟。`,
        actions,
        created_at: now.getTime()
      })
    } else if (finished.phase === 'break') {
      this.callbacks.onPetStateChange?.('idle')
      this.callbacks.onNotify?.({
        id: crypto.randomUUID(),
        kind: 'focus_break_done',
        title: '休息结束',
        body: '休息时间到啦，准备好开始下一轮专注了吗？',
        actions: [
          { id: 'focus_start_default', label: '开始专注', kind: 'primary' }
        ],
        created_at: now.getTime()
      })
    }
  }

  private startTimer(): void {
    this.clearTimer()
    this.timer = setInterval(() => {
      this.tickOnce()
    }, 1000)
  }

  private clearTimer(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  private emitState(): void {
    this.callbacks.onStateChange?.(this.getState())
  }

  public dispose(): void {
    this.clearTimer()
  }
}
