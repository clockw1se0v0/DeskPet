import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, nativeImage, net, powerMonitor, protocol, safeStorage } from 'electron'
import { formatLocalDate } from '@shared/date'
import type { DataChangedEvent } from '@shared/types'
import { AppDatabase } from './db'
import { BackupService } from './services/backup-service'
import { JournalService } from './services/journal-service'
import { NotesService } from './services/notes-service'
import { TodosService } from './services/todos-service'
import { SearchService } from './services/search-service'
import { AttachmentsService } from './services/attachments-service'
import { SkinsService } from './services/skins-service'
import { TransferService } from './services/transfer-service'
import { RemindersService } from './services/reminders-service'
import { PromptsService } from './services/prompts-service'
import { MemoriesService } from './services/memories-service'
import { FocusService } from './services/focus-service'
import { SettingsService, type SecretCrypto } from './services/settings-service'
import { TrashService } from './services/trash-service'
import { AiOrchestrator } from './ai/orchestrator'
import { BrowserBridge } from './browser/browser-bridge'
import { BuiltinWebWatcher } from './browser/builtin-web-watcher'
import { AppScheduler } from './scheduler'
import { WindowManager } from './windows'
import { SystemIntegration } from './system'
import { registerIpcHandlers } from './ipc'

// 通过 bat 直接传 out/main/index.js 启动时，Electron 会把 app 名当成默认的
// "Electron"，导致 userData 落到 %APPDATA%\Electron，和打包版/其他启动方式
// 用的配置不一致（例如桌宠可见性、账号数据会分离）。这里显式固定用户数据目录，
// 并把应用名设回 DeskPet，保证所有启动方式共用同一份数据、通知显示正确名称。
app.setPath('userData', path.join(app.getPath('appData'), 'DeskPet'))
app.setName('DeskPet')

if (process.platform === 'win32') {
  app.setAppUserModelId('com.local.deskpet')
}

// Register custom local schemes before app ready
protocol.registerSchemesAsPrivileged([
  { scheme: 'pet-asset', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  {
    scheme: 'pet-skin',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true
    }
  }
])

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
}

let windowManager: WindowManager | null = null
let scheduler: AppScheduler | null = null
let browserBridge: BrowserBridge | null = null
let builtinWebWatcher: BuiltinWebWatcher | null = null
let aiOrchestratorRef: AiOrchestrator | null = null
let systemIntegration: SystemIntegration | null = null
let focusServiceRef: FocusService | null = null
let database: AppDatabase | null = null

app.on('second-instance', () => {
  windowManager?.openMainWindow()
})

function createSecretCrypto(): SecretCrypto {
  return {
    encrypt(plain: string): string {
      if (safeStorage.isEncryptionAvailable()) {
        return `safe:${safeStorage.encryptString(plain).toString('base64')}`
      }
      return `b64:${Buffer.from(plain, 'utf8').toString('base64')}`
    },
    decrypt(cipher: string): string {
      if (cipher.startsWith('safe:')) {
        if (!safeStorage.isEncryptionAvailable()) {
          throw new Error('System keychain/safeStorage is unavailable to decrypt API key')
        }
        return safeStorage.decryptString(Buffer.from(cipher.slice(5), 'base64'))
      }
      if (cipher.startsWith('b64:')) {
        return Buffer.from(cipher.slice(4), 'base64').toString('utf8')
      }
      return Buffer.from(cipher, 'base64').toString('utf8')
    }
  }
}

let didCleanup = false
let didCloseDb = false

