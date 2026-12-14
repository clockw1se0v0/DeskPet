import crypto from 'node:crypto'
import type { AppDatabase } from '../db'
import type { JournalEntry, Note, Todo } from '@shared/types'
import type { CreateNoteInput, UpdateNoteInput } from '@shared/ipc-contract'
import { extractHashtags } from '@shared/date'
import type { JournalService } from './journal-service'
import type { TodosService } from './todos-service'

interface NoteRow {
  id: string
  content: string
  tags: string
  pinned: number
  is_private: number
  created_at: number
  updated_at: number
  deleted_at: number | null
}

function safeParseTags(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw || '[]')
    return Array.isArray(parsed) ? parsed.filter((t): t is string => typeof t === 'string') : []
  } catch {
    return []
  }
}

function mapNote(r: NoteRow): Note {
  return {
    id: r.id,
    content: r.content,
    tags: safeParseTags(r.tags),
    pinned: Boolean(r.pinned),
    is_private: Boolean(r.is_private),
    created_at: r.created_at,
    updated_at: r.updated_at,
    deleted_at: r.deleted_at
  }
}

export class NotesService {
  constructor(
    private readonly database: AppDatabase,
    private readonly onChanged?: (scope: 'notes', entityId?: string, updatedAt?: number) => void
  ) {}

  public getById(id: string, options?: { excludePrivate?: boolean }): Note | null {
    const sql = options?.excludePrivate
      ? 'SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL AND is_private = 0'
      : 'SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL'
    const row = this.database.db.prepare(sql).get(id) as unknown as NoteRow | undefined
    return row ? mapNote(row) : null
  }

  public list(options?: {
    tag?: string
    keyword?: string
    startDate?: string
    endDate?: string
    limit?: number
    offset?: number
    excludePrivate?: boolean
  }): { notes: Note[]; total: number; skippedPrivate: number } {
    const conditions = ['deleted_at IS NULL']
    const params: Array<string | number> = []

    if (options?.tag) {
      conditions.push('tags LIKE ?')
      params.push(`%"${options.tag}"%`)
    }
    if (options?.keyword) {
      conditions.push('content LIKE ?')
      params.push(`%${options.keyword}%`)
    }
    if (options?.startDate) {
      conditions.push('created_at >= ?')
      params.push(new Date(`${options.startDate}T00:00:00`).getTime())
    }
    if (options?.endDate) {
      conditions.push('created_at <= ?')
      params.push(new Date(`${options.endDate}T23:59:59.999`).getTime())
    }

    const baseWhere = conditions.join(' AND ')
    let skippedPrivate = 0
    if (options?.excludePrivate) {
      const priv = this.database.db
        .prepare(`SELECT COUNT(*) as c FROM notes WHERE ${baseWhere} AND is_private = 1`)
        .get(...params) as { c: number }
      skippedPrivate = priv.c
      conditions.push('is_private = 0')
    }

    const finalWhere = conditions.join(' AND ')
    const total = (
      this.database.db
        .prepare(`SELECT COUNT(*) as c FROM notes WHERE ${finalWhere}`)
        .get(...params) as { c: number }
    ).c

    const limit = options?.limit ?? 50
    const offset = options?.offset ?? 0
    const rows = this.database.db
      .prepare(
        `SELECT * FROM notes WHERE ${finalWhere} ORDER BY pinned DESC, created_at DESC LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as unknown as NoteRow[]

    return {
      notes: rows.map(mapNote),
      total,
      skippedPrivate
    }
  }

  public listTags(): Array<{ tag: string; count: number }> {
    const rows = this.database.db
      .prepare('SELECT tags FROM notes WHERE deleted_at IS NULL')
      .all() as Array<{ tags: string }>
    const counts = new Map<string, number>()
    for (const r of rows) {
      const list = JSON.parse(r.tags || '[]') as string[]
      for (const tag of list) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1)
      }
    }
    return Array.from(counts.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
  }

  public create(input: CreateNoteInput): Note {
    const now = Date.now()
    const id = crypto.randomUUID()
    const tags = extractHashtags(input.content)
    const note: Note = {
      id,
      content: input.content,
      tags,
      pinned: Boolean(input.pinned),
      is_private: Boolean(input.is_private),
      created_at: now,
      updated_at: now,
      deleted_at: null
    }
    this.database.db
      .prepare(
        `INSERT INTO notes (id, content, tags, pinned, is_private, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`
      )
      .run(
        note.id,
        note.content,
        JSON.stringify(note.tags),
        note.pinned ? 1 : 0,
        note.is_private ? 1 : 0,
        now,
        now
      )
    this.onChanged?.('notes', note.id, now)
    return note
  }

  public update(input: UpdateNoteInput): Note {
    const existing = this.getById(input.id)
    if (!existing) throw new Error('Note not found')
    const now = Date.now()
    const nextContent = input.content !== undefined ? input.content : existing.content
    const nextTags = input.content !== undefined ? extractHashtags(nextContent) : existing.tags
    const updated: Note = {
      ...existing,
      content: nextContent,
      tags: nextTags,
      pinned: input.pinned !== undefined ? input.pinned : existing.pinned,
      is_private: input.is_private !== undefined ? input.is_private : existing.is_private,
      updated_at: now
    }
    this.database.db
      .prepare(
        `UPDATE notes SET content = ?, tags = ?, pinned = ?, is_private = ?, updated_at = ? WHERE id = ?`
      )
      .run(
        updated.content,
        JSON.stringify(updated.tags),
        updated.pinned ? 1 : 0,
        updated.is_private ? 1 : 0,
        now,
        updated.id
      )
    this.onChanged?.('notes', updated.id, now)
    return updated
  }

  public delete(id: string): void {
    const now = Date.now()
    this.database.db
      .prepare('UPDATE notes SET deleted_at = ?, updated_at = ? WHERE id = ?')
      .run(now, now, id)
    this.onChanged?.('notes', id, now)
  }

  public convertToTodo(noteId: string, todosService: TodosService): Todo {
    const note = this.getById(noteId)
    if (!note) throw new Error('Note not found')
    const lines = note.content.split(/\r?\n/)
    const title = (lines[0] ?? '').replace(/^#+\s*/, '').trim().slice(0, 120) || '未命名待办'
    const detail = lines.slice(1).join('\n').trim()
    return todosService.create({
      title,
      detail,
      source_note_id: note.id,
      is_private: note.is_private
    })
  }

  public appendToJournal(
    noteId: string,
    date: string,
    typeId: string,
    journalService: JournalService
  ): JournalEntry {
    const note = this.getById(noteId)
    if (!note) throw new Error('Note not found')
    const existingList = journalService
      .listEntriesByDate(date)
      .filter((e) => e.type_id === typeId)
    if (existingList.length > 0) {
      const latest = existingList[existingList.length - 1]
      const mergedContent = latest.content.trim()
        ? `${latest.content.trim()}\n\n${note.content.trim()}`
        : note.content.trim()
      return journalService.saveEntry({
        id: latest.id,
        type_id: latest.type_id,
        date: latest.date,
        title: latest.title,
        content: mergedContent,
        is_private: latest.is_private || note.is_private
      }).entry
    }
    const type = journalService.getTypeById(typeId)
    return journalService.saveEntry({
      type_id: typeId,
      date,
      title: '',
      content: note.content.trim(),
      is_private: Boolean(type?.default_private) || note.is_private
    }).entry
  }
}
