import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { AppDatabase } from '../src/main/db'
import { SettingsService } from '../src/main/services/settings-service'
import { SkinsService } from '../src/main/services/skins-service'
import { JournalService } from '../src/main/services/journal-service'
import { NotesService } from '../src/main/services/notes-service'
import { TodosService } from '../src/main/services/todos-service'
import { SearchService } from '../src/main/services/search-service'
import { RemindersService } from '../src/main/services/reminders-service'
import { FocusService } from '../src/main/services/focus-service'
import { BrowserBridge } from '../src/main/browser/browser-bridge'
import { AiToolExecutor, type ToolExecContext } from '../src/main/ai/tools'
import {
  getChineseLunarDayLabel,
  getChineseLunarMonthDay,
  getTodayHolidayName
} from '../src/shared/date'

const mockCrypto = {
  encrypt: (s: string) => s,
  decrypt: (s: string) => s
}

describe('Audit regression tests', () => {
  it('SettingsService preserves empty morning_brief_time, empty pet_shortcut, and 0 todo_remind_before_min', () => {
    const db = new AppDatabase(':memory:')
    const settings = new SettingsService(db, mockCrypto)

    // Default morning_brief_time is empty (disabled)
    expect(settings.get().morning_brief_time).toBe('')

    settings.update({
      morning_brief_time: '',
      pet_shortcut: '',
      todo_remind_before_min: 0
    })

    const next = settings.get()
    expect(next.morning_brief_time).toBe('')
    expect(next.pet_shortcut).toBe('')
    expect(next.todo_remind_before_min).toBe(0)
    db.close()
  })

  it('SkinsService blocks path traversal on resolveSkinAsset and deleteSkin', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'deskpet-skin-sec-'))
    try {
      const secretFile = path.join(tmpDir, 'deskpet.sqlite')
      fs.writeFileSync(secretFile, 'secret-db')
      const skins = new SkinsService(tmpDir)

      expect(skins.resolveSkinAsset('..', 'deskpet.sqlite')).toBeNull()
      expect(skins.resolveSkinAsset('../', 'deskpet.sqlite')).toBeNull()
      expect(() => skins.deleteSkin('..')).toThrow()
      expect(() => skins.deleteSkin('.')).toThrow()
      expect(fs.existsSync(secretFile)).toBe(true)
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('TodosService does not spawn duplicate recurring todos on uncheck and re-check', () => {
    const db = new AppDatabase(':memory:')
    const todos = new TodosService(db)
    const created = todos.create({
      title: '每日复盘',
      due_date: '2026-12-08',
      repeat_rule: { frequency: 'daily' }
    })

    const first = todos.complete(created.id, true)
    expect(first.nextRecurringTodo?.due_date).toBe('2026-12-09')

    todos.complete(created.id, false)
    const second = todos.complete(created.id, true)
    expect(second.nextRecurringTodo).toBeUndefined()

    const pendingNext = todos
      .list('all')
      .filter((t) => t.title === '每日复盘' && t.status === 'pending')
    expect(pendingNext).toHaveLength(1)
    db.close()
  })

  it('AiToolExecutor create_todo normalizes empty strings to null and fallback title', async () => {
    const db = new AppDatabase(':memory:')
    const journal = new JournalService(db)
    const notes = new NotesService(db)
    const todos = new TodosService(db)
    const search = new SearchService(db)
    const executor = new AiToolExecutor(db, journal, notes, todos, search)
    const ctx: ToolExecContext = {
      messageId: 'm1',
      sources: { entries: 0, notes: 0, todos: 0, skippedPrivate: 0, details: [] },
      undoActions: [],
      pendingConfirmations: []
    }

    const out = JSON.parse(
      await executor.execute(
        'create_todo',
        JSON.stringify({ title: '   ', parent_id: '', due_date: '', due_time: '' }),
        ctx
      )
    ) as { ok: boolean; id: string; title: string }
    expect(out.ok).toBe(true)
    expect(out.title).toBe('未命名待办')

    const saved = todos.getById(out.id)!
    expect(saved.parent_id).toBeNull()
    expect(saved.due_date).toBeNull()
    expect(saved.due_time).toBeNull()
    expect(todos.list('inbox').some((t) => t.id === out.id)).toBe(true)

    // Calling create_todo again with identical title/date/time should deduplicate
    const dup = JSON.parse(
      await executor.execute(
        'create_todo',
        JSON.stringify({ title: '开会', due_date: '2026-12-14', due_time: '09:00' }),
        ctx
      )
    ) as { ok: boolean; id: string; already_exists?: boolean }
    const dup2 = JSON.parse(
      await executor.execute(
        'create_todo',
        JSON.stringify({ title: '开会', due_date: '2026-12-14', due_time: '09:00' }),
        ctx
      )
    ) as { ok: boolean; id: string; already_exists?: boolean }
    expect(dup.ok).toBe(true)
    expect(dup2.already_exists).toBe(true)
    expect(dup2.id).toBe(dup.id)
    expect(todos.list('all').filter((t) => t.title === '开会')).toHaveLength(1)
    db.close()
  })

  it('Chinese leap lunar months do not duplicate lunar holidays and show 闰 prefix', () => {
    // 2025-07-25 is 闰六月初一; 2028-06-27 is 闰五月初五
    const leapSixOne = new Date(2025, 6, 25)
    const lunar1 = getChineseLunarMonthDay(leapSixOne)
    expect(lunar1?.isLeap).toBe(true)
    expect(getChineseLunarDayLabel(leapSixOne)).toBe('闰六月')

    const leapFiveFive = new Date(2028, 5, 27)
    const lunar2 = getChineseLunarMonthDay(leapFiveFive)
    expect(lunar2?.isLeap).toBe(true)
    expect(getTodayHolidayName(leapFiveFive)).toBeNull()
  })

  it('JournalService refuses archiving the last active journal type', () => {
    const db = new AppDatabase(':memory:')
    const journal = new JournalService(db)
    const active = journal.listTypes(false)
    for (const t of active.slice(0, -1)) {
      journal.archiveType(t.id, true)
    }
    const last = active[active.length - 1]
    expect(() => journal.archiveType(last.id, true)).toThrow()
    db.close()
  })

  it('AiToolExecutor supports create_reminder directly and requires confirmation for delete_todo/delete_reminder', async () => {
    const db = new AppDatabase(':memory:')
    const journal = new JournalService(db)
    const notes = new NotesService(db)
    const todos = new TodosService(db)
    const search = new SearchService(db)
    const reminders = new RemindersService(db)
    const executor = new AiToolExecutor(db, journal, notes, todos, search, reminders)
    const ctx: ToolExecContext = {
      messageId: 'm2',
      sources: { entries: 0, notes: 0, todos: 0, skippedPrivate: 0, details: [] },
      undoActions: [],
      pendingConfirmations: []
    }

    // Create reminder directly
    const remOut = JSON.parse(
      await executor.execute(
        'create_reminder',
        JSON.stringify({
          name: '喝水提醒',
          schedule_type: 'interval',
          interval_minutes: 45,
          message_template: '记得喝水！'
        }),
        ctx
      )
    ) as { ok: boolean; id: string }
    expect(remOut.ok).toBe(true)
    expect(reminders.list()).toHaveLength(1)
    expect(ctx.undoActions[0]?.entity).toBe('reminder')

    // Propose delete reminder -> must require confirmation, NOT delete immediately
    const delRemOut = JSON.parse(
      await executor.execute('delete_reminder', JSON.stringify({ id: remOut.id }), ctx)
    ) as { status: string }
    expect(delRemOut.status).toBe('pending_user_confirmation')
    expect(reminders.list()).toHaveLength(1)
    expect(ctx.pendingConfirmations.some((c) => c.tool === 'delete_reminder')).toBe(true)

    // Propose delete todo -> must require confirmation, NOT delete immediately
    const todo = todos.create({ title: '测试待办' })
    const delTodoOut = JSON.parse(
      await executor.execute('delete_todo', JSON.stringify({ id: todo.id }), ctx)
    ) as { status: string }
    expect(delTodoOut.status).toBe('pending_user_confirmation')
    expect(todos.getById(todo.id)).not.toBeNull()
    expect(ctx.pendingConfirmations.some((c) => c.tool === 'delete_todo')).toBe(true)
    db.close()
  })

  it('BrowserBridge persists page watches and AiToolExecutor requires confirmation to delete them', async () => {
    const db = new AppDatabase(':memory:')
    const journal = new JournalService(db)
    const notes = new NotesService(db)
    const todos = new TodosService(db)
    const search = new SearchService(db)
    const reminders = new RemindersService(db)
    const bridge = new BrowserBridge(db, '/tmp/ext', () => {})
    const executor = new AiToolExecutor(db, journal, notes, todos, search, reminders, bridge)
    const ctx: ToolExecContext = {
      messageId: 'm3',
      sources: { entries: 0, notes: 0, todos: 0, skippedPrivate: 0, details: [] },
      undoActions: [],
      pendingConfirmations: []
    }

    const createOut = JSON.parse(
      await executor.execute(
        'browser_create_watch',
        JSON.stringify({
          name: '测试监控',
          url: 'https://example.com',
          mode: 'keyword',
          keyword: '发布',
          interval_sec: 30
        }),
        ctx
      )
    ) as { created: { id: string; name: string } }
    expect(createOut.created.name).toBe('测试监控')
    expect(bridge.listWatches()).toHaveLength(1)

    const delOut = JSON.parse(
      await executor.execute('browser_delete_watch', JSON.stringify({ id: createOut.created.id }), ctx)
    ) as { status: string }
    expect(delOut.status).toBe('pending_user_confirmation')
    expect(bridge.listWatches()).toHaveLength(1)
    expect(ctx.pendingConfirmations.some((c) => c.tool === 'browser_delete_watch')).toBe(true)

    bridge.deleteWatch(createOut.created.id)
    expect(bridge.listWatches()).toHaveLength(0)

    // Verify user-controlled browser policy switches
    const settings = new SettingsService(db)
    const guardedExecutor = new AiToolExecutor(db, journal, notes, todos, search, reminders, bridge, settings)

    settings.update({ browser_allow_actions: false })
    const blockedAction = JSON.parse(
      await guardedExecutor.execute('browser_open_url', JSON.stringify({ url: 'https://example.com' }), ctx)
    ) as { error?: string }
    expect(blockedAction.error).toContain('允许 AI 主动操作浏览器')

    settings.update({ browser_allow_actions: true, browser_confirm_actions: true })
    const confirmAction = JSON.parse(
      await guardedExecutor.execute('browser_open_url', JSON.stringify({ url: 'https://example.com' }), ctx)
    ) as { status?: string }
    expect(confirmAction.status).toBe('pending_user_confirmation')
    expect(ctx.pendingConfirmations.some((c) => c.tool === 'browser_open_url')).toBe(true)

    settings.update({ browser_bridge_enabled: false })
    const blockedBridge = JSON.parse(await guardedExecutor.execute('browser_list_watches', '{}', ctx)) as {
      error?: string
    }
    expect(blockedBridge.error).toContain('启用本地浏览器桥接')

    // Verify resetting watch browser back to auto (null -> undefined)
    const wChrome = bridge.saveWatch({
      name: 'Chrome监控',
      url: 'https://example.com',
      browser: 'chrome'
    })
    expect(wChrome.browser).toBe('chrome')
    const wAuto = bridge.saveWatch({
      ...wChrome,
      browser: null
    })
    expect(wAuto.browser).toBeUndefined()

    // Verify weekly reminder normalization & get_stats without dates
    const weekly = reminders.save({
      name: '每周复盘',
      schedule_type: 'weekly',
      day_of_week: 5,
      time_of_day: '9:05',
      mode: 'static',
      message_template: '周五复盘'
    })
    expect(weekly.schedule_type).toBe('weekly')
    expect(weekly.day_of_week).toBe(5)
    expect(weekly.time_of_day).toBe('09:05')

    const doneTodo = todos.create({ title: '已完成测试' })
    todos.complete(doneTodo.id, true)
    const statsOut = JSON.parse(await executor.execute('get_stats', '{}', ctx)) as {
      completed_todos_count: number
    }
    expect(statsOut.completed_todos_count).toBeGreaterThanOrEqual(1)

    db.close()
  })

  it('FocusService completes countdown, persists today summary, and emits focus_done actions', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deskpet-focus-test-'))
    const db = new AppDatabase(path.join(dir, 'test.sqlite'))
    const notifications: Array<{ kind: string; actions: Array<{ id: string }> }> = []
    let activeFlag = false

    const focus = new FocusService(db, {
      onFocusActiveChange: (active) => {
        activeFlag = active
      },
      onNotify: (n) => notifications.push({ kind: n.kind, actions: n.actions })
    })

    const started = focus.start({ minutes: 1, label: '写毕设大纲', todoId: 'todo-1', phase: 'focus' })
    expect(started.phase).toBe('focus')
    expect(started.remaining_sec).toBe(60)
    expect(activeFlag).toBe(true)

    const paused = focus.togglePause()
    expect(paused.paused).toBe(true)
    expect(activeFlag).toBe(false)
    focus.tickOnce()
    expect(focus.getState().remaining_sec).toBe(60)

    focus.togglePause()
    expect(activeFlag).toBe(true)
    for (let i = 0; i < 60; i++) {
      focus.tickOnce()
    }

    expect(focus.getState().phase).toBe('idle')
    expect(activeFlag).toBe(false)
    expect(notifications).toHaveLength(1)
    expect(notifications[0].kind).toBe('focus_done')
    expect(notifications[0].actions.map((a) => a.id)).toEqual(
      expect.arrayContaining(['focus_break_5', 'complete_todo', 'focus_restart', 'focus_log_journal'])
    )

    const summary = focus.getTodaySummary()
    expect(summary.count).toBe(1)
    expect(summary.total_minutes).toBe(1)
    expect(summary.sessions[0].label).toBe('写毕设大纲')

    focus.dispose()
    db.close()
  })

  it('SkinsService bundles bound custom persona into zip export and restores it on import', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deskpet-skin-persona-test-'))
    const skins = new SkinsService(dir)
    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
    const created = skins.createDiySkin({
      name: '测试皮肤',
      persona_id: 'custom-persona-1',
      states: {
        idle: { ext: '.png', data: pngBytes, type: 'image' }
      }
    })

    const zipBytes = skins.exportSkinZipBuffer(created.id, {
      name: '毒舌程序员',
      content: '说话毒舌但专业，擅长帮人拆解 Bug。'
    })
    const zipPath = path.join(dir, 'exported.zip')
    fs.writeFileSync(zipPath, zipBytes)

    let restoredPersona: { name: string; content: string } | null = null
    const imported = skins.importFromZip(zipPath, (p) => {
      restoredPersona = p
      return 'restored-persona-99'
    })

    expect(restoredPersona).toEqual({
      name: '毒舌程序员',
      content: '说话毒舌但专业，擅长帮人拆解 Bug。'
    })
    expect(imported.persona_id).toBe('restored-persona-99')
  })

  it('SettingsService persists pet_click_through toggle', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deskpet-clickthrough-test-'))
    const db = new AppDatabase(path.join(dir, 'test.sqlite'))
    const settings = new SettingsService(db, mockCrypto)
    expect(settings.get().pet_click_through).toBe(false)
    settings.update({ pet_click_through: true })
    expect(settings.get().pet_click_through).toBe(true)
    db.close()
  })

  it('BrowserBridge executes builtin background watches without any external browser extension connected', async () => {
    const db = new AppDatabase(':memory:')
    const notifications: Array<{ kind: string; title: string; body: string }> = []
    const bridge = new BrowserBridge(db, os.tmpdir(), (n) => {
      notifications.push({ kind: n.kind, title: n.title, body: n.body })
    })
    bridge.setEnabled(false)
    bridge.setWatchesEnabled(true)
    bridge.setBuiltinFetcher(async (url) => ({
      title: '商品详情页',
      url,
      text: '当前库存状态：有货，支持立即下单发货。'
    }))

    const watch = bridge.saveWatch({
      name: '库存补货监控',
      url: 'https://example.com/item/1',
      browser: 'builtin',
      mode: 'keyword',
      keyword: '有货',
      interval_sec: 60
    })
    expect(watch.browser).toBe('builtin')

    const res = await bridge.checkWatchNow(watch.id)
    expect(res.ok).toBe(true)
    expect(res.triggered).toBe(true)
    expect(res.message).toContain('已匹配关键词「有货」')
    expect(notifications.length).toBe(1)
    expect(notifications[0].kind).toBe('browser_watch')

    const watch2 = bridge.saveWatch({
      name: '普通页面监控',
      url: 'https://example.com/item/2',
      browser: 'builtin',
      mode: 'change',
      keyword: '',
      interval_sec: 60
    })
    const res2 = await bridge.checkWatchNow(watch2.id)
    expect(res2.ok).toBe(true)
    expect(res2.triggered).toBe(false)
    expect(res2.message).toContain('已记录初始基准')

    bridge.stop(true)
    db.close()
  })

  it('FocusService auto-records early-stopped focus sessions >= 1 minute and ignores < 1 minute', () => {
    const db = new AppDatabase(':memory:')
    const recorded: Array<{ label: string; minutes: number }> = []
    const focus = new FocusService(db, {
      onSessionRecorded: ({ label, minutes }) => recorded.push({ label, minutes })
    })

    // Start 25m focus, stop after 30s -> should NOT record
    focus.start({ minutes: 25, label: '误触测试', phase: 'focus' })
    for (let i = 0; i < 30; i += 1) focus.tickOnce()
    focus.stop()
    expect(focus.getTodaySummary().count).toBe(0)
    expect(recorded.length).toBe(0)

    // Start 25m focus, tick 125s (~2 min), then stop early -> should auto-record 2 min
    focus.start({ minutes: 25, label: '提前结束专注', phase: 'focus' })
    for (let i = 0; i < 125; i += 1) focus.tickOnce()
    focus.stop()

    const summary = focus.getTodaySummary()
    expect(summary.count).toBe(1)
    expect(summary.total_minutes).toBe(2)
    expect(summary.sessions[0].label).toBe('提前结束专注')
    expect(recorded).toEqual([{ label: '提前结束专注', minutes: 2 }])

    focus.dispose()
    db.close()
  })
})
