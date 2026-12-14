import crypto from 'node:crypto'
import type { AppDatabase } from '../db'
import type { CustomReminder } from '@shared/types'

interface ReminderRow {
  id: string
  name: string
  enabled: number
  schedule_type: 'daily' | 'weekdays' | 'weekly' | 'once' | 'interval'
  day_of_week: number | null
  once_date?: string | null
  time_of_day: string | null
  interval_minutes: number | null
  mode: 'static' | 'ai'
  include_context?: number
  message_template: string
  created_at: number
  updated_at: number
  deleted_at: number | null
}

export function normalizeHHMM(raw: string | null | undefined, fallback: string | null = null): string | null {
  if (!raw) return fallback
  const m = raw.trim().match(/^(\d{1,2}):(\d{1,2})$/)
  if (!m) return fallback
  const h = Number(m[1])
  const min = Number(m[2])
  if (!Number.isFinite(h) || !Number.isFinite(min) || h < 0 || h > 23 || min < 0 || min > 59) {
    return fallback
  }
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`
}

function mapReminder(r: ReminderRow): CustomReminder {
  return {
    ...r,
    day_of_week: r.day_of_week ?? null,
    once_date: r.once_date ?? null,
    include_context: Boolean(r.include_context),
    enabled: Boolean(r.enabled)
  }
}

export class RemindersService {
  constructor(
    private readonly database: AppDatabase,
    private readonly onChanged?: (scope: 'reminders', entityId?: string) => void
  ) {}

  public list(): CustomReminder[] {
    const rows = this.database.db
      .prepare('SELECT * FROM custom_reminders WHERE deleted_at IS NULL ORDER BY created_at ASC')
      .all() as unknown as ReminderRow[]
    return rows.map(mapReminder)
  }

  public getById(id: string): CustomReminder | null {
    const row = this.database.db
      .prepare('SELECT * FROM custom_reminders WHERE id = ? AND deleted_at IS NULL')
      .get(id) as unknown as ReminderRow | undefined
    return row ? mapReminder(row) : null
  }

  public seedDefault(input: {
    id: string
    name: string
    enabled: boolean
    schedule_type: 'daily' | 'weekly' | 'interval'
    day_of_week?: number | null
    time_of_day?: string | null
    interval_minutes?: number | null
    mode: 'static' | 'ai'
    message_template: string
  }): void {
    const now = Date.now()
    this.database.db
      .prepare(
        `INSERT OR IGNORE INTO custom_reminders
          (id, name, enabled, schedule_type, day_of_week, time_of_day, interval_minutes, mode, message_template, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL)`
      )
      .run(
        input.id,
        input.name,
        input.enabled ? 1 : 0,
        input.schedule_type,
        input.day_of_week ?? null,
        normalizeHHMM(input.time_of_day, null),
        input.interval_minutes ?? null,
        input.mode,
        input.message_template,
        now
      )
  }

  /**
   * Refresh wording of default seeded reminders only if the user has never edited them (updated_at = 0).
   */
  public syncUnmodifiedDefault(id: string, name: string, messageTemplate: string): void {
    this.database.db
      .prepare(
        `UPDATE custom_reminders
         SET name = ?, message_template = ?
         WHERE id = ? AND updated_at = 0 AND deleted_at IS NULL`
      )
      .run(name, messageTemplate, id)
  }

  public save(input: Partial<CustomReminder> & { name: string }): CustomReminder {
    const now = Date.now()
    if (input.id) {
      const existing = this.getById(input.id)
      if (!existing) throw new Error('Custom reminder not found')
      const nextSchedule = input.schedule_type ?? existing.schedule_type
      const rawInterval =
        input.interval_minutes !== undefined ? input.interval_minutes : existing.interval_minutes
      const normalizedInterval =
        nextSchedule === 'interval'
          ? Math.max(5, Math.min(720, Math.round(Number(rawInterval) || 60)))
          : null
      const normalizedTime =
        nextSchedule === 'daily' ||
        nextSchedule === 'weekdays' ||
        nextSchedule === 'weekly' ||
        nextSchedule === 'once'
          ? normalizeHHMM(
              input.time_of_day !== undefined ? input.time_of_day : existing.time_of_day,
              '12:00'
            )
          : null
      const normalizedDow =
        nextSchedule === 'weekly'
          ? Math.max(0, Math.min(6, Math.round(Number(input.day_of_week ?? existing.day_of_week ?? 5))))
          : null
      const normalizedOnceDate =
        nextSchedule === 'once'
          ? (input.once_date !== undefined ? input.once_date : existing.once_date) || null
          : null

      const updated: CustomReminder = {
        ...existing,
        name: input.name.trim(),
        enabled: input.enabled ?? existing.enabled,
        schedule_type: nextSchedule,
        day_of_week: normalizedDow,
        once_date: normalizedOnceDate,
        time_of_day: normalizedTime,
        interval_minutes: normalizedInterval,
        mode: input.mode ?? existing.mode,
        include_context:
          input.include_context !== undefined ? Boolean(input.include_context) : existing.include_context,
        message_template: input.message_template ?? existing.message_template,
        updated_at: now
      }
      this.database.db
        .prepare(
          `UPDATE custom_reminders
           SET name = ?, enabled = ?, schedule_type = ?, day_of_week = ?, once_date = ?, time_of_day = ?, interval_minutes = ?, mode = ?, include_context = ?, message_template = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(
          updated.name,
          updated.enabled ? 1 : 0,
          updated.schedule_type,
          updated.day_of_week,
          updated.once_date,
          updated.time_of_day,
          updated.interval_minutes,
          updated.mode,
          updated.include_context ? 1 : 0,
          updated.message_template,
          now,
          updated.id
        )
      this.onChanged?.('reminders', updated.id)
      return updated
    }

    const id = crypto.randomUUID()
    const scheduleType = input.schedule_type ?? 'daily'
    const created: CustomReminder = {
      id,
      name: input.name.trim(),
      enabled: input.enabled ?? true,
      schedule_type: scheduleType,
      day_of_week:
        scheduleType === 'weekly'
          ? Math.max(0, Math.min(6, Math.round(Number(input.day_of_week ?? 5))))
          : null,
      once_date: scheduleType === 'once' ? input.once_date || null : null,
      time_of_day:
        scheduleType === 'daily' ||
        scheduleType === 'weekdays' ||
        scheduleType === 'weekly' ||
        scheduleType === 'once'
          ? normalizeHHMM(input.time_of_day, '12:00')
          : null,
      interval_minutes:
        scheduleType === 'interval'
          ? Math.max(5, Math.min(720, Math.round(Number(input.interval_minutes) || 60)))
          : null,
      mode: input.mode ?? 'static',
      include_context: Boolean(input.include_context),
      message_template: input.message_template ?? '休息一下，喝口水吧！',
      created_at: now,
      updated_at: now,
      deleted_at: null
    }
    this.database.db
      .prepare(
        `INSERT INTO custom_reminders
          (id, name, enabled, schedule_type, day_of_week, once_date, time_of_day, interval_minutes, mode, include_context, message_template, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
      )
      .run(
        created.id,
        created.name,
        created.enabled ? 1 : 0,
        created.schedule_type,
        created.day_of_week,
        created.once_date,
        created.time_of_day,
        created.interval_minutes,
        created.mode,
        created.include_context ? 1 : 0,
        created.message_template,
        now,
        now
      )
    this.onChanged?.('reminders', created.id)
    return created
  }

  public delete(id: string): void {
    const now = Date.now()
    this.database.db
      .prepare('UPDATE custom_reminders SET deleted_at = ?, updated_at = ? WHERE id = ?')
      .run(now, now, id)
    this.onChanged?.('reminders', id)
  }
}
