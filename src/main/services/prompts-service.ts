import crypto from 'node:crypto'
import type { AppDatabase } from '../db'
import { BUILTIN_PROMPTS } from '../db/migrations/001_initial'
import type { PromptItem, PromptKind } from '@shared/types'

interface PromptRow {
  id: string
  kind: PromptKind
  scene: string | null
  name: string
  content: string
  is_builtin: number
  created_at: number
  updated_at: number
  deleted_at: number | null
}

function mapPrompt(r: PromptRow): PromptItem {
  return {
    ...r,
    is_builtin: Boolean(r.is_builtin)
  }
}

export class PromptsService {
  constructor(
    private readonly database: AppDatabase,
    private readonly onChanged?: (scope: 'prompts', entityId?: string) => void
  ) {}

  public syncUnmodifiedBuiltins(): void {
    const stmt = this.database.db.prepare(
      `UPDATE prompts
       SET name = ?, content = ?
       WHERE id = ? AND is_builtin = 1 AND updated_at = 0 AND deleted_at IS NULL`
    )
    for (const p of BUILTIN_PROMPTS) {
      stmt.run(p.name, p.content, p.id)
    }
  }

  public list(): PromptItem[] {
    const rows = this.database.db
      .prepare('SELECT * FROM prompts WHERE deleted_at IS NULL ORDER BY kind ASC, is_builtin DESC, created_at ASC')
      .all() as unknown as PromptRow[]
    return rows.map(mapPrompt)
  }

  public getById(id: string): PromptItem | null {
    const row = this.database.db
      .prepare('SELECT * FROM prompts WHERE id = ? AND deleted_at IS NULL')
      .get(id) as unknown as PromptRow | undefined
    return row ? mapPrompt(row) : null
  }

  public getByScene(scene: string): PromptItem | null {
    const row = this.database.db
      .prepare("SELECT * FROM prompts WHERE kind = 'scene' AND scene = ? AND deleted_at IS NULL LIMIT 1")
      .get(scene) as unknown as PromptRow | undefined
    return row ? mapPrompt(row) : null
  }

  public save(input: Partial<PromptItem> & { kind: PromptKind; name: string; content: string }): PromptItem {
    const now = Date.now()
    if (input.id) {
      const existing = this.getById(input.id)
      if (!existing) throw new Error('Prompt not found')
      const updated: PromptItem = {
        ...existing,
        name: input.name.trim(),
        content: input.content,
        scene: input.scene !== undefined ? input.scene : existing.scene,
        updated_at: now
      }
      this.database.db
        .prepare('UPDATE prompts SET name = ?, content = ?, scene = ?, updated_at = ? WHERE id = ?')
        .run(updated.name, updated.content, updated.scene, now, updated.id)
      this.onChanged?.('prompts', updated.id)
      return updated
    }

    const id = crypto.randomUUID()
    const created: PromptItem = {
      id,
      kind: input.kind,
      scene: input.scene ?? null,
      name: input.name.trim(),
      content: input.content,
      is_builtin: false,
      created_at: now,
      updated_at: now,
      deleted_at: null
    }
    this.database.db
      .prepare(
        `INSERT INTO prompts (id, kind, scene, name, content, is_builtin, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?, NULL)`
      )
      .run(created.id, created.kind, created.scene, created.name, created.content, now, now)
    this.onChanged?.('prompts', created.id)
    return created
  }

  public resetBuiltin(id: string): PromptItem {
    const builtin = BUILTIN_PROMPTS.find((p) => p.id === id)
    if (!builtin) throw new Error('Builtin prompt not found')
    const now = Date.now()
    this.database.db
      .prepare(
        `INSERT INTO prompts (id, kind, scene, name, content, is_builtin, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?, NULL)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, content = excluded.content, updated_at = excluded.updated_at, deleted_at = NULL`
      )
      .run(builtin.id, builtin.kind, builtin.scene, builtin.name, builtin.content, now, now)
    this.onChanged?.('prompts', id)
    return this.getById(id)!
  }

  public delete(id: string): void {
    const existing = this.getById(id)
    if (!existing) return
    if (existing.kind === 'scene' && existing.is_builtin) {
      throw new Error('内置场景提示词不可删除，可编辑或恢复默认')
    }
    if (existing.kind === 'persona') {
      const remainingPersonas = this.list().filter((p) => p.kind === 'persona' && p.id !== id)
      if (remainingPersonas.length === 0) {
        throw new Error('至少需要保留一个人设')
      }
    }
    const now = Date.now()
    this.database.db
      .prepare('UPDATE prompts SET deleted_at = ?, updated_at = ? WHERE id = ?')
      .run(now, now, id)
    this.onChanged?.('prompts', id)
  }
}
