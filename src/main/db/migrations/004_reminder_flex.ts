import type { Migration } from './001_initial'

export const migration004: Migration = {
  version: 4,
  name: '004_reminder_flex',
  up(db) {
    const cols = db.prepare('PRAGMA table_info(custom_reminders)').all() as Array<{ name: string }>
    if (!cols.some((c) => c.name === 'once_date')) {
      db.exec('ALTER TABLE custom_reminders ADD COLUMN once_date TEXT;')
    }
    if (!cols.some((c) => c.name === 'include_context')) {
      db.exec('ALTER TABLE custom_reminders ADD COLUMN include_context INTEGER NOT NULL DEFAULT 0;')
    }
  }
}
