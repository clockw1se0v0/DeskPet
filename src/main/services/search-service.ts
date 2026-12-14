import type { AppDatabase } from '../db'
import type { JournalEntry, Note, SearchResult, Todo } from '@shared/types'

export class SearchService {
  constructor(private readonly database: AppDatabase) {}

  public query(
    keyword: string,
    options?: { excludePrivate?: boolean; limit?: number }
  ): SearchResult & { skippedPrivate: number } {
    const clean = keyword.trim()
    if (!clean) {
      return { entries: [], notes: [], todos: [], skippedPrivate: 0 }
    }
    const pattern = `%${clean}%`
    const limit = options?.limit ?? 30
    const privFilter = options?.excludePrivate ? 'AND is_private = 0' : ''

    let skippedPrivate = 0
    if (options?.excludePrivate) {
      const ePriv = (
        this.database.db
          .prepare(
            'SELECT COUNT(*) as c FROM journal_entries WHERE deleted_at IS NULL AND is_private = 1 AND (title LIKE ? OR content LIKE ?)'
          )
          .get(pattern, pattern) as { c: number }
      ).c
      const nPriv = (
        this.database.db
          .prepare(
            'SELECT COUNT(*) as c FROM notes WHERE deleted_at IS NULL AND is_private = 1 AND content LIKE ?'
          )
          .get(pattern) as { c: number }
      ).c
      const tPriv = (
        this.database.db
          .prepare(
            'SELECT COUNT(*) as c FROM todos WHERE deleted_at IS NULL AND is_private = 1 AND (title LIKE ? OR detail LIKE ?)'
          )
          .get(pattern, pattern) as { c: number }
      ).c
      skippedPrivate = ePriv + nPriv + tPriv
    }

    const entryRows = this.database.db
      .prepare(
        `SELECT e.*, t.name as type_name, t.color as type_color
         FROM journal_entries e
         LEFT JOIN journal_types t ON t.id = e.type_id
         WHERE e.deleted_at IS NULL ${privFilter.replace('is_private', 'e.is_private')}
           AND (e.title LIKE ? OR e.content LIKE ?)
         ORDER BY e.date DESC, e.updated_at DESC
         LIMIT ?`
      )
      .all(pattern, pattern, limit) as Array<Record<string, unknown>>

    const entries: SearchResult['entries'] = entryRows.map((r) => ({
      id: r.id as string,
      type_id: r.type_id as string,
      date: r.date as string,
      title: r.title as string,
      content: r.content as string,
      is_private: Boolean(r.is_private),
      created_at: r.created_at as number,
      updated_at: r.updated_at as number,
      deleted_at: (r.deleted_at as number | null) ?? null,
      type_name: (r.type_name as string) || '记录',
      type_color: (r.type_color as string) || '#0071E3'
    }))

    const noteRows = this.database.db
      .prepare(
        `SELECT * FROM notes
         WHERE deleted_at IS NULL ${privFilter} AND (content LIKE ? OR tags LIKE ?)
         ORDER BY created_at DESC LIMIT ?`
      )
      .all(pattern, pattern, limit) as Array<Record<string, unknown>>

    const notes: Note[] = noteRows.map((r) => ({
      id: r.id as string,
      content: r.content as string,
      tags: JSON.parse((r.tags as string) || '[]'),
      pinned: Boolean(r.pinned),
      is_private: Boolean(r.is_private),
      created_at: r.created_at as number,
      updated_at: r.updated_at as number,
      deleted_at: (r.deleted_at as number | null) ?? null
    }))

    const todoRows = this.database.db
      .prepare(
        `SELECT * FROM todos
         WHERE deleted_at IS NULL ${privFilter} AND (title LIKE ? OR detail LIKE ?)
         ORDER BY status ASC, due_date ASC, updated_at DESC LIMIT ?`
      )
      .all(pattern, pattern, limit) as Array<Record<string, unknown>>

    const todos: Todo[] = todoRows.map((r) => ({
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
    }))

    return { entries, notes, todos, skippedPrivate }
  }
}
