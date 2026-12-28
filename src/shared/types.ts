export interface SyncableRecord {
  id: string
  created_at: number
  updated_at: number
  deleted_at: number | null
}

export interface JournalType extends SyncableRecord {
  name: string
  color: string
  template: string
  default_private: boolean
  remind_time: string | null // HH:mm
  archived: boolean
  sort_order: number
}

export interface JournalEntry extends SyncableRecord {
  type_id: string
  date: string // YYYY-MM-DD
  title: string
  content: string
  is_private: boolean
}

export interface Note extends SyncableRecord {
  content: string
  tags: string[]
  pinned: boolean
  is_private: boolean
}

export type TodoPriority = 'none' | 'low' | 'medium' | 'high'
export type TodoStatus = 'pending' | 'completed'

export type RepeatRule =
  | { frequency: 'daily' }
  | { frequency: 'weekly'; daysOfWeek: number[] } // 0 (Sun) - 6 (Sat)
  | { frequency: 'monthly'; dayOfMonth: number } // 1 - 31

export interface Todo extends SyncableRecord {
  title: string
  detail: string
  priority: TodoPriority
  status: TodoStatus
  due_date: string | null // YYYY-MM-DD
  due_time: string | null // HH:mm
  completed_at: number | null
  parent_id: string | null
  repeat_rule: RepeatRule | null
  source_note_id: string | null
  is_private: boolean
  sort_order: number
}

export interface Conversation extends SyncableRecord {
  title: string
}

export interface ToolCallRecord {
  id: string
  name: string
  arguments: string
}

export interface ChatMessage extends SyncableRecord {
  conversation_id: string
  role: 'user' | 'assistant' | 'tool'
  content: string
  tool_calls: ToolCallRecord[] | null
  tool_call_id: string | null
  sources?: DataSourceSummary | null
  undo_actions?: UndoAction[] | null
  pending_confirmations?: PendingConfirmation[] | null
}

export interface DataSourceSummary {
  entries: number
  notes: number
  todos: number
  skippedPrivate: number
  details: string[]
}

export interface UndoAction {
  id: string
  entity: 'note' | 'todo' | 'entry' | 'reminder' | 'memory'
  entity_id: string
  label: string
  undone?: boolean
}

export interface MemoryItem extends SyncableRecord {
  content: string
  category: 'preference' | 'project' | 'habit' | 'general'
}

export interface PendingConfirmation {
  id: string
  tool:
    | 'update_todo'
    | 'update_note'
    | 'update_entry'
    | 'update_reminder'
    | 'delete_todo'
    | 'delete_note'
    | 'delete_entry'
    | 'delete_reminder'
    | 'delete_memory'
    | 'browser_delete_watch'
    | 'browser_open_url'
    | 'browser_click'
    | 'browser_type'
    | 'browser_close_tab'
  entity_id: string
  title: string
  before: Record<string, unknown>
  after: Record<string, unknown>
  payload: Record<string, unknown>
  status: 'pending' | 'confirmed' | 'rejected'
}

export type PromptKind = 'persona' | 'scene'

export interface PromptItem extends SyncableRecord {
  kind: PromptKind
  scene: string | null
  name: string
  content: string
  is_builtin: boolean
}

export interface CustomReminder extends SyncableRecord {
  name: string
  enabled: boolean
  schedule_type: 'daily' | 'weekdays' | 'weekly' | 'once' | 'interval'
  day_of_week: number | null // 0 (Sun) - 6 (Sat), used when schedule_type === 'weekly'
  once_date: string | null // YYYY-MM-DD, used when schedule_type === 'once'
  time_of_day: string | null // HH:mm
  interval_minutes: number | null
  mode: 'static' | 'ai'
  include_context: boolean
  message_template: string
}

export interface AiLog {
  id: string
  message_id: string
  tool: string
  arguments: string
  result_summary: string
  confirmed: boolean | null
  created_at: number
}

export interface SettingRecord {
  key: string
  value: string
  updated_at: number
}

export type PetState =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'reminding'
  | 'happy'
  | 'sleeping'
  | 'offline'

export interface PetSkinStateAsset {
  type: 'builtin' | 'image' | 'sprite' | 'video'
  src?: string // relative path in skin dir or pet-skin:// url
  columns?: number
  rows?: number
  frameCount?: number
  fps?: number
  chromaKey?: boolean // background removal for video
  chromaTolerance?: number // 15-140, default 55
  chromaColor?: [number, number, number] // RGB background color to remove (defaults to auto/green)
}

export type PetMotionPreset = 'bouncy' | 'gentle' | 'floating' | 'calm'

export interface PetCustomAction {
  id: string
  name: string
  type: 'image' | 'video'
  src: string
  chromaKey?: boolean
  chromaTolerance?: number
  chromaColor?: [number, number, number]
}

export interface PetSkin {
  id: string
  name: string
  description: string
  author: string
  is_builtin: boolean
  builtin_variant?: 'mochi' | 'pixelcat' | 'spark'
  motion_preset?: PetMotionPreset
  persona_id?: string
  default_scale: number
  states: Partial<Record<PetState, PetSkinStateAsset>>
  custom_actions?: PetCustomAction[]
}

