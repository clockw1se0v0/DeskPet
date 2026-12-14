import crypto from 'node:crypto'
import type { AppDatabase } from '../db'
import type { MemoryItem } from '@shared/types'

interface MemoryRow {
  id: string
  content: string
  category: string
  created_at: number
  updated_at: number
  deleted_at: number | null
}

function mapMemory(r: MemoryRow): MemoryItem {
  return {
    id: r.id,
    content: r.content,
    category: (r.category as MemoryItem['category']) || 'general',
    created_at: r.created_at,
    updated_at: r.updated_at,
    deleted_at: r.deleted_at
  }
}

export const CORE_MEMORY_ID = 'core-profile'

export interface MemoryProfile {
  content: string
  updated_at: number
}

export class MemoriesService {
  constructor(
    private readonly database: AppDatabase,
    private readonly onChanged?: (scope: 'memories', entityId?: string) => void
  ) {}

  public getProfile(): MemoryProfile {
    const row = this.database.db
      .prepare('SELECT content, updated_at FROM memories WHERE id = ? AND deleted_at IS NULL')
      .get(CORE_MEMORY_ID) as { content: string; updated_at: number } | undefined
    if (row) {
      return { content: row.content, updated_at: row.updated_at }
    }
    return { content: '', updated_at: 0 }
  }

  public saveProfile(content: string): MemoryProfile {
    const cleaned = content.trim()
    const now = Date.now()
    if (!cleaned) {
      this.clearProfile()
      return { content: '', updated_at: now }
    }
    this.database.db
      .prepare(
        `INSERT INTO memories (id, content, category, created_at, updated_at, deleted_at)
         VALUES (?, ?, 'general', ?, ?, NULL)
         ON CONFLICT(id) DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at, deleted_at = NULL`
      )
      .run(CORE_MEMORY_ID, cleaned, now, now)
    // Clean up any legacy fragmented memory items once core profile is saved
    this.database.db
      .prepare('UPDATE memories SET deleted_at = ?, updated_at = ? WHERE id != ? AND deleted_at IS NULL')
      .run(now, now, CORE_MEMORY_ID)
    this.onChanged?.('memories', CORE_MEMORY_ID)
    return { content: cleaned, updated_at: now }
  }

  public clearProfile(): void {
    const now = Date.now()
    this.database.db
      .prepare('UPDATE memories SET deleted_at = ?, updated_at = ? WHERE deleted_at IS NULL')
      .run(now, now)
    this.onChanged?.('memories', CORE_MEMORY_ID)
  }

  public list(): MemoryItem[] {
    const rows = this.database.db
      .prepare('SELECT * FROM memories WHERE deleted_at IS NULL AND id != ? ORDER BY updated_at DESC, created_at DESC')
      .all(CORE_MEMORY_ID) as unknown as MemoryRow[]
    return rows.map(mapMemory)
  }

  public getById(id: string): MemoryItem | null {
    const row = this.database.db
      .prepare('SELECT * FROM memories WHERE id = ? AND deleted_at IS NULL')
      .get(id) as unknown as MemoryRow | undefined
    return row ? mapMemory(row) : null
  }

  public save(input: {
    id?: string
    content: string
    category?: MemoryItem['category']
  }): MemoryItem {
    const cleaned = input.content.trim()
    if (!cleaned) {
      throw new Error('记忆内容不能为空')
    }
    const category: MemoryItem['category'] = input.category ?? 'general'
    const now = Date.now()

    if (input.id) {
      const existing = this.getById(input.id)
      if (!existing) throw new Error('记忆不存在')
      this.database.db
        .prepare('UPDATE memories SET content = ?, category = ?, updated_at = ? WHERE id = ?')
        .run(cleaned, category, now, input.id)
      this.onChanged?.('memories', input.id)
      return { ...existing, content: cleaned, category, updated_at: now }
    }

    // Deduplicate identical active memory content
    const norm = cleaned.toLowerCase()
    const dup = this.list().find((m) => m.content.trim().toLowerCase() === norm)
    if (dup) {
      this.database.db
        .prepare('UPDATE memories SET category = ?, updated_at = ? WHERE id = ?')
        .run(category, now, dup.id)
      this.onChanged?.('memories', dup.id)
      return { ...dup, category, updated_at: now }
    }

    const id = crypto.randomUUID()
    this.database.db
      .prepare(
        `INSERT INTO memories (id, content, category, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, NULL)`
      )
      .run(id, cleaned, category, now, now)
    this.onChanged?.('memories', id)
    return {
      id,
      content: cleaned,
      category,
      created_at: now,
      updated_at: now,
      deleted_at: null
    }
  }

  public delete(id: string): void {
    const now = Date.now()
    this.database.db
      .prepare('UPDATE memories SET deleted_at = ?, updated_at = ? WHERE id = ?')
      .run(now, now, id)
    this.onChanged?.('memories', id)
  }

  public restore(id: string): void {
    const now = Date.now()
    this.database.db
      .prepare('UPDATE memories SET deleted_at = NULL, updated_at = ? WHERE id = ?')
      .run(now, id)
    this.onChanged?.('memories', id)
  }
}
