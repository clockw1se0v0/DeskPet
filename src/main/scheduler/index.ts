import crypto from 'node:crypto'
import { addDays, formatLocalDate, formatLocalTime, getTodayHolidayName, isTimeInRange } from '@shared/date'
import type { PetBubbleNotification } from '@shared/types'
import type { AppDatabase } from '../db'
import type { JournalService } from '../services/journal-service'
import type { TodosService } from '../services/todos-service'
import type { SettingsService } from '../services/settings-service'
import type { RemindersService } from '../services/reminders-service'
import { normalizeHHMM } from '../services/reminders-service'
import type { AiOrchestrator } from '../ai/orchestrator'

const HELD_DND_STATE_KEY = 'scheduler_held_dnd_v1'

const CHITCHAT_BY_PERIOD: Record<'morning' | 'noon' | 'afternoon' | 'evening' | 'night', string[]> = {
  morning: [
    '早呀，刚打开电脑先喝口温水醒醒神吧。',
    '新的一天开始啦，先把今天最想搞定的一件事挑出来？',
    '上午状态通常最清爽，趁现在推进一点手头的小事吧。',
    '我在桌面蹲好啦，有什么灵感或待办随时丢给我。',
    '早上好呀，别急着一口气全做完，按自己的节奏来就好。'
  ],
  noon: [
    '快到饭点啦，想想中午吃点什么犒劳自己？',
    '忙了一上午，吃完饭记得闭眼歇几分钟再继续。',
    '午间补能时间，顺便伸个懒腰活动一下肩颈吧。',
    '上午的进度已经很不错了，中午别一直盯着屏幕哦。',
    '吃完午饭如果有点犯困，喝口水缓一缓再开工。'
  ],
  afternoon: [
    '下午茶时间到了，喝口水、顺便眺望一下远处让眼睛歇会儿。',
    '久坐有点累了吧，起身倒杯水走两步再回来？',
    '保持节奏，把手头这一小步做完就已经很棒了。',
    '刚想到什么零碎念头的话，直接敲给我记进随手记就好。',
    '下午容易犯困，换个姿势深呼吸两口提提神～',
    '进度卡壳的话也可以找我聊聊，帮你拆成小步骤。'
  ],
  evening: [
    '忙了一天辛苦啦，今晚打算怎么放松一下？',
    '快到收尾时间了，要不要顺手记两句今天的小进展？',
    '晚饭记得好好吃，别光顾着看屏幕把肚子饿着了。',
    '今天已经做得够多了，剩下的明天再接着推进也没关系。',
    '傍晚的风最适合放空，活动一下手腕和肩膀吧。'
  ],
  night: [
    '夜深啦，还在忙的话记得把屏幕调柔和一点哦。',
    '如果手头的事不急，先记成明天的待办早点休息吧。',
    '熬夜太消耗精力了，做完这一小段就准备收工好不好？',
    '这么晚还亮着灯呢，喝口温水歇一歇，别太拼啦。',
    '晚安前有什么怕忘的事，直接丢给我帮你记着。'
  ]
}

function getChitchatPeriod(now: Date): keyof typeof CHITCHAT_BY_PERIOD {
  const minutes = now.getHours() * 60 + now.getMinutes()
  if (minutes >= 6 * 60 && minutes < 11 * 60 + 30) return 'morning'
  if (minutes >= 11 * 60 + 30 && minutes < 14 * 60) return 'noon'
  if (minutes >= 14 * 60 && minutes < 18 * 60) return 'afternoon'
  if (minutes >= 18 * 60 && minutes < 22 * 60) return 'evening'
  return 'night'
}

export class AppScheduler {
  private timer: NodeJS.Timeout | null = null
  private heldDuringDnd: PetBubbleNotification[] = []
  private wasInDnd = false
  private bubbleExpanded = false
  private focusActive = false
  private stopped = false
  private isTicking = false
  private lastFallbackLine = ''
  private lastCareTickAt = 0
  private activeStreakMs = 0
  private lastLateNightCareAt = 0

  constructor(
    private readonly database: AppDatabase,
    private readonly journalService: JournalService,
    private readonly todosService: TodosService,
    private readonly settingsService: SettingsService,
    private readonly remindersService: RemindersService,
    private readonly aiOrchestrator: AiOrchestrator,
    private readonly onNotify: (notification: PetBubbleNotification) => void,
    private readonly onDndStateChange?: (inDnd: boolean) => void,
    private readonly getSystemIdleSeconds?: () => number
  ) {}

  public setBubbleExpanded(expanded: boolean): void {
    this.bubbleExpanded = expanded
  }

  public setFocusActive(active: boolean): void {
    this.focusActive = active
  }

