import type {
  AnnualHeatmapData,
  AppSettings,
  AiStreamChunkEvent,
  BrowserBridgeStatus,
  BrowserPageWatch,
  ChatMessage,
  Conversation,
  CustomReminder,
  DataChangedEvent,
  DayMaterials,
  FocusModePhase,
  FocusSessionState,
  FocusSummaryToday,
  JournalEntry,
  JournalType,
  MemoryItem,
  ModelProfile,
  MonthCalendarSummary,
  Note,
  PendingConfirmation,
  PetBubbleNotification,
  PetSkin,
  PetState,
  PromptItem,
  RepeatRule,
  SearchResult,
  Todo,
  TodoPriority,
  TodoStatus,
  TrashItem
} from './types'

export interface SaveEntryInput {
  id?: string
  type_id: string
  date: string
  title: string
  content: string
  is_private: boolean
  expected_updated_at?: number
}

export interface SaveEntryResult {
  entry: JournalEntry
  conflict?: boolean
  serverEntry?: JournalEntry
}

export interface CreateNoteInput {
  content: string
  pinned?: boolean
  is_private?: boolean
}

export interface UpdateNoteInput {
  id: string
  content?: string
  pinned?: boolean
  is_private?: boolean
}

export interface CreateTodoInput {
  title: string
  detail?: string
  priority?: TodoPriority
  due_date?: string | null
  due_time?: string | null
  parent_id?: string | null
  repeat_rule?: RepeatRule | null
  source_note_id?: string | null
  is_private?: boolean
}

export interface UpdateTodoInput {
  id: string
  title?: string
  detail?: string
  priority?: TodoPriority
  status?: TodoStatus
  due_date?: string | null
  due_time?: string | null
  repeat_rule?: RepeatRule | null
  is_private?: boolean
  sort_order?: number
}

export interface CompleteTodoResult {
  todo: Todo
  nextRecurringTodo?: Todo
  allSubtasksCompletedParentId?: string
}

export interface TransferImportResult {
  mergedCounts: Record<string, number>
  restoredAttachments: number
  restoredSkins: number
}

export interface DeskPetApi {
  // Journal types & entries
  journal: {
    listTypes: (includeArchived?: boolean) => Promise<JournalType[]>
    saveType: (input: Partial<JournalType> & { name: string }) => Promise<JournalType>
    archiveType: (id: string, archived: boolean) => Promise<void>
    deleteType: (id: string) => Promise<void>
    listEntriesByDate: (date: string) => Promise<JournalEntry[]>
    listRecentEntries: (limit?: number) => Promise<JournalEntry[]>
    getMonthSummary: (year: number, month: number) => Promise<MonthCalendarSummary>
    getDayMaterials: (date: string) => Promise<DayMaterials>
    saveEntry: (input: SaveEntryInput) => Promise<SaveEntryResult>
    deleteEntry: (id: string) => Promise<void>
    exportMarkdown: (options: { entryId?: string; startDate?: string; endDate?: string; typeId?: string }) => Promise<string | null>
  }

  // Notes
  notes: {
    list: (options?: { tag?: string; limit?: number; offset?: number }) => Promise<Note[]>
    listTags: () => Promise<Array<{ tag: string; count: number }>>
    create: (input: CreateNoteInput) => Promise<Note>
    update: (input: UpdateNoteInput) => Promise<Note>
    delete: (id: string) => Promise<void>
    convertToTodo: (noteId: string) => Promise<Todo>
    appendToJournal: (noteId: string, date: string, typeId: string) => Promise<JournalEntry>
  }

  // Todos
  todos: {
    list: (view: 'today' | 'upcoming' | 'inbox' | 'completed' | 'all') => Promise<Todo[]>
    create: (input: CreateTodoInput) => Promise<Todo>
    update: (input: UpdateTodoInput) => Promise<Todo>
    complete: (id: string, completed: boolean) => Promise<CompleteTodoResult>
    delete: (id: string) => Promise<void>
    snooze: (id: string, minutes: number) => Promise<Todo>
  }

  // Global search
  search: {
    query: (keyword: string) => Promise<SearchResult>
  }

  // Trash (recycle bin)
  trash: {
    list: () => Promise<TrashItem[]>
    restore: (entity: 'entry' | 'note' | 'todo', id: string) => Promise<void>
    permanentDelete: (entity: 'entry' | 'note' | 'todo', id: string) => Promise<void>
    emptyAll: () => Promise<void>
  }