app.whenReady().then(() => {
  if (!gotLock) return
  const userDataDir = app.getPath('userData')
  const dbPath = path.join(userDataDir, 'deskpet.sqlite')

  const backupService = new BackupService(userDataDir)
  database = new AppDatabase(dbPath, (fromV, toV) => {
    backupService.backupBeforeMigration(dbPath, fromV, toV)
  })
  backupService.runDailyBackupIfNeeded(database)

  const attachmentsService = new AttachmentsService(userDataDir)
  const emitDataChanged = (
    scope: DataChangedEvent['scope'],
    entityId?: string,
    updatedAt?: number
  ) => {
    windowManager?.broadcast('data:changed', { scope, entityId, updatedAt })
  }

  const skinsService = new SkinsService(userDataDir, () => emitDataChanged('skins'))
  const bundledSkinsDirCandidates = [
    path.join(process.resourcesPath, 'default-skins'),
    path.join(app.getAppPath(), 'resources', 'default-skins'),
    path.join(__dirname, '../../resources/default-skins')
  ]
  const bundledSkinsDir = bundledSkinsDirCandidates.find((p) => fs.existsSync(p))
  if (bundledSkinsDir) {
    skinsService.seedBundledSkins(
      bundledSkinsDir,
      (skinId) => Boolean(database!.getLocalState(`seeded_skin_${skinId}`)),
      (skinId) => database!.setLocalState(`seeded_skin_${skinId}`, '1')
    )
  }
  const settingsService = new SettingsService(database, createSecretCrypto(), () =>
    emitDataChanged('settings')
  )
  const journalService = new JournalService(database, (s, id, ts) => emitDataChanged(s, id, ts))
  const notesService = new NotesService(database, (s, id, ts) => emitDataChanged(s, id, ts))
  const todosService = new TodosService(database, (s, id, ts) => emitDataChanged(s, id, ts))
  const searchService = new SearchService(database)
  const promptsService = new PromptsService(database, (s, id) => emitDataChanged(s, id))
  promptsService.syncUnmodifiedBuiltins()
  const memoriesService = new MemoriesService(database, (s, id) => emitDataChanged(s, id))
  const remindersService = new RemindersService(database, (s, id) => emitDataChanged(s, id))
  const defaultReminders = [
    {
      id: 'builtin-rem-morning',
      name: '早安今日安排',
      schedule_type: 'daily' as const,
      day_of_week: null,
      time_of_day: settingsService.get().morning_brief_time || '09:00',
      interval_minutes: null,
      mode: 'ai' as const,
      message_template: '结合今天的待办事项，给我一句简洁温暖的早安提醒和安排建议',
      enabled: Boolean(settingsService.get().morning_brief_time)
    },
    {
      id: 'builtin-rem-weekly',
      name: '每周回顾',
      schedule_type: 'weekly' as const,
      day_of_week: settingsService.get().weekly_summary_day ?? 5,
      time_of_day: settingsService.get().weekly_summary_time || '17:30',
      interval_minutes: null,
      mode: 'static' as const,
      message_template: '这周辛苦啦～要不要花一分钟回顾一下这周的收获？',
      enabled: settingsService.get().weekly_summary_enabled
    },
    {
      id: 'builtin-rem-chitchat',
      name: '日常问候',
      schedule_type: 'interval' as const,
      day_of_week: null,
      time_of_day: null,
      interval_minutes: 120,
      mode: 'ai' as const,
      message_template: '结合当前时段，自然地和我打个招呼或提醒我喝水歇会儿',
      enabled: settingsService.get().chitchat_enabled
    }
  ]
  if (!database.getLocalState('seeded_default_reminders_v1')) {
    database.setLocalState('seeded_default_reminders_v1', '1')
    for (const r of defaultReminders) {
      remindersService.seedDefault(r)
    }
  } else {
    for (const r of defaultReminders) {
      remindersService.syncUnmodifiedDefault(r.id, r.name, r.message_template)
    }
  }
  const transferService = new TransferService(database, attachmentsService, skinsService, () =>
    emitDataChanged('all')
  )
  const trashService = new TrashService(database, () => emitDataChanged('all'))

  // Register custom asset & skin protocols
  protocol.handle('pet-asset', (req) => {
    let filename: string
    try {
      filename = decodeURIComponent(req.url.replace(/^pet-asset:\/\//, '').split('?')[0])
    } catch {
      return new Response('Bad Request', { status: 400 })
    }
    const filePath = attachmentsService.resolveFilePath(filename)
    if (!filePath) return new Response('Not Found', { status: 404 })
    return net.fetch(pathToFileURL(filePath).toString())
  })

  protocol.handle('pet-skin', async (req) => {
    let raw: string
    try {
      raw = decodeURIComponent(req.url.replace(/^pet-skin:\/\//, '').split('?')[0])
    } catch {
      return new Response('Bad Request', { status: 400 })
    }
    const slashIdx = raw.indexOf('/')
    if (slashIdx === -1) return new Response('Bad Request', { status: 400 })
    const skinId = raw.slice(0, slashIdx)
    const relPath = raw.slice(slashIdx + 1)
    const filePath = skinsService.resolveSkinAsset(skinId, relPath)
    if (!filePath) return new Response('Not Found', { status: 404 })
    const resp = await net.fetch(pathToFileURL(filePath).toString())
    const headers = new Headers(resp.headers)
    headers.set('Access-Control-Allow-Origin', '*')
    return new Response(resp.body, {
      status: resp.status,
      statusText: resp.statusText,
      headers
    })
  })

  windowManager = new WindowManager(database, settingsService)

  const handleQuit = () => {
    if (windowManager) windowManager.isQuitting = true
    app.quit()
  }

  systemIntegration = new SystemIntegration(settingsService, windowManager, handleQuit, () => {
    if (!focusServiceRef) return
    const cur = focusServiceRef.getState()
    if (cur.phase === 'idle') {
      const defaultMin = settingsService.get().focus_default_minutes || 30
      focusServiceRef.start({ minutes: defaultMin, phase: 'focus' })
    } else {
      focusServiceRef.togglePause()
    }
  })

  const dispatchPetNotification = (notification: import('@shared/types').PetBubbleNotification) => {
    if (settingsService.get().pet_visible && windowManager?.petWindow && !windowManager.petWindow.isDestroyed()) {
      windowManager.setPetToast(true)
      windowManager.broadcast('pet:notification', notification)
      windowManager.broadcast('pet:state-change', 'reminding')
    } else {
      const targetRoute =
        notification.kind === 'weekly_summary' || notification.kind === 'journal_remind'
          ? 'journal'
          : notification.kind === 'chitchat' || notification.kind === 'holiday'
            ? 'chat'
            : notification.kind === 'browser_watch'
              ? 'schedules'
              : 'todos'
      systemIntegration?.sendSystemNotification(notification.title, notification.body, targetRoute)
    }
  }

  const extDirCandidates = [
    path.join(process.resourcesPath, 'browser-extension'),
    path.join(app.getAppPath(), 'browser-extension'),
    path.join(__dirname, '../../browser-extension')
  ]
  const extensionDir = extDirCandidates.find((p) => fs.existsSync(p)) ?? extDirCandidates[1]

  const initSettings = settingsService.get()
  builtinWebWatcher = new BuiltinWebWatcher()
  browserBridge = new BrowserBridge(database, extensionDir, dispatchPetNotification, () =>
    emitDataChanged('browser')
  )
  browserBridge.setBuiltinFetcher((url, timeoutMs) => builtinWebWatcher!.fetchPage(url, timeoutMs))
  browserBridge.setPort(initSettings.browser_bridge_port)
  browserBridge.setWatchesEnabled(true)
  browserBridge.setEnabled(initSettings.browser_bridge_enabled)

  const focusService = new FocusService(database, {
    onStateChange: (state) => windowManager?.broadcast('focus:state', state),
    onFocusActiveChange: (active) => scheduler?.setFocusActive(active),
    onPetStateChange: (petState) => windowManager?.broadcast('pet:state-change', petState),
    onNotify: (notification) => dispatchPetNotification(notification),
    onSessionRecorded: ({ label, minutes, now }) => {
      if (!settingsService.get().focus_auto_log_journal) return
      const today = formatLocalDate(now)
      const types = journalService.listTypes(false)
      const targetType = types[0]
      if (!targetType) return
      const topic = label.trim() || '专注时段'
      const line = `- 专注 ${minutes} 分钟：${topic}`
      const existingEntries = journalService.listEntriesByDate(today)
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
  })
  focusServiceRef = focusService

  const aiOrchestrator = new AiOrchestrator(
    database,
    journalService,
    notesService,
    todosService,
    searchService,
    settingsService,
    promptsService,
    undefined,
    (streamEvt) => windowManager?.broadcast('ai:stream', streamEvt),
    () => emitDataChanged('conversations'),
    remindersService,
    browserBridge,
    () => {
      const skinId = settingsService.get().pet_skin_id
      const skin = skinsService.list().find((s) => s.id === skinId)
      return (skin?.custom_actions ?? []).map((a) => a.name).filter(Boolean).slice(0, 20)
    },
    (actionName) => windowManager?.broadcast('pet:play-action', actionName),
    memoriesService,
    focusService
  )
  aiOrchestratorRef = aiOrchestrator
  browserBridge.setAiEvaluator((input) => aiOrchestrator.evaluateWatchCondition(input))

  scheduler = new AppScheduler(
    database,
    journalService,
    todosService,
    settingsService,
    remindersService,
    aiOrchestrator,
    dispatchPetNotification,
    (inDnd) => {
      windowManager?.broadcast('pet:state-change', inDnd ? 'sleeping' : 'idle')
    },
    () => powerMonitor.getSystemIdleTime()
  )

  registerIpcHandlers({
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
    onQuit: handleQuit
  })

  if (process.platform === 'darwin' && app.dock) {
    const iconCandidates = [
      path.join(app.getAppPath(), 'build', 'icon.png'),
      path.join(process.resourcesPath, 'build', 'icon.png'),
      path.join(__dirname, '../../build/icon.png')
    ]
    for (const p of iconCandidates) {
      if (fs.existsSync(p)) {
        const img = nativeImage.createFromPath(p)
        if (!img.isEmpty()) {
          app.dock.setIcon(img)
          break
        }
      }
    }
  }

  windowManager.onExpandedChange = (expanded) => {
    scheduler?.setBubbleExpanded(expanded)
  }

  const isAutoStart =
    process.argv.includes('--autostart') ||
    (process.platform === 'darwin' && Boolean(app.getLoginItemSettings().wasOpenedAtLogin))
  windowManager.createMainWindow(!isAutoStart)
  const petWin = windowManager.createPetWindow()
  systemIntegration.init()

  let schedulerStarted = false
  const startSchedulerOnce = () => {
    if (schedulerStarted) return
    schedulerStarted = true
    scheduler?.start()
  }
  petWin.webContents.once('did-finish-load', () => {
    setTimeout(startSchedulerOnce, 300)
  })
  setTimeout(startSchedulerOnce, 2500)
})

app.on('activate', () => {
  windowManager?.openMainWindow()
})

app.on('before-quit', () => {
  if (windowManager) windowManager.isQuitting = true
  if (!didCleanup) {
    didCleanup = true
    aiOrchestratorRef?.stopAllStreams()
    focusServiceRef?.dispose()
    scheduler?.stop()
    browserBridge?.stop(true)
    builtinWebWatcher?.dispose()
    systemIntegration?.dispose()
  }
})

app.on('will-quit', () => {
  if (!didCloseDb) {
    didCloseDb = true
    try {
      database?.close()
    } catch {
      // Ignore already-closed DB
    }
  }
})
