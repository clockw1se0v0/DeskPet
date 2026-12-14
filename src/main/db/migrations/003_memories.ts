import type { Migration } from './001_initial'

export const migration003: Migration = {
  version: 3,
  name: '003_memories',
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY,
        content TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'general',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_memories_active ON memories(deleted_at, updated_at);
    `)
  }
}
