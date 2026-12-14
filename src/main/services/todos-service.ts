import crypto from 'node:crypto'
import type { AppDatabase } from '../db'
import type { RepeatRule, Todo } from '@shared/types'
import type { CompleteTodoResult, CreateTodoInput, UpdateTodoInput } from '@shared/ipc-contract'
import { computeNextDueDate, formatLocalDate, formatLocalTime } from '@shared/date'

interface TodoRow {
  id: string
  title: string
  detail: string
  priority: Todo['priority']
  status: Todo['status']
  due_date: string | null
  due_time: string | null
  completed_at: number | null
  parent_id: string | null
  repeat_rule: string | null
  source_note_id: string | null
  is_private: number
  sort_order: number
  created_at: number
  updated_at: number
  deleted_at: number | null
}

function safeParseRepeatRule(raw: string | null): RepeatRule | null {
  if (!raw) return null
  try {
    return JSON.parse(raw) as RepeatRule
  } catch {
    return null
  }
}

function mapTodo(r: TodoRow): Todo {
  return {
    ...r,
    repeat_rule: safeParseRepeatRule(r.repeat_rule),
    is_private: Boolean(r.is_private)
  }
}

export class TodosService {
  constructor(
    private readonly database: AppDatabase,
    private readonly onChanged?: (scope: 'todos', entityId?: string, updatedAt?: number) => void
  ) {}

  public getById(id: string, options?: { excludePrivate?: boolean }): Todo | null {
    const sql = options?.excludePrivate
      ? 'SELECT * FROM todos WHERE id = ? AND deleted_at IS NULL AND is_private = 0'
      : 'SELECT * FROM todos WHERE id = ? AND deleted_at IS NULL'
    const row = this.database.db.prepare(sql).get(id) as unknown as TodoRow | undefined
    return row ? mapTodo(row) : null
  }

  public list(
    view: 'today' | 'upcoming' | 'inbox' | 'completed' | 'all',
    options?: { excludePrivate?: boolean }
  ): Todo[] {
    const today = formatLocalDate(new Date())
    const priv = options?.excludePrivate ? 'AND is_private = 0' : ''

    if (view === 'today') {
      const rows = this.database.db
        .prepare(
          `SELECT * FROM todos
           WHERE deleted_at IS NULL ${priv}
             AND (
               (parent_id IS NULL AND status = 'pending' AND due_date IS NOT NULL AND due_date <= ?)
               OR parent_id IN (
                 SELECT id FROM todos WHERE deleted_at IS NULL ${priv} AND status = 'pending' AND due_date IS NOT NULL AND due_date <= ?
               )
             )
           ORDER BY due_date ASC, due_time ASC, sort_order ASC, created_at ASC`
        )
        .all(today, today) as unknown as TodoRow[]
      return rows.map(mapTodo)
    }

    if (view === 'upcoming') {
      const rows = this.database.db
        .prepare(
          `SELECT * FROM todos
           WHERE deleted_at IS NULL ${priv}
             AND (
               (parent_id IS NULL AND status = 'pending' AND due_date IS NOT NULL AND due_date > ?)
               OR parent_id IN (
                 SELECT id FROM todos WHERE deleted_at IS NULL ${priv} AND status = 'pending' AND due_date IS NOT NULL AND due_date > ?
               )
             )
           ORDER BY due_date ASC, due_time ASC, sort_order ASC`
        )
        .all(today, today) as unknown as TodoRow[]
      return rows.map(mapTodo)
    }

    if (view === 'inbox') {
      const rows = this.database.db
        .prepare(
          `SELECT * FROM todos
           WHERE deleted_at IS NULL ${priv}
             AND (
               (parent_id IS NULL AND status = 'pending' AND due_date IS NULL)
               OR parent_id IN (
                 SELECT id FROM todos WHERE deleted_at IS NULL ${priv} AND status = 'pending' AND due_date IS NULL
               )
             )
           ORDER BY sort_order ASC, created_at DESC`
        )
        .all() as unknown as TodoRow[]
      return rows.map(mapTodo)
    }

    if (view === 'completed') {
      const rows = this.database.db
        .prepare(
          `SELECT * FROM todos
           WHERE deleted_at IS NULL ${priv} AND status = 'completed'
           ORDER BY completed_at DESC LIMIT 200`
        )
        .all() as unknown as TodoRow[]
      return rows.map(mapTodo)
    }

    const rows = this.database.db
      .prepare(
        `SELECT * FROM todos WHERE deleted_at IS NULL ${priv} ORDER BY status ASC, due_date ASC, created_at DESC`
      )
      .all() as unknown as TodoRow[]
    return rows.map(mapTodo)
  }

