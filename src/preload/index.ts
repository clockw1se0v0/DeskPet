import { contextBridge, ipcRenderer } from 'electron'
import type { DeskPetApi } from '@shared/ipc-contract'

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T) => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api: DeskPetApi = {
  journal: {
    listTypes: (includeArchived) => ipcRenderer.invoke('journal:listTypes', includeArchived),
    saveType: (input) => ipcRenderer.invoke('journal:saveType', input),
    archiveType: (id, archived) => ipcRenderer.invoke('journal:archiveType', id, archived),
    deleteType: (id) => ipcRenderer.invoke('journal:deleteType', id),
    listEntriesByDate: (date) => ipcRenderer.invoke('journal:listEntriesByDate', date),
    listRecentEntries: (limit) => ipcRenderer.invoke('journal:listRecentEntries', limit),
    getMonthSummary: (year, month) => ipcRenderer.invoke('journal:getMonthSummary', year, month),
    getDayMaterials: (date) => ipcRenderer.invoke('journal:getDayMaterials', date),
    saveEntry: (input) => ipcRenderer.invoke('journal:saveEntry', input),
    deleteEntry: (id) => ipcRenderer.invoke('journal:deleteEntry', id),
    exportMarkdown: (options) => ipcRenderer.invoke('journal:exportMarkdown', options)
  },
  notes: {
    list: (options) => ipcRenderer.invoke('notes:list', options),
    listTags: () => ipcRenderer.invoke('notes:listTags'),
    create: (input) => ipcRenderer.invoke('notes:create', input),
    update: (input) => ipcRenderer.invoke('notes:update', input),
    delete: (id) => ipcRenderer.invoke('notes:delete', id),
    convertToTodo: (noteId) => ipcRenderer.invoke('notes:convertToTodo', noteId),
    appendToJournal: (noteId, date, typeId) =>
      ipcRenderer.invoke('notes:appendToJournal', noteId, date, typeId)
  },
  todos: {
    list: (view) => ipcRenderer.invoke('todos:list', view),
    create: (input) => ipcRenderer.invoke('todos:create', input),
    update: (input) => ipcRenderer.invoke('todos:update', input),
    complete: (id, completed) => ipcRenderer.invoke('todos:complete', id, completed),
    delete: (id) => ipcRenderer.invoke('todos:delete', id),
    snooze: (id, minutes) => ipcRenderer.invoke('todos:snooze', id, minutes)
  },
  search: {
    query: (keyword) => ipcRenderer.invoke('search:query', keyword)
  },
  trash: {
    list: () => ipcRenderer.invoke('trash:list'),
    restore: (entity, id) => ipcRenderer.invoke('trash:restore', entity, id),
    permanentDelete: (entity, id) => ipcRenderer.invoke('trash:permanentDelete', entity, id),
    emptyAll: () => ipcRenderer.invoke('trash:emptyAll')
  },
  attachments: {
    saveFromBuffer: (data, mimeType) => ipcRenderer.invoke('attachments:saveFromBuffer', data, mimeType),
    pickAndSaveImage: () => ipcRenderer.invoke('attachments:pickAndSaveImage')
  },
  transfer: {
    exportZip: (includeSkins) => ipcRenderer.invoke('transfer:exportZip', includeSkins),
    importZip: () => ipcRenderer.invoke('transfer:importZip'),
    openBackupDir: () => ipcRenderer.invoke('transfer:openBackupDir'),
    getDataDir: () => ipcRenderer.invoke('transfer:getDataDir'),
    openDataDir: () => ipcRenderer.invoke('transfer:openDataDir')
  },
  skins: {
    list: () => ipcRenderer.invoke('skins:list'),
    importSkinZipOrDir: () => ipcRenderer.invoke('skins:importSkinZipOrDir'),
    createFromImage: (name) => ipcRenderer.invoke('skins:createFromImage', name),
    createDiySkin: (input) => ipcRenderer.invoke('skins:createDiySkin', input),
    updateDiySkin: (input) => ipcRenderer.invoke('skins:updateDiySkin', input),
    exportSkinZip: (skinId) => ipcRenderer.invoke('skins:exportSkinZip', skinId),
    deleteSkin: (skinId) => ipcRenderer.invoke('skins:deleteSkin', skinId)
  },
  reminders: {
    list: () => ipcRenderer.invoke('reminders:list'),
    save: (input) => ipcRenderer.invoke('reminders:save', input),
    delete: (id) => ipcRenderer.invoke('reminders:delete', id),
    triggerNotificationAction: (notificationId, actionId, payload) =>
      ipcRenderer.invoke('reminders:triggerNotificationAction', notificationId, actionId, payload)
  },
  prompts: {
    list: () => ipcRenderer.invoke('prompts:list'),
    save: (input) => ipcRenderer.invoke('prompts:save', input),
    resetBuiltin: (id) => ipcRenderer.invoke('prompts:resetBuiltin', id),
    delete: (id) => ipcRenderer.invoke('prompts:delete', id),
    testRun: (scene, customContent) => ipcRenderer.invoke('prompts:testRun', scene, customContent)
  },
  memories: {
    getProfile: () => ipcRenderer.invoke('memories:getProfile'),
    saveProfile: (content) => ipcRenderer.invoke('memories:saveProfile', content),
    clearProfile: () => ipcRenderer.invoke('memories:clearProfile'),
    refreshFromHistory: () => ipcRenderer.invoke('memories:refreshFromHistory')
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    update: (patch) => ipcRenderer.invoke('settings:update', patch),
    saveModelProfile: (input) => ipcRenderer.invoke('settings:saveModelProfile', input),
    activateModelProfile: (id) => ipcRenderer.invoke('settings:activateModelProfile', id),
    deleteModelProfile: (id) => ipcRenderer.invoke('settings:deleteModelProfile', id),
    testModelConnection: (override) => ipcRenderer.invoke('settings:testModelConnection', override),
    listModels: (override) => ipcRenderer.invoke('settings:listModels', override)
  },
  ai: {
    listConversations: () => ipcRenderer.invoke('ai:listConversations'),
    getMessages: (conversationId) => ipcRenderer.invoke('ai:getMessages', conversationId),
    deleteConversation: (conversationId) => ipcRenderer.invoke('ai:deleteConversation', conversationId),
    sendChat: (input) => ipcRenderer.invoke('ai:sendChat', input),
    stopStream: (conversationId) => ipcRenderer.invoke('ai:stopStream', conversationId),
    runScene: (input) => ipcRenderer.invoke('ai:runScene', input),
    undoAction: (entity, entityId) => ipcRenderer.invoke('ai:undoAction', entity, entityId),
    resolveConfirmation: (confirmationId, approved) =>
      ipcRenderer.invoke('ai:resolveConfirmation', confirmationId, approved)
  },
  browser: {
    getStatus: () => ipcRenderer.invoke('browser:getStatus'),
    openExtensionDir: () => ipcRenderer.invoke('browser:openExtensionDir'),
    openWatchLogin: (url) => ipcRenderer.invoke('browser:openWatchLogin', url),
    saveWatch: (input) => ipcRenderer.invoke('browser:saveWatch', input),
    deleteWatch: (id) => ipcRenderer.invoke('browser:deleteWatch', id),
    checkWatchNow: (id) => ipcRenderer.invoke('browser:checkWatchNow', id)
  },
  focus: {
    getState: () => ipcRenderer.invoke('focus:getState'),
    getTodaySummary: () => ipcRenderer.invoke('focus:getTodaySummary'),
    getAnnualHeatmap: () => ipcRenderer.invoke('focus:getAnnualHeatmap'),
    start: (options) => ipcRenderer.invoke('focus:start', options),
    togglePause: () => ipcRenderer.invoke('focus:togglePause'),
    stop: () => ipcRenderer.invoke('focus:stop')
  },
  window: {
    openMain: (route) => ipcRenderer.invoke('window:openMain', route),
    togglePet: (visible) => ipcRenderer.invoke('window:togglePet', visible),
    setPetExpanded: (expanded) => ipcRenderer.invoke('window:setPetExpanded', expanded),
    setPetToast: (active) => ipcRenderer.invoke('window:setPetToast', active),
    setPetIgnoreMouse: (ignore, bypassClickThrough) =>
      ipcRenderer.invoke('window:setPetIgnoreMouse', ignore, bypassClickThrough),
    setPetEdgeHover: (hovered) => ipcRenderer.invoke('window:setPetEdgeHover', hovered),
    startPetDrag: () => ipcRenderer.invoke('window:startPetDrag'),
    updatePetDrag: () => ipcRenderer.invoke('window:updatePetDrag'),
    endPetDrag: () => ipcRenderer.invoke('window:endPetDrag'),
    nudgePetPosition: (dx) => ipcRenderer.invoke('window:nudgePetPosition', dx),
    startBubbleResize: (dir) => ipcRenderer.invoke('window:startBubbleResize', dir),
    updateBubbleResize: () => ipcRenderer.invoke('window:updateBubbleResize'),
    endBubbleResize: () => ipcRenderer.invoke('window:endBubbleResize'),
    showPetContextMenu: () => ipcRenderer.invoke('window:showPetContextMenu'),
    quitApp: () => ipcRenderer.invoke('window:quitApp')
  },
  on: {
    dataChanged: (cb) => subscribe('data:changed', cb),
    aiStream: (cb) => subscribe('ai:stream', cb),
    petNotification: (cb) => subscribe('pet:notification', cb),
    petStateChange: (cb) => subscribe('pet:state-change', cb),
    petPlayAction: (cb) => subscribe('pet:play-action', cb),
    petFocusInput: (cb) => subscribe('pet:focus-input', cb),
    petCollapse: (cb) => subscribe('pet:collapse', cb),
    mainNavigate: (cb) => subscribe('main:navigate', cb),
    focusState: (cb) => subscribe('focus:state', cb)
  }
}

contextBridge.exposeInMainWorld('deskPet', api)