  public start(): void {
    this.stopped = false
    this.loadHeldDuringDnd()
    void this.tick(true)
    this.timer = setInterval(() => {
      void this.tick(false)
    }, 30_000)
  }

  private loadHeldDuringDnd(): void {
    const raw = this.database.getLocalState(HELD_DND_STATE_KEY)
    if (!raw) return
    try {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        this.heldDuringDnd = parsed as PetBubbleNotification[]
      }
    } catch {
      this.heldDuringDnd = []
    }
  }

  private persistHeldDuringDnd(): void {
    try {
      this.database.setLocalState(HELD_DND_STATE_KEY, JSON.stringify(this.heldDuringDnd.slice(-30)))
    } catch {
      // ignore
    }
  }

  public syncDndState(): void {
    const inDnd = this.isInDnd(new Date())
    this.wasInDnd = inDnd
    this.onDndStateChange?.(inDnd)
    if (!inDnd && this.heldDuringDnd.length > 0) {
      const merged = this.mergeNotifications(this.heldDuringDnd, '免打扰期间的提醒')
      this.heldDuringDnd = []
      this.persistHeldDuringDnd()
      this.onNotify(merged)
    }
  }

  public stop(): void {
    this.stopped = true
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  public isInDnd(now: Date = new Date()): boolean {
    const s = this.settingsService.get()
    if (s.dnd_manual) return true
    if (!s.dnd_enabled) return false
    return isTimeInRange(formatLocalTime(now), s.dnd_start, s.dnd_end)
  }

  private emitOrHold(notification: PetBubbleNotification, inDnd: boolean, startupMissed: PetBubbleNotification[] | null): void {
    if (inDnd || this.focusActive) {
      this.heldDuringDnd.push(notification)
      this.persistHeldDuringDnd()
      return
    }
    if (startupMissed) {
      startupMissed.push(notification)
      return
    }
    this.onNotify(notification)
  }

  public async tick(isStartup = false): Promise<void> {
    if (this.stopped || this.isTicking) return
    this.isTicking = true
    try {
      await this.runTick(isStartup)
    } catch (err) {
      console.error('[AppScheduler] tick error:', err)
    } finally {
      this.isTicking = false
    }
  }

  private async runTick(isStartup = false): Promise<void> {
    const now = new Date()
    const today = formatLocalDate(now)
    const hhmm = formatLocalTime(now)
    const settings = this.settingsService.get()
    const inDnd = this.isInDnd(now)

    if (inDnd !== this.wasInDnd) {
      this.wasInDnd = inDnd
      this.onDndStateChange?.(inDnd)
      if (!inDnd && !this.focusActive && this.heldDuringDnd.length > 0) {
        const merged = this.mergeNotifications(this.heldDuringDnd, '免打扰期间的提醒')
        this.heldDuringDnd = []
        this.persistHeldDuringDnd()
        this.onNotify(merged)
      }
    } else if (!inDnd && !this.focusActive && this.heldDuringDnd.length > 0) {
      const merged = this.mergeNotifications(this.heldDuringDnd, '免打扰期间的提醒')
      this.heldDuringDnd = []
      this.persistHeldDuringDnd()
      this.onNotify(merged)
    }

    const startupBatch: PetBubbleNotification[] | null = isStartup ? [] : null

    // 1. Holiday greeting (once per day)
    const holidayKey = `holiday_greeted_${today}`
    if (!this.database.getLocalState(holidayKey)) {
      const holiday = getTodayHolidayName(now, settings.user_birthday)
      if (holiday) {
        const aiText = await this.aiOrchestrator.generateChitchat(`今天是${holiday}，给用户一句简短的节日问候。`)
        if (this.stopped) return
        this.database.setLocalState(holidayKey, '1')
        this.emitOrHold(
          {
            id: crypto.randomUUID(),
            kind: 'holiday',
            title: `${holiday}快乐`,
            body: aiText || `${holiday}快乐，${settings.user_name}！愿你今天轻松愉快。`,
            actions: [],
            created_at: Date.now()
          },
          inDnd,
          startupBatch
        )
      }
    }

    // 2. Todo due reminders (only pending todos, include tomorrow for midnight lead-time)
    const tomorrow = addDays(today, 1)
    const pendingCandidates = this.todosService
      .list('all')
      .filter((t) => t.status === 'pending' && t.due_date && t.due_time && t.due_date <= tomorrow)
    for (const todo of pendingCandidates) {
      if (!todo.due_date || !todo.due_time) continue
      const normTime = normalizeHHMM(todo.due_time)
      if (!normTime) continue
      const dueMs = new Date(`${todo.due_date}T${normTime}:00`).getTime()
      if (!Number.isFinite(dueMs)) continue
      const triggerMs = dueMs - settings.todo_remind_before_min * 60_000
      const key = `todo_reminded_${todo.id}_${todo.due_date}_${normTime}`
      if (now.getTime() >= triggerMs && !this.database.getLocalState(key)) {
        this.database.setLocalState(key, '1')
        this.emitOrHold(
          {
            id: crypto.randomUUID(),
            kind: 'todo_due',
            title: '待办提醒',
            body: `${todo.title}（${normTime}）`,
            actions: [
              { id: 'complete_todo', label: '完成', kind: 'primary', payload: { todoId: todo.id } },
              { id: 'snooze_todo', label: '推迟 30 分钟', kind: 'secondary', payload: { todoId: todo.id } }
            ],
            created_at: Date.now()
          },
          inDnd,
          startupBatch
        )
      }
    }

    // 3. Unified scheduled reminders (all user-editable & deletable)
    const customReminders = this.remindersService.list().filter((r) => r.enabled)
    for (const rem of customReminders) {
      let due = false
      let markState: (() => void) | null = null
      const normTod = normalizeHHMM(rem.time_of_day)

      if (rem.schedule_type === 'daily' && normTod) {
        const stateKey = `custom_rem_daily_${rem.id}`
        const lastDate = this.database.getLocalState(stateKey)
        if (lastDate !== today && hhmm >= normTod) {
          due = true
          markState = () => this.database.setLocalState(stateKey, today)
        }
      } else if (rem.schedule_type === 'weekdays' && normTod) {
        const dow = now.getDay()
        const stateKey = `custom_rem_weekdays_${rem.id}`
        const lastDate = this.database.getLocalState(stateKey)
        if (dow >= 1 && dow <= 5 && lastDate !== today && hhmm >= normTod) {
          due = true
          markState = () => this.database.setLocalState(stateKey, today)
        }
      } else if (rem.schedule_type === 'weekly' && normTod) {
        const targetDow = rem.day_of_week ?? 5
        const stateKey = `custom_rem_weekly_${rem.id}`
        const lastDate = this.database.getLocalState(stateKey)
        if (now.getDay() === targetDow && lastDate !== today && hhmm >= normTod) {
          due = true
          markState = () => this.database.setLocalState(stateKey, today)
        }
      } else if (rem.schedule_type === 'once' && rem.once_date && normTod) {
        const stateKey = `custom_rem_once_${rem.id}`
        const fired = this.database.getLocalState(stateKey)
        if (!fired && (today > rem.once_date || (today === rem.once_date && hhmm >= normTod))) {
          due = true
          markState = () => {
            this.database.setLocalState(stateKey, today)
            this.remindersService.save({ ...rem, enabled: false })
          }
        }
      } else if (rem.schedule_type === 'interval' && rem.interval_minutes && rem.interval_minutes >= 5) {
        const stateKey = `custom_rem_interval_${rem.id}`
        const parsed = Number(this.database.getLocalState(stateKey) || '0')
        const lastTs = Number.isFinite(parsed) ? parsed : 0
        if (now.getTime() - lastTs >= rem.interval_minutes * 60_000) {
          due = lastTs > 0 // don't spam immediately on very first launch
          if (!due) {
            this.database.setLocalState(stateKey, String(now.getTime()))
          } else {
            markState = () => this.database.setLocalState(stateKey, String(now.getTime()))
          }
        }
      }

      if (due) {
        // Defer pure chitchat while user is actively typing in expanded bubble
        const isChitchat =
          rem.id === 'builtin-rem-chitchat' || rem.name.includes('闲聊') || rem.name.includes('问候')
        const isMorning =
          rem.id === 'builtin-rem-morning' || rem.name.includes('晨间') || rem.name.includes('早安')
        const isWeekly =
          rem.id === 'builtin-rem-weekly' || rem.name.includes('每周')
        if (isChitchat && this.bubbleExpanded) {
          continue
        }

        let body = rem.message_template
        if (rem.mode === 'ai') {
          const todayTodos = this.todosService.list('today', { excludePrivate: true }).filter((t) => !t.parent_id)
          const todayEntries = this.journalService.listEntriesByDate(today, { excludePrivate: true })
          const parts: string[] = [
            todayTodos.length > 0
              ? `今日待办与逾期事项：\n${todayTodos
                  .slice(0, 8)
                  .map((t) => `- ${t.title}${t.due_time ? ` (${t.due_time})` : ''}`)
                  .join('\n')}`
              : '今日暂无到期或逾期事项。'
          ]
          if (todayEntries.length > 0) {
            parts.push(
              `今日已写记录：\n${todayEntries
                .slice(0, 5)
                .map((e) => `- ${e.title ? `${e.title}：` : ''}${e.content.replace(/\s+/g, ' ').slice(0, 120)}`)
                .join('\n')}`
            )
          }
          const extraContext = `\n${parts.join('\n')}`
          const generated = await this.aiOrchestrator.generateChitchat(
            `当前触发定时任务「${rem.name}」，要求：${rem.message_template}${extraContext}\n请用你当前的人设语气直接对用户说，1~2 句简短自然，不要复述提示要求。`
          )
          if (this.stopped) return
          if (generated) {
            body = generated
          } else if (isMorning) {
            const todayTodos = this.todosService.list('today').filter((t) => !t.parent_id)
            const lines = todayTodos.slice(0, 5).map((t) => `• ${t.title}${t.due_time ? ` (${t.due_time})` : ''}`)
            body =
              todayTodos.length > 0
                ? `早呀！今天有这些安排：\n${lines.join('\n')}`
                : '早呀！今天没有到期或逾期的待办，按自己的节奏来就好。'
          } else {
            body = this.pickFallbackChitchat(now)
          }
        }
        markState?.()
        const actions: PetBubbleNotification['actions'] = isMorning
          ? [{ id: 'open_todos', label: '查看待办', kind: 'primary' }]
          : isWeekly
            ? [{ id: 'open_journal', label: '去写总结', kind: 'primary' }]
            : []
        this.emitOrHold(
          {
            id: crypto.randomUUID(),
            kind: 'custom',
            title: isChitchat ? '' : rem.name,
            body,
            actions,
            created_at: Date.now()
          },
          inDnd,
          startupBatch
        )
      }
    }

    // 4. Local sedentary & late-night care (pure local idle-time check, zero network/recording)
    if (!isStartup && this.getSystemIdleSeconds) {
      const nowMs = now.getTime()
      const idleSec = this.getSystemIdleSeconds()
      const deltaMs = this.lastCareTickAt > 0 ? Math.min(90_000, Math.max(0, nowMs - this.lastCareTickAt)) : 0
      this.lastCareTickAt = nowMs

      if (idleSec >= 180) {
        this.activeStreakMs = 0
      } else {
        this.activeStreakMs += deltaMs
      }

      if (!inDnd && !this.focusActive && !this.bubbleExpanded) {
        const sedentaryLimitMin = Math.max(15, Math.min(240, settings.care_sedentary_minutes || 60))
        if (settings.care_sedentary_enabled && this.activeStreakMs >= sedentaryLimitMin * 60_000) {
          this.activeStreakMs = 0
          this.onNotify({
            id: crypto.randomUUID(),
            kind: 'chitchat',
            title: '久坐关怀',
            body: `已经连续在电脑前待了 ${sedentaryLimitMin} 分钟啦，起身喝口水、远眺放松一下眼睛吧～`,
            actions: [{ id: 'focus_break_5', label: '休息 5 分钟', kind: 'primary' }],
            created_at: nowMs
          })
        } else if (
          settings.care_late_night_enabled &&
          idleSec < 120 &&
          isTimeInRange(hhmm, '23:30', '04:30') &&
          nowMs - this.lastLateNightCareAt >= 90 * 60_000
        ) {
          this.lastLateNightCareAt = nowMs
          this.onNotify({
            id: crypto.randomUUID(),
            kind: 'chitchat',
            title: '夜深啦',
            body: `已经 ${hhmm} 了还在忙呀，把进度存好早点去休息吧～`,
            actions: [],
            created_at: nowMs
          })
        }
      }
    }

    // Emit merged missed reminders on startup
    if (startupBatch && startupBatch.length > 0 && !inDnd) {
      if (startupBatch.length === 1) {
        this.onNotify(startupBatch[0])
      } else {
        this.onNotify(this.mergeNotifications(startupBatch, '刚错过的提醒'))
      }
    }
  }

  private pickFallbackChitchat(now: Date): string {
    const pool = CHITCHAT_BY_PERIOD[getChitchatPeriod(now)]
    const candidates = pool.filter((line) => line !== this.lastFallbackLine)
    const list = candidates.length > 0 ? candidates : pool
    const picked = list[Math.floor(Math.random() * list.length)]
    this.lastFallbackLine = picked
    return picked
  }

  private mergeNotifications(items: PetBubbleNotification[], title: string): PetBubbleNotification {
    return {
      id: crypto.randomUUID(),
      kind: 'missed_summary',
      title,
      body: items
        .map((i) => {
          const line = i.body.split('\n')[0]
          return i.title ? `• ${i.title}：${line}` : `• ${line}`
        })
        .join('\n'),
      actions: [{ id: 'open_todos', label: '打开主窗口查看', kind: 'primary' }],
      created_at: Date.now()
    }
  }
}