  public listByFilter(options: {
    status?: 'pending' | 'completed'
    startDate?: string
    endDate?: string
    excludePrivate?: boolean
    limit?: number
    offset?: number
  }): { todos: Todo[]; total: number; skippedPrivate: number } {
    const conditions = ['deleted_at IS NULL']
    const params: Array<string | number> = []

    if (options.status) {
      conditions.push('status = ?')
      params.push(options.status)
    }
    if (options.startDate) {
      conditions.push('due_date >= ?')
      params.push(options.startDate)
    }
    if (options.endDate) {
      conditions.push('due_date <= ?')
      params.push(options.endDate)
    }

    const baseWhere = conditions.join(' AND ')
    let skippedPrivate = 0
    if (options.excludePrivate) {
      const priv = this.database.db
        .prepare(`SELECT COUNT(*) as c FROM todos WHERE ${baseWhere} AND is_private = 1`)
        .get(...params) as { c: number }
      skippedPrivate = priv.c
      conditions.push('is_private = 0')
    }

    const finalWhere = conditions.join(' AND ')
    const total = (
      this.database.db
        .prepare(`SELECT COUNT(*) as c FROM todos WHERE ${finalWhere}`)
        .get(...params) as { c: number }
    ).c

    const limit = options.limit ?? 30
    const offset = options.offset ?? 0
    const rows = this.database.db
      .prepare(
        `SELECT * FROM todos WHERE ${finalWhere} ORDER BY due_date ASC, due_time ASC, created_at DESC LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as unknown as TodoRow[]

    return {
      todos: rows.map(mapTodo),
      total,
      skippedPrivate
    }
  }

  public create(input: CreateTodoInput): Todo {
    if (input.parent_id) {
      const parent = this.getById(input.parent_id)
      if (!parent) throw new Error('Parent todo not found')
      if (parent.parent_id) throw new Error('Only one level of subtasks is supported')
    }

    const now = Date.now()
    const id = crypto.randomUUID()
    const todo: Todo = {
      id,
      title: input.title.trim(),
      detail: input.detail ?? '',
      priority: input.priority ?? 'none',
      status: 'pending',
      due_date: input.due_date ?? null,
      due_time: input.due_time ?? null,
      completed_at: null,
      parent_id: input.parent_id ?? null,
      repeat_rule: input.repeat_rule ?? null,
      source_note_id: input.source_note_id ?? null,
      is_private: Boolean(input.is_private),
      sort_order: 0,
      created_at: now,
      updated_at: now,
      deleted_at: null
    }

    this.database.db
      .prepare(
        `INSERT INTO todos
          (id, title, detail, priority, status, due_date, due_time, completed_at, parent_id, repeat_rule, source_note_id, is_private, sort_order, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, 0, ?, ?, NULL)`
      )
      .run(
        todo.id,
        todo.title,
        todo.detail,
        todo.priority,
        todo.status,
        todo.due_date,
        todo.due_time,
        todo.parent_id,
        todo.repeat_rule ? JSON.stringify(todo.repeat_rule) : null,
        todo.source_note_id,
        todo.is_private ? 1 : 0,
        now,
        now
      )
    this.onChanged?.('todos', todo.id, now)
    return todo
  }

  public update(input: UpdateTodoInput): Todo {
    const existing = this.getById(input.id)
    if (!existing) throw new Error('Todo not found')
    const now = Date.now()
    const nextStatus = input.status ?? existing.status
    const nextCompletedAt =
      nextStatus === 'completed'
        ? existing.completed_at ?? now
        : null

    const updated: Todo = {
      ...existing,
      title: input.title !== undefined ? input.title.trim() : existing.title,
      detail: input.detail !== undefined ? input.detail : existing.detail,
      priority: input.priority ?? existing.priority,
      status: nextStatus,
      due_date: input.due_date !== undefined ? input.due_date : existing.due_date,
      due_time: input.due_time !== undefined ? input.due_time : existing.due_time,
      completed_at: nextCompletedAt,
      repeat_rule: input.repeat_rule !== undefined ? input.repeat_rule : existing.repeat_rule,
      is_private: input.is_private !== undefined ? input.is_private : existing.is_private,
      sort_order: input.sort_order ?? existing.sort_order,
      updated_at: now
    }

    this.database.db
      .prepare(
        `UPDATE todos
         SET title = ?, detail = ?, priority = ?, status = ?, due_date = ?, due_time = ?, completed_at = ?, repeat_rule = ?, is_private = ?, sort_order = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        updated.title,
        updated.detail,
        updated.priority,
        updated.status,
        updated.due_date,
        updated.due_time,
        updated.completed_at,
        updated.repeat_rule ? JSON.stringify(updated.repeat_rule) : null,
        updated.is_private ? 1 : 0,
        updated.sort_order,
        now,
        updated.id
      )
    this.onChanged?.('todos', updated.id, now)
    return updated
  }

