import fs from 'node:fs'
import { app, dialog, ipcMain, shell } from 'electron'
import { formatLocalDate } from '@shared/date'
import type { AppDatabase } from '../db'
import type { JournalService } from '../services/journal-service'
import type { NotesService } from '../services/notes-service'
import type { TodosService } from '../services/todos-service'
import type { SearchService } from '../services/search-service'
import type { AttachmentsService } from '../services/attachments-service'
import type { TransferService } from '../services/transfer-service'
import type { BackupService } from '../services/backup-service'
import type { SkinsService } from '../services/skins-service'
import type { RemindersService } from '../services/reminders-service'
import type { PromptsService } from '../services/prompts-service'
import type { MemoriesService } from '../services/memories-service'
import type { FocusService } from '../services/focus-service'
import type { SettingsService } from '../services/settings-service'
import type { TrashService } from '../services/trash-service'
import type { AiOrchestrator } from '../ai/orchestrator'
import type { BrowserBridge } from '../browser/browser-bridge'
import type { BuiltinWebWatcher } from '../browser/builtin-web-watcher'
import type { AppScheduler } from '../scheduler'
import type { WindowManager } from '../windows'
import type { SystemIntegration } from '../system'

export interface IpcDependencies {
  database: AppDatabase
  journalService: JournalService
  notesService: NotesService
  todosService: TodosService
  searchService: SearchService
  attachmentsService: AttachmentsService
  transferService: TransferService
  backupService: BackupService
  skinsService: SkinsService
  remindersService: RemindersService
  promptsService: PromptsService
  memoriesService: MemoriesService
  focusService: FocusService
  settingsService: SettingsService
  trashService: TrashService
  aiOrchestrator: AiOrchestrator
  browserBridge: BrowserBridge
  builtinWebWatcher?: BuiltinWebWatcher
  scheduler: AppScheduler
  windowManager: WindowManager
  systemIntegration: SystemIntegration
  onQuit: () => void
}

