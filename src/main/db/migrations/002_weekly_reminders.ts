import type { Migration } from './001_initial'

export const migration002: Migration = {
  version: 2,
  name: '002_weekly_reminders',
  up(db) {
    const cols = db.prepare('PRAGMA table_info(custom_reminders)').all() as Array<{ name: string }>
    if (!cols.some((c) => c.name === 'day_of_week')) {
      db.exec('ALTER TABLE custom_reminders ADD COLUMN day_of_week INTEGER;')
    }
    // Fix previously seeded "每周总结提醒" that was saved as 'daily'
    db.prepare(
      `UPDATE custom_reminders
       SET schedule_type = 'weekly', day_of_week = COALESCE(day_of_week, 5)
       WHERE name = '每周总结提醒' AND schedule_type = 'daily' AND deleted_at IS NULL`
    ).run()
  }
}