  public complete(id: string, completed: boolean): CompleteTodoResult {
    const existing = this.getById(id)
    if (!existing) throw new Error('Todo not found')

    const now = Date.now()
    const result: CompleteTodoResult = {
      todo: existing
    }

    this.database.transaction(() => {
      const updated = this.update({
        id,
        status: completed ? 'completed' : 'pending'
      })
      result.todo = updated

      // Generate next recurring todo when completing a recurring parent task (guard against uncheck/re-check duplicates)
      if (completed && existing.status !== 'completed' && existing.repeat_rule && !existing.parent_id) {
        const baseDate = existing.due_date ?? formatLocalDate(new Date())
        const nextDueDate = computeNextDueDate(baseDate, existing.repeat_rule)
        const alreadyExists = this.database.db
          .prepare(
            `SELECT id FROM todos
             WHERE parent_id IS NULL AND deleted_at IS NULL AND status = 'pending'
               AND title = ? AND due_date = ? AND repeat_rule = ?
             LIMIT 1`
          )
          .get(existing.title, nextDueDate, JSON.stringify(existing.repeat_rule)) as
          | { id: string }
          | undefined

        if (!alreadyExists) {
          const nextTodo = this.create({
            title: existing.title,
            detail: existing.detail,
            priority: existing.priority,
            due_date: nextDueDate,
            due_time: existing.due_time,
            repeat_rule: existing.repeat_rule,
            is_private: existing.is_private
          })

          // Clone subtasks reset to pending
          const subtasks = this.database.db
            .prepare('SELECT * FROM todos WHERE parent_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC, created_at ASC')
            .all(existing.id) as unknown as TodoRow[]
          for (const sub of subtasks) {
            this.create({
              title: sub.title,
              detail: sub.detail,
              priority: sub.priority,
              parent_id: nextTodo.id,
              is_private: Boolean(sub.is_private)
            })
          }
          result.nextRecurringTodo = nextTodo
        }
      }

      // Check if all subtasks of parent are now completed (prompt user, do not auto-complete)
      if (completed && existing.parent_id) {
        const parent = this.getById(existing.parent_id)
        if (parent && parent.status === 'pending') {
          const remaining = (
            this.database.db
              .prepare(
                "SELECT COUNT(*) as c FROM todos WHERE parent_id = ? AND deleted_at IS NULL AND status = 'pending'"
              )
              .get(parent.id) as { c: number }
          ).c
          if (remaining === 0) {
            result.allSubtasksCompletedParentId = parent.id
          }
        }
      }
    })

    this.onChanged?.('todos', id, now)
    return result
  }

  public snooze(id: string, minutes: number): Todo {
    const existing = this.getById(id)
    if (!existing) throw new Error('Todo not found')
    const base =
      existing.due_date && existing.due_time
        ? new Date(`${existing.due_date}T${existing.due_time}:00`)
        : new Date()
    const target = new Date(Math.max(base.getTime(), Date.now()) + minutes * 60 * 1000)
    return this.update({
      id,
      due_date: formatLocalDate(target),
      due_time: formatLocalTime(target)
    })
  }

  public delete(id: string): void {
    const now = Date.now()
    this.database.transaction(() => {
      this.database.db
        .prepare('UPDATE todos SET deleted_at = ?, updated_at = ? WHERE id = ? OR parent_id = ?')
        .run(now, now, id, id)
    })
    this.onChanged?.('todos', id, now)
  }
}