export function registerIpcHandlers(deps: IpcDependencies): void {
  const {
    database,
    journalService,
    notesService,
    todosService,
    searchService,
    attachmentsService,
    transferService,
    backupService,
    skinsService,
    remindersService,
    promptsService,
    memoriesService,
    focusService,
    settingsService,
    trashService,
    aiOrchestrator,
    browserBridge,
    builtinWebWatcher,
    scheduler,
    windowManager,
    systemIntegration,
    onQuit
  } = deps

  // Journal
  ipcMain.handle('journal:listTypes', (_e, includeArchived?: boolean) =>
    journalService.listTypes(includeArchived)
  )
  ipcMain.handle('journal:saveType', (_e, input) => journalService.saveType(input))
  ipcMain.handle('journal:archiveType', (_e, id: string, archived: boolean) =>
    journalService.archiveType(id, archived)
  )
  ipcMain.handle('journal:deleteType', (_e, id: string) => journalService.deleteType(id))
  ipcMain.handle('journal:listEntriesByDate', (_e, date: string) =>
    journalService.listEntriesByDate(date)
  )
  ipcMain.handle('journal:listRecentEntries', (_e, limit?: number) =>
    journalService.listEntriesByRange({ limit: limit ?? 80 }).entries
  )
  ipcMain.handle('journal:getMonthSummary', (_e, year: number, month: number) =>
    journalService.getMonthSummary(year, month)
  )
  ipcMain.handle('journal:getDayMaterials', (_e, date: string) =>
    journalService.getDayMaterials(date)
  )
  ipcMain.handle('journal:saveEntry', (_e, input) => {
    const res = journalService.saveEntry(input)
    if (!res.conflict) {
      windowManager.broadcast('pet:state-change', 'happy')
    }
    return res
  })
  ipcMain.handle('journal:deleteEntry', (_e, id: string) => journalService.deleteEntry(id))
  ipcMain.handle('journal:exportMarkdown', async (_e, options) => {
    const md = journalService.buildExportMarkdown(options)
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: '导出 Markdown 记录',
      defaultPath: `deskpet-journal-${formatLocalDate(new Date())}.md`,
      filters: [{ name: 'Markdown', extensions: ['md'] }]
    })
    if (canceled || !filePath) return null
    fs.writeFileSync(filePath, md, 'utf8')
    return filePath
  })

  // Notes
  ipcMain.handle('notes:list', (_e, options) => notesService.list(options).notes)
  ipcMain.handle('notes:listTags', () => notesService.listTags())
  ipcMain.handle('notes:create', (_e, input) => notesService.create(input))
  ipcMain.handle('notes:update', (_e, input) => notesService.update(input))
  ipcMain.handle('notes:delete', (_e, id: string) => notesService.delete(id))
  ipcMain.handle('notes:convertToTodo', (_e, noteId: string) =>
    notesService.convertToTodo(noteId, todosService)
  )
  ipcMain.handle('notes:appendToJournal', (_e, noteId: string, date: string, typeId: string) =>
    notesService.appendToJournal(noteId, date, typeId, journalService)
  )

  // Todos
  ipcMain.handle('todos:list', (_e, view) => todosService.list(view))
  ipcMain.handle('todos:create', (_e, input) => todosService.create(input))
  ipcMain.handle('todos:update', (_e, input) => todosService.update(input))
  ipcMain.handle('todos:complete', (_e, id: string, completed: boolean) => {
    const res = todosService.complete(id, completed)
    if (completed) {
      windowManager.broadcast('pet:state-change', 'happy')
    }
    return res
  })
  ipcMain.handle('todos:delete', (_e, id: string) => todosService.delete(id))
  ipcMain.handle('todos:snooze', (_e, id: string, minutes: number) =>
    todosService.snooze(id, minutes)
  )

  // Search
  ipcMain.handle('search:query', (_e, keyword: string) => {
    const res = searchService.query(keyword)
    return { entries: res.entries, notes: res.notes, todos: res.todos }
  })

  // Trash
  ipcMain.handle('trash:list', () => trashService.list())
  ipcMain.handle('trash:restore', (_e, entity: 'entry' | 'note' | 'todo', id: string) =>
    trashService.restore(entity, id)
  )
  ipcMain.handle('trash:permanentDelete', (_e, entity: 'entry' | 'note' | 'todo', id: string) =>
    trashService.permanentDelete(entity, id)
  )
  ipcMain.handle('trash:emptyAll', () => trashService.emptyAll())

  // Attachments
  ipcMain.handle('attachments:saveFromBuffer', (_e, data: Uint8Array, mimeType: string) =>
    attachmentsService.saveFromBuffer(new Uint8Array(data), mimeType)
  )
  ipcMain.handle('attachments:pickAndSaveImage', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: '选择图片',
      properties: ['openFile'],
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'apng'] }]
    })
    if (canceled || filePaths.length === 0) return null
    return attachmentsService.saveFromFilePath(filePaths[0])
  })

  // Transfer & Backup
  ipcMain.handle('transfer:exportZip', async (_e, includeSkins: boolean) => {
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: '导出 DeskPet 迁移备份包',
      defaultPath: `deskpet-backup-${formatLocalDate(new Date())}.zip`,
      filters: [{ name: 'ZIP 压缩包', extensions: ['zip'] }]
    })
    if (canceled || !filePath) return null
    const buf = transferService.exportZipBuffer(includeSkins)
    fs.writeFileSync(filePath, buf)
    return filePath
  })
  ipcMain.handle('transfer:importZip', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: '导入 DeskPet 迁移备份包',
      properties: ['openFile'],
      filters: [{ name: 'ZIP 压缩包', extensions: ['zip'] }]
    })
    if (canceled || filePaths.length === 0) return null
    const bytes = new Uint8Array(fs.readFileSync(filePaths[0]))
    const res = transferService.importZipBuffer(bytes)
    const imported = settingsService.get()
    systemIntegration.applyGlobalShortcut()
    systemIntegration.applyAutoStart()
    windowManager.applyPetScale()
    windowManager.togglePetVisible(imported.pet_visible)
    windowManager.applyPetClickThrough(imported.pet_click_through)
    browserBridge.setPort(imported.browser_bridge_port)
    browserBridge.setWatchesEnabled(imported.browser_watches_enabled)
    browserBridge.setEnabled(imported.browser_bridge_enabled)
    scheduler.syncDndState()
    systemIntegration.refreshTrayMenu()
    return res
  })
  ipcMain.handle('transfer:openBackupDir', async () => {
    await shell.openPath(backupService.backupDir)
  })
  ipcMain.handle('transfer:getDataDir', () => app.getPath('userData'))
  ipcMain.handle('transfer:openDataDir', async () => {
    await shell.openPath(app.getPath('userData'))
  })

  // Skins
  ipcMain.handle('skins:list', () => skinsService.list())
  ipcMain.handle('skins:importSkinZipOrDir', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: '导入桌宠皮肤包 (.zip)',
      properties: ['openFile'],
      filters: [{ name: '皮肤包 ZIP', extensions: ['zip'] }]
    })
    if (canceled || filePaths.length === 0) return null
    return skinsService.importFromZip(filePaths[0], ({ name, content }) => {
      const existing = promptsService
        .list()
        .find((p) => p.kind === 'persona' && p.name === name && p.content === content)
      if (existing) return existing.id
      const saved = promptsService.save({ kind: 'persona', name, content })
      return saved.id
    })
  })
  ipcMain.handle('skins:createFromImage', async (_e, name: string) => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: '选择动图或图片 (WebP / GIF / APNG / PNG)',
      properties: ['openFile'],
      filters: [{ name: '动图 / 图片', extensions: ['webp', 'gif', 'apng', 'png'] }]
    })
    if (canceled || filePaths.length === 0) return null
    return skinsService.createFromSingleImage(name, filePaths[0])
  })
  ipcMain.handle('skins:createDiySkin', (_e, input) => skinsService.createDiySkin(input))
  ipcMain.handle('skins:updateDiySkin', (_e, input) => skinsService.updateDiySkin(input))
  ipcMain.handle('skins:exportSkinZip', async (_e, skinId: string) => {
    const skin = skinsService.list().find((s) => s.id === skinId)
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: '导出桌宠皮肤包',
      defaultPath: `${(skin?.name || skinId).replace(/[\\/:*?"<>|]/g, '_')}.zip`,
      filters: [{ name: '皮肤包 ZIP', extensions: ['zip'] }]
    })
    if (canceled || !filePath) return null
    const boundPersona =
      skin?.persona_id ? promptsService.getById(skin.persona_id) : undefined
    const bundledPersona =
      boundPersona && !boundPersona.is_builtin
        ? { name: boundPersona.name, content: boundPersona.content }
        : null
    const bytes = skinsService.exportSkinZipBuffer(skinId, bundledPersona)
    fs.writeFileSync(filePath, bytes)
    return filePath
  })
  ipcMain.handle('skins:deleteSkin', (_e, skinId: string) => {
    skinsService.deleteSkin(skinId)
    if (settingsService.get().pet_skin_id === skinId) {
      settingsService.update({ pet_skin_id: 'builtin-mochi' })
    }
  })

  // Custom Reminders & Notification Actions
  ipcMain.handle('reminders:list', () => remindersService.list())
  ipcMain.handle('reminders:save', (_e, input) => remindersService.save(input))
  ipcMain.handle('reminders:delete', (_e, id: string) => remindersService.delete(id))
  ipcMain.handle(
    'reminders:triggerNotificationAction',
    async (_e, _notificationId: string, actionId: string, payload?: Record<string, unknown>) => {
      if (actionId === 'open_todos') {
        windowManager.openMainWindow('todos')
      } else if (actionId === 'open_journal') {
        windowManager.openMainWindow('journal')
      } else if (actionId === 'complete_todo' && payload?.todoId) {
        todosService.complete(String(payload.todoId), true)
        windowManager.broadcast('pet:state-change', 'happy')
      } else if (actionId === 'snooze_todo' && payload?.todoId) {
        todosService.snooze(String(payload.todoId), 30)
      } else if (actionId === 'snooze_journal' && payload?.typeId) {
        const today = formatLocalDate(new Date())
        database.setLocalState(
          `journal_snooze_${String(payload.typeId)}_${today}`,
          String(Date.now() + 30 * 60_000)
        )
      } else if (actionId === 'skip_journal_today' && payload?.typeId) {
        const today = formatLocalDate(new Date())
        database.setLocalState(`journal_skip_${String(payload.typeId)}_${today}`, '1')
      } else if (actionId === 'ai_draft_journal' && payload?.typeId) {
        await aiOrchestrator.runScene({
          scene: 'draft_journal',
          params: { date: payload.date ?? formatLocalDate(new Date()), typeId: payload.typeId }
        })
        windowManager.openMainWindow('journal')
      } else if (actionId === 'run_weekly_summary') {
        windowManager.openMainWindow('journal')
      } else if (actionId === 'focus_break_5') {
        focusService.start({ minutes: 5, label: '短休息', phase: 'break' })
      } else if (actionId === 'focus_start_default' || actionId === 'focus_start_25') {
        const defaultMin = settingsService.get().focus_default_minutes || 30
        focusService.start({ minutes: defaultMin, label: '', phase: 'focus' })
      } else if (actionId === 'focus_restart') {
        const minutes = Number(payload?.minutes ?? 25) || 25
        const label = typeof payload?.label === 'string' ? payload.label : ''
        const todoId = typeof payload?.todoId === 'string' ? payload.todoId : null
        focusService.start({ minutes, label, todoId, phase: 'focus' })
      } else if (actionId === 'focus_log_journal') {
        const minutes = Number(payload?.minutes ?? 25) || 25
        const label = typeof payload?.label === 'string' && payload.label.trim() ? payload.label.trim() : '专注时段'
        const today = formatLocalDate(new Date())
        const types = journalService.listTypes(false)
        const targetType = types[0]
        if (targetType) {
          const existingEntries = journalService.listEntriesByDate(today)
          const line = `- 专注 ${minutes} 分钟：${label}`
          if (existingEntries.length > 0) {
            const first = existingEntries[0]
            journalService.saveEntry({
              id: first.id,
              type_id: first.type_id,
              date: first.date,
              title: first.title,
              content: first.content ? `${first.content.trimEnd()}\n${line}` : line,
              is_private: first.is_private
            })
          } else {
            journalService.saveEntry({
              type_id: targetType.id,
              date: today,
              title: '',
              content: line,
              is_private: targetType.default_private
            })
          }
        }
      } else if (actionId === 'open_watched_url' && payload?.url) {
        const url = String(payload.url)
        const browser = payload.browser === 'chrome' || payload.browser === 'edge' ? payload.browser : undefined
        if (payload.browser === 'builtin') {
          if (/^https?:\/\//i.test(url)) {
            await shell.openExternal(url)
          }
        } else {
          try {
            await browserBridge.sendCommand('open_url', { url }, browser)
          } catch {
            if (/^https?:\/\//i.test(url)) {
              await shell.openExternal(url)
            }
          }
        }
      }
    }
  )

  // Prompts & Settings
  ipcMain.handle('prompts:list', () => promptsService.list())
  ipcMain.handle('prompts:save', (_e, input) => promptsService.save(input))
  ipcMain.handle('prompts:resetBuiltin', (_e, id: string) => promptsService.resetBuiltin(id))
  ipcMain.handle('prompts:delete', (_e, id: string) => promptsService.delete(id))
  ipcMain.handle('prompts:testRun', (_e, scene: string, customContent?: string) =>
    aiOrchestrator.testRunPrompt(scene, customContent)
  )

  // Long-term Memories (MEMORY.md core profile)
  ipcMain.handle('memories:getProfile', () => memoriesService.getProfile())
  ipcMain.handle('memories:saveProfile', (_e, content: string) => memoriesService.saveProfile(content))
  ipcMain.handle('memories:clearProfile', () => memoriesService.clearProfile())
  ipcMain.handle('memories:refreshFromHistory', () => aiOrchestrator.refreshMemoriesFromHistory())

  ipcMain.handle('settings:get', () => settingsService.get())
  ipcMain.handle('settings:update', (_e, patch) => {
    const updated = settingsService.update(patch)
    if (
      patch.pet_shortcut !== undefined ||
      patch.pet_click_through_shortcut !== undefined ||
      patch.pet_note_shortcut !== undefined ||
      patch.pet_toggle_visible_shortcut !== undefined ||
      patch.pet_focus_shortcut !== undefined
    ) {
      systemIntegration.applyGlobalShortcut()
    }
    if (patch.autostart !== undefined) systemIntegration.applyAutoStart()
    if (patch.pet_scale !== undefined) windowManager.applyPetScale()
    if (patch.pet_visible !== undefined) windowManager.togglePetVisible(updated.pet_visible)
    if (patch.pet_edge_hide !== undefined && !updated.pet_edge_hide) {
      windowManager.revealPetFromEdge()
    }
    if (patch.pet_click_through !== undefined) {
      windowManager.applyPetClickThrough(updated.pet_click_through)
    }
    if (patch.browser_bridge_port !== undefined) {
      browserBridge.setPort(updated.browser_bridge_port)
    }
    if (patch.browser_bridge_enabled !== undefined) {
      browserBridge.setEnabled(updated.browser_bridge_enabled)
    }
    if (patch.browser_watches_enabled !== undefined) {
      browserBridge.setWatchesEnabled(updated.browser_watches_enabled)
    }
    if (
      patch.dnd_manual !== undefined ||
      patch.dnd_enabled !== undefined ||
      patch.dnd_start !== undefined ||
      patch.dnd_end !== undefined
    ) {
      scheduler.syncDndState()
    }
    systemIntegration.refreshTrayMenu()
    return updated
  })
  ipcMain.handle('settings:saveModelProfile', (_e, input) => settingsService.saveModelProfile(input))
  ipcMain.handle('settings:activateModelProfile', (_e, id: string) =>
    settingsService.activateModelProfile(id)
  )
  ipcMain.handle('settings:deleteModelProfile', (_e, id: string) =>
    settingsService.deleteModelProfile(id)
  )
  ipcMain.handle('settings:testModelConnection', (_e, override) =>
    aiOrchestrator.testConnection(override)
  )
  ipcMain.handle('settings:listModels', (_e, override) => aiOrchestrator.listModels(override))

  // AI
  ipcMain.handle('ai:listConversations', () => aiOrchestrator.listConversations())
  ipcMain.handle('ai:getMessages', (_e, conversationId: string) =>
    aiOrchestrator.getMessages(conversationId)
  )
  ipcMain.handle('ai:deleteConversation', (_e, conversationId: string) =>
    aiOrchestrator.deleteConversation(conversationId)
  )
  ipcMain.handle('ai:sendChat', (_e, input) => aiOrchestrator.sendChat(input))
  ipcMain.handle('ai:stopStream', (_e, conversationId: string) =>
    aiOrchestrator.stopStream(conversationId)
  )
  ipcMain.handle('ai:runScene', (_e, input) => aiOrchestrator.runScene(input))
  ipcMain.handle('ai:undoAction', (_e, entity, entityId: string) =>
    aiOrchestrator.undoAction(entity, entityId)
  )
  ipcMain.handle('ai:resolveConfirmation', (_e, confirmationId: string, approved: boolean) =>
    aiOrchestrator.resolveConfirmation(confirmationId, approved)
  )

  // Browser Bridge & Page Watch
  ipcMain.handle('browser:getStatus', () => browserBridge.getStatus())
  ipcMain.handle('browser:openExtensionDir', async () => {
    await shell.openPath(browserBridge.getStatus().extensionDir)
  })
  ipcMain.handle('browser:openWatchLogin', (_e, url: string) => {
    builtinWebWatcher?.openLoginWindow(url)
  })
  ipcMain.handle('browser:saveWatch', (_e, input) => browserBridge.saveWatch(input))
  ipcMain.handle('browser:deleteWatch', (_e, id: string) => browserBridge.deleteWatch(id))
  ipcMain.handle('browser:checkWatchNow', (_e, id: string) => browserBridge.checkWatchNow(id))

  // Focus / Pomodoro timer
  ipcMain.handle('focus:getState', () => focusService.getState())
  ipcMain.handle('focus:getTodaySummary', () => focusService.getTodaySummary())
  ipcMain.handle('focus:getAnnualHeatmap', () => {
    const entryRows = database.db
      .prepare('SELECT date, COUNT(*) as cnt FROM journal_entries WHERE deleted_at IS NULL GROUP BY date')
      .all() as Array<{ date: string; cnt: number }>
    const focusByDate = focusService.getFocusHistoryByDate()
    const days: Record<string, { entryCount: number; focusMinutes: number; focusCount: number }> = {}

    for (const r of entryRows) {
      days[r.date] = {
        entryCount: Number(r.cnt) || 0,
        focusMinutes: focusByDate[r.date]?.minutes ?? 0,
        focusCount: focusByDate[r.date]?.count ?? 0
      }
    }
    for (const [date, f] of Object.entries(focusByDate)) {
      if (!days[date]) {
        days[date] = { entryCount: 0, focusMinutes: f.minutes, focusCount: f.count }
      }
    }

    const activeDates = Object.keys(days)
      .filter((d) => days[d].entryCount > 0 || days[d].focusCount > 0)
      .sort()
    let longestStreak = 0
    let curStreak = 0
    let prevTime: number | null = null
    for (const d of activeDates) {
      const t = new Date(`${d}T00:00:00`).getTime()
      if (prevTime !== null && Math.round((t - prevTime) / 86_400_000) === 1) {
        curStreak += 1
      } else {
        curStreak = 1
      }
      if (curStreak > longestStreak) longestStreak = curStreak
      prevTime = t
    }

    let totalFocusMinutes = 0
    let totalFocusSessions = 0
    for (const f of Object.values(focusByDate)) {
      totalFocusMinutes += f.minutes
      totalFocusSessions += f.count
    }

    const todoRow = database.db
      .prepare("SELECT COUNT(*) as cnt FROM todos WHERE deleted_at IS NULL AND status = 'done' AND parent_id IS NULL")
      .get() as { cnt: number } | undefined

    return {
      days,
      totalActiveDays: activeDates.length,
      longestStreak,
      totalFocusMinutes,
      totalFocusSessions,
      completedTodos: Number(todoRow?.cnt ?? 0)
    }
  })
  ipcMain.handle('focus:start', (_e, options) => focusService.start(options))
  ipcMain.handle('focus:togglePause', () => focusService.togglePause())
  ipcMain.handle('focus:stop', () => focusService.stop())

  // Window & Pet
  ipcMain.handle('window:openMain', (_e, route?: string) => windowManager.openMainWindow(route))
  ipcMain.handle('window:togglePet', (_e, visible?: boolean) => {
    windowManager.togglePetVisible(visible)
    systemIntegration.refreshTrayMenu()
  })
  ipcMain.handle('window:setPetExpanded', (_e, expanded: boolean) => {
    windowManager.setPetExpanded(expanded)
    scheduler.setBubbleExpanded(expanded)
  })
  ipcMain.handle('window:setPetToast', (_e, active: boolean) => {
    windowManager.setPetToast(active)
  })
  ipcMain.handle('window:setPetIgnoreMouse', (_e, ignore: boolean, bypassClickThrough?: boolean) =>
    windowManager.setPetIgnoreMouse(ignore, Boolean(bypassClickThrough))
  )
  ipcMain.handle('window:setPetEdgeHover', (_e, hovered: boolean) =>
    windowManager.setPetEdgeHover(hovered)
  )
  ipcMain.handle('window:startPetDrag', () => windowManager.startPetDrag())
  ipcMain.handle('window:updatePetDrag', () => windowManager.updatePetDrag())
  ipcMain.handle('window:endPetDrag', () => windowManager.endPetDrag())
  ipcMain.handle('window:nudgePetPosition', (_e, dx: number) => windowManager.nudgePetPosition(dx))
  ipcMain.handle('window:startBubbleResize', (_e, dir) => windowManager.startBubbleResize(dir))
  ipcMain.handle('window:updateBubbleResize', () => windowManager.updateBubbleResize())
  ipcMain.handle('window:endBubbleResize', () => windowManager.endBubbleResize())
  ipcMain.handle('window:showPetContextMenu', () => {
    const skins = skinsService.list()
    windowManager.showPetContextMenu(onQuit, {
      skins,
      onSelectSkin: (skinId) => {
        const picked = skins.find((s) => s.id === skinId)
        if (!picked) return
        const displayName = picked.id === 'mochi' ? 'Mochi' : picked.name.split(' · ')[0].trim() || picked.name
        const patch: Partial<import('@shared/types').AppSettings> = {
          pet_skin_id: picked.id,
          pet_name: displayName
        }
        if (picked.persona_id && promptsService.getById(picked.persona_id)) {
          patch.active_persona_id = picked.persona_id
        }
        settingsService.update(patch)
      },
      onPlayAction: (actionName) => {
        windowManager.broadcast('pet:play-action', actionName)
      },
      focusState: focusService.getState(),
      onStartFocus: (minutes) => {
        focusService.start({ minutes, phase: 'focus' })
      },
      onToggleFocusPause: () => {
        focusService.togglePause()
      },
      onStopFocus: () => {
        focusService.stop()
      },
      onToggleClickThrough: () => {
        const next = !settingsService.get().pet_click_through
        settingsService.update({ pet_click_through: next })
        windowManager.applyPetClickThrough(next)
        systemIntegration.refreshTrayMenu()
      }
    })
  })
  ipcMain.handle('window:quitApp', () => onQuit())
}
