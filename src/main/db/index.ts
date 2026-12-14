import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import { migration001, type Migration } from './migrations/001_initial'
import { migration002 } from './migrations/002_weekly_reminders'
import { migration003 } from './migrations/003_memories'
import { migration004 } from './migrations/004_reminder_flex'

const MIGRATIONS: Migration[] = [migration001, migration002, migration003, migration004]

export class AppDatabase {
  public readonly db: DatabaseSync
  public readonly dbPath: string

  constructor(dbPath: string, onBeforeMigrate?: (currentVersion: number, targetVersion: number) => void) {
    this.dbPath = dbPath
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true })
    }
    this.db = new DatabaseSync(dbPath)
    this.db.exec('PRAGMA journal_mode = WAL;')
    this.db.exec('PRAGMA foreign_keys = ON;')
    this.runMigrations(onBeforeMigrate)
  }

  private runMigrations(onBeforeMigrate?: (currentVersion: number, targetVersion: number) => void): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at INTEGER NOT NULL
      );
    `)

    const row = this.db.prepare('SELECT MAX(version) as v FROM schema_migrations').get() as
      | { v: number | null }
      | undefined
    const currentVersion = row?.v ?? 0
    const pending = MIGRATIONS.filter((m) => m.version > currentVersion).sort((a, b) => a.version - b.version)

    if (pending.length === 0) return

    if (currentVersion > 0 && onBeforeMigrate) {
      try {
        this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);')
      } catch {
        // ignore for in-memory DBs
      }
      onBeforeMigrate(currentVersion, pending[pending.length - 1].version)
    }

    for (const migration of pending) {
      this.db.exec('BEGIN;')
      try {
        migration.up(this.db)
        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(migration.version, migration.name, Date.now())
        this.db.exec('COMMIT;')
      } catch (err) {
        this.db.exec('ROLLBACK;')
        throw err
      }
    }
  }

  public transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN;')
    try {
      const result = fn()
      this.db.exec('COMMIT;')
      return result
    } catch (err) {
      this.db.exec('ROLLBACK;')
      throw err
    }
  }

  public getLocalState(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM local_state WHERE key = ?').get(key) as
      | { value: string }
      | undefined
    return row ? row.value : null
  }

  public setLocalState(key: string, value: string): void {
    this.db
      .prepare('INSERT INTO local_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value)
  }

  public close(): void {
    this.db.close()
  }
}