  // Attachments (images / screenshots)
  attachments: {
    saveFromBuffer: (data: Uint8Array, mimeType: string) => Promise<{ assetUrl: string; filename: string }>
    pickAndSaveImage: () => Promise<{ assetUrl: string; filename: string } | null>
  }

  // Export / Import / Backup
  transfer: {
    exportZip: (includeSkins: boolean) => Promise<string | null>
    importZip: () => Promise<TransferImportResult | null>
    openBackupDir: () => Promise<void>
    getDataDir: () => Promise<string>
    openDataDir: () => Promise<void>
  }

  // Skins
  skins: {
    list: () => Promise<PetSkin[]>
    importSkinZipOrDir: () => Promise<PetSkin | null>
    createFromImage: (name: string) => Promise<PetSkin | null>
    createDiySkin: (input: {
      name: string
      motion_preset?: 'bouncy' | 'gentle' | 'floating' | 'calm'
      persona_id?: string
      states: Partial<
        Record<
          PetState,
          {
            ext: string
            data: Uint8Array
            type: 'image' | 'video'
            chromaKey?: boolean
            chromaTolerance?: number
            chromaColor?: [number, number, number]
          }
        >
      >
      custom_actions?: Array<{
        id?: string
        name: string
        ext: string
        data: Uint8Array
        type: 'image' | 'video'
        chromaKey?: boolean
        chromaTolerance?: number
        chromaColor?: [number, number, number]
      }>
    }) => Promise<PetSkin>
    updateDiySkin: (input: {
      skinId: string
      name: string
      motion_preset?: 'bouncy' | 'gentle' | 'floating' | 'calm'
      persona_id?: string
      states: Partial<
        Record<
          PetState,
          | {
              ext: string
              data: Uint8Array
              type: 'image' | 'video'
              chromaKey?: boolean
              chromaTolerance?: number
              chromaColor?: [number, number, number]
            }
          | {
              keepExisting: true
              chromaKey?: boolean
              chromaTolerance?: number
              chromaColor?: [number, number, number]
            }
          | { clear: true }
        >
      >
      custom_actions?: Array<
        | {
            id?: string
            name: string
            ext: string
            data: Uint8Array
            type: 'image' | 'video'
            chromaKey?: boolean
            chromaTolerance?: number
            chromaColor?: [number, number, number]
          }
        | {
            id: string
            name: string
            keepExisting: true
            chromaKey?: boolean
            chromaTolerance?: number
            chromaColor?: [number, number, number]
          }
      >
    }) => Promise<PetSkin>
    exportSkinZip: (skinId: string) => Promise<string | null>
    deleteSkin: (skinId: string) => Promise<void>
  }

  // Custom Reminders
  reminders: {
    list: () => Promise<CustomReminder[]>
    save: (input: Partial<CustomReminder> & { name: string }) => Promise<CustomReminder>
    delete: (id: string) => Promise<void>
    triggerNotificationAction: (notificationId: string, actionId: string, payload?: Record<string, unknown>) => Promise<void>
  }

  // Prompts & Settings
  prompts: {
    list: () => Promise<PromptItem[]>
    save: (input: Partial<PromptItem> & { kind: 'persona' | 'scene'; name: string; content: string }) => Promise<PromptItem>
    resetBuiltin: (id: string) => Promise<PromptItem>
    delete: (id: string) => Promise<void>
    testRun: (scene: string, customContent?: string) => Promise<string>
  }

  // Long-term Memories (MEMORY.md core profile)
  memories: {
    getProfile: () => Promise<{ content: string; updated_at: number }>
    saveProfile: (content: string) => Promise<{ content: string; updated_at: number }>
    clearProfile: () => Promise<void>
    refreshFromHistory: () => Promise<{ content: string; updated_at: number }>
  }

