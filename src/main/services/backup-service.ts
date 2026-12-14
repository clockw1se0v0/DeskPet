import fs from 'node:fs'
import path from 'node:path'
import { formatLocalDate } from '@shared/date'
import type { AppDatabase } from '../db'

export class BackupService {
  public readonly backupDir: string

  constructor(userDataDir: string) {
    this.backupDir = path.join(userDataDir, 'backups')
    fs.mkdirSync(this.backupDir, { recursive: true })
  }

  public runDailyBackupIfNeeded(database: AppDatabase): string | null {
    if (database.dbPath === ':memory:' || !fs.existsSync(database.dbPath)) return null
    const today = formatLocalDate(new Date())
    const lastBackup = database.getLocalState('last_daily_backup_date')
    if (lastBackup === today) return null

    const dest = path.join(this.backupDir, `deskpet-${today}.sqlite`)
    try {
      database.db.exec('PRAGMA wal_checkpoint(TRUNCATE);')
    } catch {
      // Fallback to direct copy if checkpoint unavailable
    }
    fs.copyFileSync(database.dbPath, dest)
    database.setLocalState('last_daily_backup_date', today)
    this.pruneOldBackups(7)
    return dest
  }

  public backupBeforeMigration(dbPath: string, fromVersion: number, toVersion: number): string | null {
    if (dbPath === ':memory:' || !fs.existsSync(dbPath)) return null
    const stamp = `${formatLocalDate(new Date())}-v${fromVersion}-to-v${toVersion}`
    const dest = path.join(this.backupDir, `pre-migration-${stamp}.sqlite`)
    fs.copyFileSync(dbPath, dest)
    return dest
  }

  private pruneOldBackups(keepCount: number): void {
    const files = fs
      .readdirSync(this.backupDir)
      .filter((f) => f.startsWith('deskpet-') && f.endsWith('.sqlite'))
      .sort()
      .reverse()

    for (const oldFile of files.slice(keepCount)) {
      try {
        fs.unlinkSync(path.join(this.backupDir, oldFile))
      } catch {
        // Ignore cleanup failure
      }
    }
  }
}
