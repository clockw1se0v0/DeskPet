import crypto from 'node:crypto'
import type { AppDatabase } from '../db'
import type {
  DayMaterials,
  JournalEntry,
  JournalType,
  MonthCalendarSummary,
  Note,
  Todo
} from '@shared/types'
import type { SaveEntryInput, SaveEntryResult } from '@shared/ipc-contract'
import { addDays, formatLocalDate } from '@shared/date'

interface JournalTypeRow {
  id: string
  name: string
  color: string
  template: string
  default_private: number
  remind_time: string | null
  archived: number
  sort_order: number
  created_at: number
  updated_at: number
  deleted_at: number | null
}

interface JournalEntryRow {
  id: string
  type_id: string
  date: string
  title: string
  content: string
  is_private: number
  created_at: number
  updated_at: number
  deleted_at: number | null
}

function mapType(r: JournalTypeRow): JournalType {
  return {
    ...r,
    default_private: Boolean(r.default_private),
    archived: Boolean(r.archived)
  }
}

function mapEntry(r: JournalEntryRow): JournalEntry {
  return {
    ...r,
    is_private: Boolean(r.is_private)
  }
}

export class JournalService {
  constructor(
    private readonly database: AppDatabase,
    private readonly onChanged?: (scope: 'journal', entityId?: string, updatedAt?: number) => void
  ) {}

  public listTypes(includeArchived = false): JournalType[] {
    const sql = includeArchived
      ? 'SELECT * FROM journal_types WHERE deleted_at IS NULL ORDER BY sort_order ASC, created_at ASC'
      : 'SELECT * FROM journal_types WHERE deleted_at IS NULL AND archived = 0 ORDER BY sort_order ASC, created_at ASC'
    const rows = this.database.db.prepare(sql).all() as unknown as JournalTypeRow[]
    return rows.map(mapType)
  }

  public getTypeById(id: string): JournalType | null {
    const row = this.database.db
      .prepare('SELECT * FROM journal_types WHERE id = ? AND deleted_at IS NULL')
      .get(id) as unknown as JournalTypeRow | undefined
    return row ? mapType(row) : null
  }