export interface PetBubbleNotification {
  id: string
  kind:
    | 'morning_brief'
    | 'todo_due'
    | 'journal_remind'
    | 'weekly_summary'
    | 'chitchat'
    | 'holiday'
    | 'custom'
    | 'missed_summary'
    | 'browser_watch'
    | 'focus_done'
    | 'focus_break_done'
  title: string
  body: string
  actions: Array<{
    id: string
    label: string
    kind: 'primary' | 'secondary' | 'ghost'
    payload?: Record<string, unknown>
  }>
  created_at: number
}

export type FocusModePhase = 'idle' | 'focus' | 'break'

export interface FocusSessionState {
  phase: FocusModePhase
  label: string
  todo_id: string | null
  duration_sec: number
  remaining_sec: number
  paused: boolean
  started_at: number | null
}

export interface FocusSummaryToday {
  count: number
  total_minutes: number
  sessions: Array<{ label: string; minutes: number; finished_at: number }>
}

export interface AnnualHeatmapData {
  days: Record<
    string,
    {
      entryCount: number
      focusMinutes: number
      focusCount: number
    }
  >
  totalActiveDays: number
  longestStreak: number
  totalFocusMinutes: number
  totalFocusSessions: number
  completedTodos: number
}

export interface TrashItem {
  entity: 'entry' | 'note' | 'todo'
  id: string
  title: string
  preview: string
  meta: string
  deleted_at: number
}

export interface SearchResult {
  entries: Array<JournalEntry & { type_name: string; type_color: string }>
  notes: Note[]
  todos: Todo[]
}

export interface DayMaterials {
  date: string
  notes: Note[]
  completedTodos: Todo[]
  duePendingTodos: Todo[]
}

export interface MonthCalendarSummary {
  year: number
  month: number // 1-12
  days: Record<
    string,
    {
      entryTypeColors: string[]
      entryCount: number
      dueTodoCount: number
    }
  >
  typeDayCounts: Record<string, number>
  totalActiveDays: number
  currentStreak: number
}

export type ModelProtocol = 'openai' | 'anthropic' | 'gemini'

export type AccentColor = 'blue' | 'pink' | 'purple' | 'green' | 'orange'

export interface ModelProfile {
  id: string
  name: string
  protocol: ModelProtocol
  base_url: string
  model_name: string
  has_api_key: boolean
}

export interface QuickPromptItem {
  id: string
  title: string
  prompt: string
}

export interface AppSettings {
  model_protocol: ModelProtocol
  model_base_url: string
  model_name: string
  has_api_key: boolean
  active_model_profile_id: string
  model_profiles: ModelProfile[]
  quick_prompts: QuickPromptItem[]
  pet_happy_lines: string[]
  user_name: string
  pet_name: string
  user_birthday: string // MM-DD or empty
  theme: 'system' | 'light' | 'dark'
  accent_color: AccentColor
  autostart: boolean
  pet_visible: boolean
  pet_skin_id: string
  pet_scale: number
  pet_autonomous_actions: boolean
  pet_edge_hide: boolean
  pet_click_through: boolean
  pet_click_through_shortcut: string
  pet_click_through_modifier: 'Alt' | 'Ctrl' | 'Shift'
  pet_note_shortcut: string
  pet_toggle_visible_shortcut: string
  pet_focus_shortcut: string
  focus_default_minutes: number
  focus_auto_log_journal: boolean
  care_sedentary_enabled: boolean
  care_sedentary_minutes: number
  care_late_night_enabled: boolean
  pet_shortcut: string
  dnd_enabled: boolean
  dnd_manual: boolean
  dnd_start: string // HH:mm
  dnd_end: string // HH:mm
  morning_brief_time: string // HH:mm
  todo_remind_before_min: number
  weekly_summary_enabled: boolean
  weekly_summary_day: number // 0-6, default 5 (Friday)
  weekly_summary_time: string // HH:mm
  chitchat_enabled: boolean
  snow_enabled: boolean
  browser_bridge_enabled: boolean
  browser_bridge_port: number
  browser_allow_actions: boolean
  browser_confirm_actions: boolean
  browser_watches_enabled: boolean
  auto_memory_enabled: boolean
  active_persona_id: string
}

export interface BrowserClientInfo {
  id: string
  browser: 'Chrome' | 'Edge' | 'Chromium'
  version: string
  connectedAt: number
  lastActiveAt: number
  activeTab?: {
    tabId: number
    title: string
    url: string
  }
}

export interface BrowserPageWatch {
  id: string
  name: string
  url: string
  browser?: 'builtin' | 'chrome' | 'edge'
  mode: 'keyword' | 'change' | 'ai'
  keyword: string
  interval_sec: number
  auto_reload: boolean
  pause_on_trigger: boolean
  enabled: boolean
  last_checked_at: number | null
  last_triggered_at: number | null
  last_excerpt: string
  last_status: string
  created_at: number
  updated_at: number
}

export interface BrowserBridgeStatus {
  running: boolean
  enabled: boolean
  watchesEnabled: boolean
  port: number
  preferredPort: number
  lastError: string | null
  extensionDir: string
  clients: BrowserClientInfo[]
  watches: BrowserPageWatch[]
}

export interface DataChangedEvent {
  scope: 'journal' | 'notes' | 'todos' | 'conversations' | 'prompts' | 'memories' | 'settings' | 'skins' | 'reminders' | 'browser' | 'all'
  entityId?: string
  updatedAt?: number
}

export interface AiStreamChunkEvent {
  conversationId: string
  messageId: string
  delta?: string
  toolStatus?: string
  done?: boolean
  error?: string
  finalMessage?: ChatMessage
}
