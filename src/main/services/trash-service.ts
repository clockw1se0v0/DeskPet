import type { AppDatabase } from '../db'
import type { TrashItem } from '@shared/types'

export class TrashService {
  constructor(
    private readonly database: AppDatabase,
    private readonly onChanged?: (scope: 'all') => void
  ) {}

  public list(): TrashItem[] {
    const entries = this.database.db
      .prepare(
        `SELECT e.id, e.date, e.title, e.content, e.deleted_at, t.name as type_name
         FROM journal_entries e
         LEFT JOIN journal_types t ON t.id = e.type_id
         WHERE e.deleted_at IS NOT NULL`
      )
      .all() as Array<{
      id: string
      date: string
      title: string
      content: string
      deleted_at: number
      type_name: string | null
    }>

    const notes = this.database.db
      .prepare('SELECT id, content, deleted_at FROM notes WHERE deleted_at IS NOT NULL')
      .all() as Array<{ id: string; content: string; deleted_at: number }>

    const todos = this.database.db
      .prepare(
        'SELECT id, title, detail, due_date, deleted_at FROM todos WHERE deleted_at IS NOT NULL AND parent_id IS NULL'
      )
      .all() as Array<{
      id: string
      title: string
      detail: string
      due_date: string | null
      deleted_at: number
    }>

    const items: TrashItem[] = [
      ...entries.map((e) => ({
        entity: 'entry' as const,
        id: e.id,
        title: e.title || `${e.date} · ${e.type_name || '记录'}`,
        preview: e.content.slice(0, 120) || '（空白记录）',
        meta: `${e.date} · ${e.type_name || '每日记录'}`,
        deleted_at: e.deleted_at
      })),
      ...notes.map((n) => ({
        entity: 'note' as const,
        id: n.id,
        title: n.content.split('\n')[0]?.slice(0, 48) || '随手记',
        preview: n.content.slice(0, 120),
        meta: '随手记',
        deleted_at: n.deleted_at
      })),
      ...todos.map((t) => ({
        entity: 'todo' as const,
        id: t.id,
        title: t.title,
        preview: t.detail || (t.due_date ? `截止 ${t.due_date}` : '待办事项'),
        meta: '待办',
        deleted_at: t.deleted_at
      }))
    ]

    return items.sort((a, b) => b.deleted_at - a.deleted_at)
  }

  public restore(entity: 'entry' | 'note' | 'todo', id: string): void {
    const now = Date.now()
    if (entity === 'entry') {
      this.database.db
        .prepare('UPDATE journal_entries SET deleted_at = NULL, updated_at = ? WHERE id = ?')
        .run(now, id)
    } else if (entity === 'note') {
      this.database.db
        .prepare('UPDATE notes SET deleted_at = NULL, updated_at = ? WHERE id = ?')
        .run(now, id)
    } else if (entity === 'todo') {
      const parent = this.database.db
        .prepare('SELECT deleted_at FROM todos WHERE id = ?')
        .get(id) as { deleted_at: number | null } | undefined
      const parentDeletedAt = parent?.deleted_at
      if (parentDeletedAt) {
        this.database.db
          .prepare(
            'UPDATE todos SET deleted_at = NULL, updated_at = ? WHERE id = ? OR (parent_id = ? AND deleted_at = ?)'
          )
          .run(now, id, id, parentDeletedAt)
      } else {
        this.database.db
          .prepare('UPDATE todos SET deleted_at = NULL, updated_at = ? WHERE id = ?')
          .run(now, id)
      }
    }
    this.onChanged?.('all')
  }

  public permanentDelete(entity: 'entry' | 'note' | 'todo', id: string): void {
    if (entity === 'entry') {
      this.database.db.prepare('DELETE FROM journal_entries WHERE id = ?').run(id)
    } else if (entity === 'note') {
      this.database.db.prepare('DELETE FROM notes WHERE id = ?').run(id)
    } else if (entity === 'todo') {
      this.database.transaction(() => {
        this.database.db.prepare('DELETE FROM todos WHERE parent_id = ?').run(id)
        this.database.db.prepare('DELETE FROM todos WHERE id = ?').run(id)
      })
    }
    this.onChanged?.('all')
  }

  public emptyAll(): void {
    this.database.transaction(() => {
      this.database.db.prepare('DELETE FROM journal_entries WHERE deleted_at IS NOT NULL').run()
      this.database.db.prepare('DELETE FROM notes WHERE deleted_at IS NOT NULL').run()
      this.database.db.prepare('DELETE FROM todos WHERE deleted_at IS NOT NULL').run()
    })
    this.onChanged?.('all')
  }
}