  public saveType(input: Partial<JournalType> & { name: string }): JournalType {
    const now = Date.now()
    if (input.id) {
      const existing = this.getTypeById(input.id)
      if (!existing) throw new Error('Journal type not found')
      const updated: JournalType = {
        ...existing,
        name: input.name.trim(),
        color: input.color ?? existing.color,
        template: input.template ?? existing.template,
        default_private: input.default_private ?? existing.default_private,
        remind_time: input.remind_time !== undefined ? input.remind_time : existing.remind_time,
        archived: input.archived ?? existing.archived,
        sort_order: input.sort_order ?? existing.sort_order,
        updated_at: now
      }
      this.database.db
        .prepare(
          `UPDATE journal_types
           SET name = ?, color = ?, template = ?, default_private = ?, remind_time = ?, archived = ?, sort_order = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(
          updated.name,
          updated.color,
          updated.template,
          updated.default_private ? 1 : 0,
          updated.remind_time,
          updated.archived ? 1 : 0,
          updated.sort_order,
          now,
          updated.id
        )
      this.onChanged?.('journal', updated.id, now)
      return updated
    }

    const id = crypto.randomUUID()
    const maxOrder = (
      this.database.db
        .prepare('SELECT COALESCE(MAX(sort_order), -1) as m FROM journal_types WHERE deleted_at IS NULL')
        .get() as { m: number }
    ).m
    const created: JournalType = {
      id,
      name: input.name.trim(),
      color: input.color ?? '#0071E3',
      template: input.template ?? '',
      default_private: Boolean(input.default_private),
      remind_time: input.remind_time ?? null,
      archived: false,
      sort_order: input.sort_order ?? maxOrder + 1,
      created_at: now,
      updated_at: now,
      deleted_at: null
    }
    this.database.db
      .prepare(
        `INSERT INTO journal_types
          (id, name, color, template, default_private, remind_time, archived, sort_order, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, NULL)`
      )
      .run(
        created.id,
        created.name,
        created.color,
        created.template,
        created.default_private ? 1 : 0,
        created.remind_time,
        created.sort_order,
        now,
        now
      )
    this.onChanged?.('journal', created.id, now)
    return created
  }

  public archiveType(id: string, archived: boolean): void {
    if (archived) {
      const activeCount = this.listTypes(false).filter((t) => t.id !== id).length
      if (activeCount === 0) {
        throw new Error('至少需要保留一个启用的记录分类')
      }
    }
    const now = Date.now()
    this.database.db
      .prepare('UPDATE journal_types SET archived = ?, updated_at = ? WHERE id = ?')
      .run(archived ? 1 : 0, now, id)
    this.onChanged?.('journal', id, now)
  }

  public deleteType(id: string): void {
    const existing = this.getTypeById(id)
    if (!existing) return
    const activeCount = this.listTypes(false).filter((t) => t.id !== id).length
    if (!existing.archived && activeCount === 0) {
      throw new Error('至少需要保留一个启用的记录分类')
    }
    const now = Date.now()
    this.database.db
      .prepare('UPDATE journal_types SET deleted_at = ?, updated_at = ? WHERE id = ?')
      .run(now, now, id)
    this.onChanged?.('journal', id, now)
  }

  public getEntryById(id: string, options?: { excludePrivate?: boolean }): JournalEntry | null {
    const sql = options?.excludePrivate
      ? 'SELECT * FROM journal_entries WHERE id = ? AND deleted_at IS NULL AND is_private = 0'
      : 'SELECT * FROM journal_entries WHERE id = ? AND deleted_at IS NULL'
    const row = this.database.db.prepare(sql).get(id) as unknown as JournalEntryRow | undefined
    return row ? mapEntry(row) : null
  }

  public listEntriesByDate(date: string, options?: { excludePrivate?: boolean }): JournalEntry[] {
    const sql = options?.excludePrivate
      ? 'SELECT * FROM journal_entries WHERE date = ? AND deleted_at IS NULL AND is_private = 0 ORDER BY created_at ASC'
      : 'SELECT * FROM journal_entries WHERE date = ? AND deleted_at IS NULL ORDER BY created_at ASC'
    const rows = this.database.db.prepare(sql).all(date) as unknown as JournalEntryRow[]
    return rows.map(mapEntry)
  }

  public listEntriesByRange(options: {
    startDate?: string
    endDate?: string
    typeId?: string
    excludePrivate?: boolean
    limit?: number
    offset?: number
  }): { entries: JournalEntry[]; total: number; skippedPrivate: number } {
    const conditions = ['deleted_at IS NULL']
    const params: Array<string | number> = []

    if (options.startDate) {
      conditions.push('date >= ?')
      params.push(options.startDate)
    }
    if (options.endDate) {
      conditions.push('date <= ?')
      params.push(options.endDate)
    }
    if (options.typeId) {
      conditions.push('type_id = ?')
      params.push(options.typeId)
    }

    const baseWhere = conditions.join(' AND ')
    let skippedPrivate = 0
    if (options.excludePrivate) {
      const privRow = this.database.db
        .prepare(`SELECT COUNT(*) as c FROM journal_entries WHERE ${baseWhere} AND is_private = 1`)
        .get(...params) as { c: number }
      skippedPrivate = privRow.c
      conditions.push('is_private = 0')
    }

    const finalWhere = conditions.join(' AND ')
    const totalRow = this.database.db
      .prepare(`SELECT COUNT(*) as c FROM journal_entries WHERE ${finalWhere}`)
      .get(...params) as { c: number }

    const limit = options.limit ?? 30
    const offset = options.offset ?? 0
    const rows = this.database.db
      .prepare(
        `SELECT * FROM journal_entries WHERE ${finalWhere} ORDER BY date DESC, created_at DESC LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as unknown as JournalEntryRow[]

    return {
      entries: rows.map(mapEntry),
      total: totalRow.c,
      skippedPrivate
    }
  }

  public saveEntry(input: SaveEntryInput): SaveEntryResult {
    const now = Date.now()
    if (input.id) {
      const existing = this.getEntryById(input.id)
      if (!existing) throw new Error('Journal entry not found')
      if (
        input.expected_updated_at !== undefined &&
        existing.updated_at !== input.expected_updated_at
      ) {
        return {
          entry: existing,
          conflict: true,
          serverEntry: existing
        }
      }
      const updated: JournalEntry = {
        ...existing,
        type_id: input.type_id,
        date: input.date,
        title: input.title,
        content: input.content,
        is_private: input.is_private,
        updated_at: now
      }
      this.database.db
        .prepare(
          `UPDATE journal_entries
           SET type_id = ?, date = ?, title = ?, content = ?, is_private = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(
          updated.type_id,
          updated.date,
          updated.title,
          updated.content,
          updated.is_private ? 1 : 0,
          now,
          updated.id
        )
      this.onChanged?.('journal', updated.id, now)
      return { entry: updated }
    }

    const id = crypto.randomUUID()
    const created: JournalEntry = {
      id,
      type_id: input.type_id,
      date: input.date,
      title: input.title,
      content: input.content,
      is_private: input.is_private,
      created_at: now,
      updated_at: now,
      deleted_at: null
    }
    this.database.db
      .prepare(
        `INSERT INTO journal_entries
          (id, type_id, date, title, content, is_private, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`
      )
      .run(
        created.id,
        created.type_id,
        created.date,
        created.title,
        created.content,
        created.is_private ? 1 : 0,
        now,
        now
      )
    this.onChanged?.('journal', created.id, now)
    return { entry: created }
  }

  public deleteEntry(id: string): void {
    const now = Date.now()
    this.database.db
      .prepare('UPDATE journal_entries SET deleted_at = ?, updated_at = ? WHERE id = ?')
      .run(now, now, id)
    this.onChanged?.('journal', id, now)
  }

  public getMonthSummary(year: number, month: number): MonthCalendarSummary {
    const mm = String(month).padStart(2, '0')
    const startDate = `${year}-${mm}-01`
    const lastDay = new Date(year, month, 0).getDate()
    const endDate = `${year}-${mm}-${String(lastDay).padStart(2, '0')}`

    const types = this.listTypes(true)
    const colorByType = new Map(types.map((t) => [t.id, t.color]))

    const entryRows = this.database.db
      .prepare(
        `SELECT date, type_id FROM journal_entries
         WHERE deleted_at IS NULL AND date >= ? AND date <= ?`
      )
      .all(startDate, endDate) as Array<{ date: string; type_id: string }>

    const todoRows = this.database.db
      .prepare(
        `SELECT due_date, COUNT(*) as c FROM todos
         WHERE deleted_at IS NULL AND status = 'pending' AND due_date >= ? AND due_date <= ?
         GROUP BY due_date`
      )
      .all(startDate, endDate) as Array<{ due_date: string; c: number }>

    const days: MonthCalendarSummary['days'] = {}
    const typeDaySets = new Map<string, Set<string>>()
    const activeDaySet = new Set<string>()

    for (const row of entryRows) {
      activeDaySet.add(row.date)
      if (!typeDaySets.has(row.type_id)) typeDaySets.set(row.type_id, new Set())
      typeDaySets.get(row.type_id)!.add(row.date)

      if (!days[row.date]) {
        days[row.date] = { entryTypeColors: [], entryCount: 0, dueTodoCount: 0 }
      }
      days[row.date].entryCount += 1
      const color = colorByType.get(row.type_id) ?? '#0071E3'
      if (!days[row.date].entryTypeColors.includes(color)) {
        days[row.date].entryTypeColors.push(color)
      }
    }

    for (const row of todoRows) {
      if (!days[row.due_date]) {
        days[row.due_date] = { entryTypeColors: [], entryCount: 0, dueTodoCount: 0 }
      }
      days[row.due_date].dueTodoCount = row.c
    }

    const typeDayCounts: Record<string, number> = {}
    for (const [typeId, set] of typeDaySets.entries()) {
      typeDayCounts[typeId] = set.size
    }

    // Calculate current streak up to today (or yesterday if today has no entry yet)
    const allDates = new Set(
      (
        this.database.db
          .prepare('SELECT DISTINCT date FROM journal_entries WHERE deleted_at IS NULL')
          .all() as Array<{ date: string }>
      ).map((r) => r.date)
    )
    let streak = 0
    let cursor = formatLocalDate(new Date())
    if (!allDates.has(cursor)) {
      cursor = addDays(cursor, -1)
    }
    while (allDates.has(cursor)) {
      streak += 1
      cursor = addDays(cursor, -1)
    }

    return {
      year,
      month,
      days,
      typeDayCounts,
      totalActiveDays: activeDaySet.size,
      currentStreak: streak
    }
  }

  public getDayMaterials(date: string, options?: { excludePrivate?: boolean }): DayMaterials {
    const startTs = new Date(`${date}T00:00:00`).getTime()
    const endTs = new Date(`${date}T23:59:59.999`).getTime()

    const notePriv = options?.excludePrivate ? 'AND is_private = 0' : ''
    const rawNotes = this.database.db
      .prepare(
        `SELECT * FROM notes
         WHERE deleted_at IS NULL ${notePriv} AND created_at >= ? AND created_at <= ?
         ORDER BY created_at ASC`
      )
      .all(startTs, endTs) as Array<Record<string, unknown>>

    const notes: Note[] = rawNotes.map((r) => ({
      id: r.id as string,
      content: r.content as string,
      tags: JSON.parse((r.tags as string) || '[]'),
      pinned: Boolean(r.pinned),
      is_private: Boolean(r.is_private),
      created_at: r.created_at as number,
      updated_at: r.updated_at as number,
      deleted_at: (r.deleted_at as number | null) ?? null
    }))

    const todoPriv = options?.excludePrivate ? 'AND is_private = 0' : ''
    const rawCompleted = this.database.db
      .prepare(
        `SELECT * FROM todos
         WHERE deleted_at IS NULL ${todoPriv} AND status = 'completed' AND completed_at >= ? AND completed_at <= ?
         ORDER BY completed_at ASC`
      )
      .all(startTs, endTs) as Array<Record<string, unknown>>

    const rawDuePending = this.database.db
      .prepare(
        `SELECT * FROM todos
         WHERE deleted_at IS NULL ${todoPriv} AND status = 'pending' AND due_date = ?
         ORDER BY due_time ASC, created_at ASC`
      )
      .all(date) as Array<Record<string, unknown>>

    const mapRawTodo = (r: Record<string, unknown>): Todo => ({
      id: r.id as string,
      title: r.title as string,
      detail: r.detail as string,
      priority: r.priority as Todo['priority'],
      status: r.status as Todo['status'],
      due_date: (r.due_date as string | null) ?? null,
      due_time: (r.due_time as string | null) ?? null,
      completed_at: (r.completed_at as number | null) ?? null,
      parent_id: (r.parent_id as string | null) ?? null,
      repeat_rule: r.repeat_rule ? JSON.parse(r.repeat_rule as string) : null,
      source_note_id: (r.source_note_id as string | null) ?? null,
      is_private: Boolean(r.is_private),
      sort_order: r.sort_order as number,
      created_at: r.created_at as number,
      updated_at: r.updated_at as number,
      deleted_at: (r.deleted_at as number | null) ?? null
    })

    return {
      date,
      notes,
      completedTodos: rawCompleted.map(mapRawTodo),
      duePendingTodos: rawDuePending.map(mapRawTodo)
    }
  }

  public buildExportMarkdown(options: {
    entryId?: string
    startDate?: string
    endDate?: string
    typeId?: string
  }): string {
    const types = new Map(this.listTypes(true).map((t) => [t.id, t]))
    let entries: JournalEntry[] = []
    if (options.entryId) {
      const one = this.getEntryById(options.entryId)
      if (one) entries = [one]
    } else {
      entries = this.listEntriesByRange({
        startDate: options.startDate,
        endDate: options.endDate,
        typeId: options.typeId,
        limit: 1000
      }).entries.reverse()
    }

    return entries
      .map((entry) => {
        const typeName = types.get(entry.type_id)?.name ?? '记录'
        const header = entry.title
          ? `# ${entry.date} · ${typeName} · ${entry.title}`
          : `# ${entry.date} · ${typeName}`
        return `${header}\n\n${entry.content.trim()}`
      })
      .join('\n\n---\n\n')
  }
}
