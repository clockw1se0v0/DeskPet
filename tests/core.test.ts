import { describe, expect, it } from 'vitest'
import { computeNextDueDate, extractHashtags, getTodayHolidayName } from '@shared/date'
import { AppDatabase } from '../src/main/db'
import { JournalService } from '../src/main/services/journal-service'
import { NotesService } from '../src/main/services/notes-service'
import { TodosService } from '../src/main/services/todos-service'
import { MemoriesService } from '../src/main/services/memories-service'

describe('Core date & domain rules', () => {
  it('extracts Chinese and English hashtags cleanly', () => {
    expect(extractHashtags('今天学习了 #React 和 #TypeScript-5 以及 #每日复盘')).toEqual([
      'React',
      'TypeScript-5',
      '每日复盘'
    ])
  })

  it('clamps monthly recurring todo on short months (Jan 31 -> Feb 28)', () => {
    expect(computeNextDueDate('2026-01-31', { frequency: 'monthly', dayOfMonth: 31 })).toBe(
      '2026-02-28'
    )
    // Leap year 2028
    expect(computeNextDueDate('2028-01-31', { frequency: 'monthly', dayOfMonth: 31 })).toBe(
      '2028-02-29'
    )
  })

  it('detects Chinese New Year Eve accurately even on 29-day lunar December', () => {
    // 2025 Spring Festival is 2025-01-29, so 2025-01-28 is 除夕 (腊月廿九)
    expect(getTodayHolidayName(new Date(2025, 0, 28))).toBe('除夕')
    expect(getTodayHolidayName(new Date(2025, 0, 29))).toBe('春节')
    expect(getTodayHolidayName(new Date(2026, 7, 15), '08-15')).toBe('生日')
  })

  it('handles recurring todos with subtasks and parent completion prompt without auto-completing parent', () => {
    const db = new AppDatabase(':memory:')
    const todos = new TodosService(db)

    const parent = todos.create({
      title: '每周复盘',
      due_date: '2026-12-07',
      repeat_rule: { frequency: 'daily' }
    })
    const sub1 = todos.create({ title: '整理笔记', parent_id: parent.id })
    const sub2 = todos.create({ title: '规划明日', parent_id: parent.id })

    // Subtask nesting > 1 level must throw
    expect(() => todos.create({ title: '三级子任务', parent_id: sub1.id })).toThrow()

    const r1 = todos.complete(sub1.id, true)
    expect(r1.allSubtasksCompletedParentId).toBeUndefined()

    const r2 = todos.complete(sub2.id, true)
    expect(r2.allSubtasksCompletedParentId).toBe(parent.id)
    // Parent must NOT be auto-completed
    expect(todos.getById(parent.id)?.status).toBe('pending')

    // Completing recurring parent spawns next occurrence with reset subtasks
    const rParent = todos.complete(parent.id, true)
    expect(rParent.nextRecurringTodo).toBeDefined()
    expect(rParent.nextRecurringTodo?.due_date).toBe('2026-12-08')

    const allTodos = todos.list('all')
    const clonedSubs = allTodos.filter((t) => t.parent_id === rParent.nextRecurringTodo?.id)
    expect(clonedSubs.length).toBe(2)
    expect(clonedSubs.every((s) => s.status === 'pending')).toBe(true)

    db.close()
  })

  it('detects optimistic lock conflict on journal save', () => {
    const db = new AppDatabase(':memory:')
    const journal = new JournalService(db)
    const created = journal.saveEntry({
      type_id: 'type-daily',
      date: '2026-12-07',
      title: '第一版',
      content: '初始内容',
      is_private: false
    }).entry

    // Simulate stale expected_updated_at
    const conflictRes = journal.saveEntry({
      id: created.id,
      type_id: 'type-daily',
      date: '2026-12-07',
      title: '冲突版',
      content: '覆盖内容',
      is_private: false,
      expected_updated_at: created.updated_at - 1000
    })
    expect(conflictRes.conflict).toBe(true)

    db.close()
  })

  it('preserves privacy flag when converting a private note into a todo', () => {
    const db = new AppDatabase(':memory:')
    const notes = new NotesService(db)
    const todos = new TodosService(db)

    const privNote = notes.create({ content: '私密事项标题\n详细内容', is_private: true })
    const converted = notes.convertToTodo(privNote.id, todos)
    expect(converted.is_private).toBe(true)
    expect(converted.source_note_id).toBe(privNote.id)

    db.close()
  })

  it('saves, updates and clears the core memory profile cleanly', () => {
    const db = new AppDatabase(':memory:')
    const memories = new MemoriesService(db)

    expect(memories.getProfile().content).toBe('')
    const saved = memories.saveProfile('## 背景与方向\n- 网络安全方向学习中')
    expect(saved.content).toContain('网络安全')
    expect(memories.getProfile().content).toContain('网络安全')

    memories.clearProfile()
    expect(memories.getProfile().content).toBe('')

    db.close()
  })
})