  settings: {
    get: () => Promise<AppSettings>
    update: (patch: Partial<AppSettings> & { api_key?: string }) => Promise<AppSettings>
    saveModelProfile: (input: {
      id?: string
      name: string
      protocol: AppSettings['model_protocol']
      base_url: string
      model_name: string
      api_key?: string
      activate?: boolean
    }) => Promise<AppSettings>
    activateModelProfile: (id: string) => Promise<AppSettings>
    deleteModelProfile: (id: string) => Promise<AppSettings>
    testModelConnection: (override?: {
      protocol?: AppSettings['model_protocol']
      baseUrl?: string
      apiKey?: string
      model?: string
      profileId?: string
    }) => Promise<{
      ok: boolean
      supportsTools: boolean
      message: string
    }>
    listModels: (override?: {
      protocol?: AppSettings['model_protocol']
      baseUrl?: string
      apiKey?: string
      profileId?: string
    }) => Promise<{ ok: boolean; models: string[]; message?: string }>
  }

  // AI & Conversations
  ai: {
    listConversations: () => Promise<Conversation[]>
    getMessages: (conversationId: string) => Promise<ChatMessage[]>
    deleteConversation: (conversationId: string) => Promise<void>
    sendChat: (input: { conversationId?: string; message: string }) => Promise<{ conversationId: string; messageId: string }>
    stopStream: (conversationId: string) => Promise<void>
    runScene: (input: {
      scene: 'draft_journal' | 'range_summary' | 'organize_notes' | 'extract_todos' | 'breakdown_todo'
      params: Record<string, unknown>
    }) => Promise<{ text: string; createdIds?: string[]; entry?: JournalEntry; note?: Note; todos?: Todo[] }>
    undoAction: (entity: 'note' | 'todo' | 'entry' | 'reminder' | 'memory', entityId: string) => Promise<void>
    resolveConfirmation: (confirmationId: string, approved: boolean) => Promise<PendingConfirmation>
  }

  // Browser Bridge & Page Watch
  browser: {
    getStatus: () => Promise<BrowserBridgeStatus>
    openExtensionDir: () => Promise<void>
    openWatchLogin: (url: string) => Promise<void>
    saveWatch: (
      input: Partial<Omit<BrowserPageWatch, 'browser'>> & {
        name: string
        url: string
        browser?: 'builtin' | 'chrome' | 'edge' | null | ''
      }
    ) => Promise<BrowserPageWatch>
    deleteWatch: (id: string) => Promise<void>
    checkWatchNow: (id: string) => Promise<{ ok: boolean; triggered: boolean; message: string }>
  }

  // Focus / Pomodoro timer
  focus: {
    getState: () => Promise<FocusSessionState>
    getTodaySummary: () => Promise<FocusSummaryToday>
    getAnnualHeatmap: () => Promise<AnnualHeatmapData>
    start: (options: {
      minutes: number
      label?: string
      todoId?: string | null
      phase?: Exclude<FocusModePhase, 'idle'>
    }) => Promise<FocusSessionState>
    togglePause: () => Promise<FocusSessionState>
    stop: () => Promise<FocusSessionState>
  }

  // Window & Pet Controls
  window: {
    openMain: (route?: string) => Promise<void>
    togglePet: (visible?: boolean) => Promise<void>
    setPetExpanded: (expanded: boolean) => Promise<void>
    setPetToast: (active: boolean) => Promise<void>
    setPetIgnoreMouse: (ignore: boolean, bypassClickThrough?: boolean) => Promise<void>
    setPetEdgeHover: (hovered: boolean) => Promise<void>
    startPetDrag: () => Promise<void>
    updatePetDrag: () => Promise<void>
    endPetDrag: () => Promise<void>
    nudgePetPosition: (dx: number) => Promise<{ moved: boolean; hitEdge: boolean }>
    startBubbleResize: (dir: 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se') => Promise<void>
    updateBubbleResize: () => Promise<void>
    endBubbleResize: () => Promise<void>
    showPetContextMenu: () => Promise<void>
    quitApp: () => Promise<void>
  }

  // Events from Main -> Renderer
  on: {
    dataChanged: (cb: (event: DataChangedEvent) => void) => () => void
    aiStream: (cb: (event: AiStreamChunkEvent) => void) => () => void
    petNotification: (cb: (notification: PetBubbleNotification) => void) => () => void
    petStateChange: (cb: (state: PetState) => void) => () => void
    petPlayAction: (cb: (actionName: string) => void) => () => void
    petFocusInput: (cb: (mode?: 'ask' | 'note' | 'todo') => void) => () => void
    petCollapse: (cb: () => void) => () => void
    mainNavigate: (cb: (route: string) => void) => () => void
    focusState: (cb: (state: FocusSessionState) => void) => () => void
  }
}
