import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Globe,
  Lock,
  Pencil,
  Plus,
  Repeat,
  Sparkles,
  Trash2
} from 'lucide-react'
import { formatLocalDate } from '@shared/date'
import type {
  AppSettings,
  BrowserBridgeStatus,
  CustomReminder,
  RepeatRule,
  Todo,
  TodoPriority
} from '@shared/types'
import { AppleSelect } from '@renderer/shared/AppleSelect'
import { TimePicker } from '@renderer/shared/TimePicker'
import { ConfirmDialog } from '@renderer/shared/ConfirmDialog'

type PageTab = 'todos' | 'schedules'

const PRIORITY_COLORS: Record<TodoPriority, string> = {
  none: 'transparent',
  low: '#34C759',
  medium: '#FF9500',
  high: '#FF3B30'
}

export function TodosPage({
  refreshKey,
  section = 'todos',
  prefillWatchRequest,
  onConsumedPrefill
}: {
  refreshKey: number
  section?: PageTab
  prefillWatchRequest?: {
    prefillWatch?: { name: string; url: string }
    nonce: number
  } | null
  onConsumedPrefill?: () => void
}) {
  const tab: PageTab = section
  const [todos, setTodos] = useState<Todo[]>([])
  const [reminders, setReminders] = useState<CustomReminder[]>([])
  const [browserStatus, setBrowserStatus] = useState<BrowserBridgeStatus | null>(null)
  const [appSettings, setAppSettings] = useState<AppSettings | null>(null)
  const [showCompleted, setShowCompleted] = useState(false)

  // Web page watch state (unified inside 定时任务)
  const [editingWatchId, setEditingWatchId] = useState<string | null>(null)
  const [watchName, setWatchName] = useState('')
  const [watchUrl, setWatchUrl] = useState('')
  const [watchMode, setWatchMode] = useState<'keyword' | 'change' | 'ai'>('keyword')
  const [watchKeyword, setWatchKeyword] = useState('')
  const [watchInterval, setWatchInterval] = useState('60')
  const [watchBrowser, setWatchBrowser] = useState<'' | 'builtin' | 'chrome' | 'edge'>('builtin')
  const [watchAutoReload, setWatchAutoReload] = useState(false)
  const [watchPauseOnTrigger, setWatchPauseOnTrigger] = useState(false)
  const [checkingWatchId, setCheckingWatchId] = useState<string | null>(null)

  // Todo composer
  const [title, setTitle] = useState('')
  const [priority, setPriority] = useState<TodoPriority>('none')
  const [dueDate, setDueDate] = useState('')
  const [dueTime, setDueTime] = useState('')
  const [repeatType, setRepeatType] = useState<'none' | 'daily' | 'weekly' | 'monthly'>('none')

  const [subtaskParentId, setSubtaskParentId] = useState<string | null>(null)
  const [subtaskTitle, setSubtaskTitle] = useState('')
  const [promptParentId, setPromptParentId] = useState<string | null>(null)
  const [aiBusyId, setAiBusyId] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const toastTimerRef = useRef<number | null>(null)

  const showToast = (msg: string) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    setToast(msg)
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600)
  }

  // Inline edit todo
  const [editingTodoId, setEditingTodoId] = useState<string | null>(null)
  const [editTodoTitle, setEditTodoTitle] = useState('')
  const [editTodoDetail, setEditTodoDetail] = useState('')
  const [editTodoDate, setEditTodoDate] = useState('')
  const [editTodoTime, setEditTodoTime] = useState('')
  const [editTodoPriority, setEditTodoPriority] = useState<TodoPriority>('none')

  // Inline edit schedule
  const [editingRemId, setEditingRemId] = useState<string | null>(null)
  const [editRemName, setEditRemName] = useState('')
  const [editRemType, setEditRemType] = useState<'daily' | 'weekdays' | 'weekly' | 'once' | 'interval'>('daily')
  const [editRemDow, setEditRemDow] = useState(5)
  const [editRemOnceDate, setEditRemOnceDate] = useState(formatLocalDate(new Date()))
  const [editRemTime, setEditRemTime] = useState('12:00')
  const [editRemInterval, setEditRemInterval] = useState(60)
  const [editRemMode, setEditRemMode] = useState<'static' | 'ai'>('static')
  const [editRemTemplate, setEditRemTemplate] = useState('')
  const [pendingDelete, setPendingDelete] = useState<{
    kind: 'todo' | 'reminder' | 'browserWatch'
    id: string
    label: string
  } | null>(null)

  // Scheduled task composer
  const [remName, setRemName] = useState('')
  const [remType, setRemType] = useState<'daily' | 'weekdays' | 'weekly' | 'once' | 'interval'>('daily')
  const [remDow, setRemDow] = useState(5)
  const [remOnceDate, setRemOnceDate] = useState(formatLocalDate(new Date()))
  const [remTime, setRemTime] = useState('12:00')
  const [remInterval, setRemInterval] = useState(60)
  const [remMode, setRemMode] = useState<'static' | 'ai'>('static')
  const [remTemplate, setRemTemplate] = useState('')

  const DOW_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

  const load = useCallback(async () => {
    const [allTodos, allReminders, brStatus, settingsData] = await Promise.all([
      window.deskPet.todos.list('all'),
      window.deskPet.reminders.list(),
      window.deskPet.browser.getStatus(),
      window.deskPet.settings.get()
    ])
    setTodos(allTodos)
    setReminders(allReminders)
    setBrowserStatus(brStatus)
    setAppSettings(settingsData)
  }, [])

  const patchReminderSettings = async (patch: Partial<AppSettings>) => {
    const next = await window.deskPet.settings.update(patch)
    setAppSettings(next)
    showToast('提醒规则已保存')
  }

  useEffect(() => {
    void load()
  }, [load, refreshKey])

  useEffect(() => {
    if (!prefillWatchRequest?.prefillWatch) return
    setEditingWatchId(null)
    setWatchName(prefillWatchRequest.prefillWatch.name)
    setWatchUrl(prefillWatchRequest.prefillWatch.url)
    onConsumedPrefill?.()
  }, [prefillWatchRequest, onConsumedPrefill])

  const buildRepeatRule = (): RepeatRule | null => {
    const base = dueDate ? new Date(`${dueDate}T00:00:00`) : new Date()
    if (repeatType === 'daily') return { frequency: 'daily' }
    if (repeatType === 'weekly') return { frequency: 'weekly', daysOfWeek: [base.getDay()] }
    if (repeatType === 'monthly') return { frequency: 'monthly', dayOfMonth: base.getDate() }
    return null
  }

  const handleCreateTodo = async () => {
    if (!title.trim()) return
    await window.deskPet.todos.create({
      title: title.trim(),
      priority,
      due_date: dueDate || (dueTime ? formatLocalDate(new Date()) : null),
      due_time: dueTime || null,
      repeat_rule: buildRepeatRule()
    })
    setTitle('')
    setPriority('none')
    setDueDate('')
    setDueTime('')
    setRepeatType('none')
    await load()
  }

  const handleCreateSchedule = async () => {
    if (!remName.trim()) return
    const safeInterval = Math.max(5, Math.min(720, Math.round(remInterval || 60)))
    const hasTime = remType === 'daily' || remType === 'weekdays' || remType === 'weekly' || remType === 'once'
    await window.deskPet.reminders.save({
      name: remName.trim(),
      enabled: true,
      schedule_type: remType,
      day_of_week: remType === 'weekly' ? remDow : null,
      once_date: remType === 'once' ? remOnceDate || formatLocalDate(new Date()) : null,
      time_of_day: hasTime ? remTime : null,
      interval_minutes: remType === 'interval' ? safeInterval : null,
      mode: remMode,
      include_context: remMode === 'ai',
      message_template: remTemplate.trim() || remName.trim()
    })
    setRemName('')
    setRemTemplate('')
    await load()
  }

  const handleToggle = async (todo: Todo) => {
    const res = await window.deskPet.todos.complete(todo.id, todo.status !== 'completed')
    if (res.allSubtasksCompletedParentId) {
      setPromptParentId(res.allSubtasksCompletedParentId)
    }
    await load()
  }

  const handleAddSubtask = async (parentId: string) => {
    if (!subtaskTitle.trim()) return
    await window.deskPet.todos.create({
      title: subtaskTitle.trim(),
      parent_id: parentId
    })
    setSubtaskTitle('')
    setSubtaskParentId(null)
    await load()
  }

  const handleBreakdown = async (todoId: string) => {
    setAiBusyId(todoId)
    try {
      await window.deskPet.ai.runScene({ scene: 'breakdown_todo', params: { todoId } })
      await load()
      showToast('AI 已拆解子任务')
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI 拆解失败'
      showToast(msg.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, ''))
    } finally {
      setAiBusyId(null)
    }
  }

  const pendingParents = todos.filter((t) => !t.parent_id && t.status === 'pending')
  const completedParents = todos.filter((t) => !t.parent_id && t.status === 'completed')
  const subtasksByParent = new Map<string, Todo[]>()
  for (const t of todos) {
    if (t.parent_id) {
      const list = subtasksByParent.get(t.parent_id) ?? []
      list.push(t)
      subtasksByParent.set(t.parent_id, list)
    }
  }

  const todayStr = formatLocalDate(new Date())

  const renderTodoCard = (todo: Todo) => {
    const subs = subtasksByParent.get(todo.id) ?? []
    const isOverdue = todo.status === 'pending' && todo.due_date && todo.due_date < todayStr
    const isEditing = editingTodoId === todo.id
    return (
      <div
        key={todo.id}
        className="rounded-2xl border p-3.5 transition-colors hover:border-[var(--border-strong)]"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}
      >
        {isEditing ? (
          <div className="space-y-2.5 text-xs">
            <input
              autoFocus
              value={editTodoTitle}
              onChange={(e) => setEditTodoTitle(e.target.value)}
              placeholder="待办标题"
              className="w-full px-3 py-1.5 rounded-xl border bg-transparent text-sm outline-none"
              style={{ borderColor: 'var(--border-strong)' }}
            />
            <textarea
              rows={2}
              value={editTodoDetail}
              onChange={(e) => setEditTodoDetail(e.target.value)}
              placeholder="备注"
              className="w-full px-3 py-1.5 rounded-xl border bg-transparent text-xs outline-none resize-none"
              style={{ borderColor: 'var(--border-hairline)' }}
            />
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 flex-wrap">
                <input
                  type="date"
                  value={editTodoDate}
                  onChange={(e) => setEditTodoDate(e.target.value)}
                  className="px-2.5 py-1.5 rounded-xl border bg-transparent text-xs tabular-nums"
                  style={{ borderColor: 'var(--border-strong)' }}
                />
                <TimePicker value={editTodoTime} onChange={setEditTodoTime} placeholder="提醒时间" />
                <AppleSelect
                  size="sm"
                  value={editTodoPriority}
                  onChange={setEditTodoPriority}
                  options={[
                    { value: 'none', label: '无优先级' },
                    { value: 'low', label: '低优先级' },
                    { value: 'medium', label: '中优先级' },
                    { value: 'high', label: '高优先级' }
                  ]}
                />
              </div>
              <div className="flex gap-1.5">
                <button
                  onClick={() => setEditingTodoId(null)}
                  className="btn-press px-3 py-1 rounded-lg border"
                  style={{ borderColor: 'var(--border-hairline)' }}
                >
                  取消
                </button>
                <button
                  onClick={async () => {
                    if (!editTodoTitle.trim()) return
                    await window.deskPet.todos.update({
                      id: todo.id,
                      title: editTodoTitle.trim(),
                      detail: editTodoDetail,
                      due_date: editTodoDate || (editTodoTime ? formatLocalDate(new Date()) : null),
                      due_time: editTodoTime || null,
                      priority: editTodoPriority
                    })
                    setEditingTodoId(null)
                    await load()
                  }}
                  className="btn-press px-3 py-1 rounded-lg text-white"
                  style={{ background: 'var(--accent)' }}
                >
                  保存
                </button>
              </div>
            </div>
          </div>
        ) : (
        <div className="flex items-start gap-3">
          <button
            onClick={() => void handleToggle(todo)}
            className="btn-press mt-0.5 w-5 h-5 rounded-full border flex items-center justify-center shrink-0"
            style={{
              borderColor:
                todo.status === 'completed'
                  ? 'var(--success)'
                  : todo.priority !== 'none'
                    ? PRIORITY_COLORS[todo.priority]
                    : 'var(--border-strong)',
              background: todo.status === 'completed' ? 'var(--success)' : 'transparent',
              color: '#FFF'
            }}
          >
            {todo.status === 'completed' && <Check size={12} strokeWidth={3} />}
          </button>

          <div className="flex-1 min-w-0">
            <div className={`text-sm font-medium ${todo.status === 'completed' ? 'line-through opacity-55' : ''}`}>
              {todo.title}
            </div>
            {todo.detail && (
              <p className="text-xs mt-0.5 whitespace-pre-wrap" style={{ color: 'var(--text-secondary)' }}>
                {todo.detail}
              </p>
            )}
            {(todo.due_date || todo.due_time || todo.repeat_rule || todo.is_private) && (
              <div
                className="flex items-center gap-2.5 mt-1.5 text-[11px] tabular-nums flex-wrap"
                style={{ color: 'var(--text-tertiary)' }}
              >
                {(todo.due_date || todo.due_time) && (
                  <span style={{ color: isOverdue ? 'var(--danger)' : undefined }}>
                    {todo.due_date || ''} {todo.due_time || ''}
                  </span>
                )}
                {todo.repeat_rule && (
                  <span className="flex items-center gap-0.5">
                    <Repeat size={11} />
                    {todo.repeat_rule.frequency === 'daily'
                      ? '每天'
                      : todo.repeat_rule.frequency === 'weekly'
                        ? '每周'
                        : '每月'}
                  </span>
                )}
                {todo.is_private && (
                  <span className="flex items-center gap-0.5" style={{ color: 'var(--warning)' }}>
                    <Lock size={11} /> 私密
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {todo.status === 'pending' && (
              <>
                <button
                  onClick={() => {
                    setEditingTodoId(todo.id)
                    setEditTodoTitle(todo.title)
                    setEditTodoDetail(todo.detail || '')
                    setEditTodoDate(todo.due_date || '')
                    setEditTodoTime(todo.due_time || '')
                    setEditTodoPriority(todo.priority)
                  }}
                  className="btn-press p-1.5 rounded-lg hover:bg-[var(--bg-subtle)]"
                  title="编辑待办"
                >
                  <Pencil size={13} />
                </button>
                <button
                  onClick={() => setSubtaskParentId(subtaskParentId === todo.id ? null : todo.id)}
                  className="btn-press px-2 py-1 rounded-lg text-[11px] hover:bg-[var(--bg-subtle)]"
                >
                  + 子任务
                </button>
                <button
                  disabled={aiBusyId === todo.id}
                  onClick={() => void handleBreakdown(todo.id)}
                  className="btn-press p-1.5 rounded-lg hover:bg-[var(--bg-subtle)]"
                  title="AI 拆解子任务"
                >
                  <Sparkles size={13} style={{ color: 'var(--accent)' }} />
                </button>
                {todo.due_time && (
                  <button
                    onClick={() => void window.deskPet.todos.snooze(todo.id, 30).then(load)}
                    className="btn-press p-1.5 rounded-lg hover:bg-[var(--bg-subtle)]"
                    title="推迟 30 分钟"
                  >
                    <Clock size={13} />
                  </button>
                )}
              </>
            )}
            <button
              onClick={() => setPendingDelete({ kind: 'todo', id: todo.id, label: todo.title })}
              className="btn-press p-1.5 rounded-lg hover:bg-[var(--bg-subtle)]"
              style={{ color: 'var(--danger)' }}
              title="删除"
            >
              <Trash2 size={13} />
            </button>
          </div>
        </div>
        )}

        {subs.length > 0 && (
          <div className="mt-2.5 ml-8 space-y-1.5 border-l pl-3" style={{ borderColor: 'var(--border-hairline)' }}>
            {subs.map((sub) => (
              <div key={sub.id} className="flex items-center justify-between gap-2 text-xs">
                <button onClick={() => void handleToggle(sub)} className="flex items-center gap-2 text-left">
                  <span
                    className="w-4 h-4 rounded-full border flex items-center justify-center"
                    style={{
                      borderColor: sub.status === 'completed' ? 'var(--success)' : 'var(--border-strong)',
                      background: sub.status === 'completed' ? 'var(--success)' : 'transparent',
                      color: '#FFF'
                    }}
                  >
                    {sub.status === 'completed' && <Check size={10} strokeWidth={3} />}
                  </span>
                  <span className={sub.status === 'completed' ? 'line-through opacity-55' : ''}>{sub.title}</span>
                </button>
                <button
                  onClick={() => void window.deskPet.todos.delete(sub.id).then(load)}
                  className="opacity-45 hover:opacity-100"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
        )}

        {subtaskParentId === todo.id && (
          <div className="mt-2.5 ml-8 flex items-center gap-2">
            <input
              autoFocus
              value={subtaskTitle}
              onChange={(e) => setSubtaskTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                if (e.key === 'Enter') void handleAddSubtask(todo.id)
              }}
              placeholder="输入子任务，回车添加"
              className="flex-1 text-xs px-2.5 py-1.5 rounded-lg border bg-transparent outline-none"
              style={{ borderColor: 'var(--border-strong)' }}
            />
            <button
              onClick={() => void handleAddSubtask(todo.id)}
              className="btn-press px-2.5 py-1.5 rounded-lg text-xs text-white"
              style={{ background: 'var(--accent)' }}
            >
              添加
            </button>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <header
        className="px-6 py-4 border-b flex items-center justify-between shrink-0"
        style={{ borderColor: 'var(--border-hairline)', background: 'var(--bg-surface)' }}
      >
        <h1 className="text-[18px] font-semibold tracking-tight">
          {tab === 'todos' ? '待办清单' : '定时与监控'}
        </h1>

        <div
          className="px-3 py-1 rounded-full text-xs tabular-nums"
          style={{ background: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
        >
          {tab === 'todos'
            ? `进行中 ${pendingParents.length} 项`
            : `${reminders.length} 个定时 · ${browserStatus?.watches.length ?? 0} 个网页监控`}
        </div>
      </header>

      <div className="flex-1 overflow-y-auto p-6 max-w-4xl w-full mx-auto space-y-4">
        {tab === 'todos' ? (
          <>
            {/* Unified Todo Creator */}
            <div
              className="rounded-2xl border p-4 space-y-3"
              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}
            >
              <div className="flex items-center gap-2">
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return
                    if (e.key === 'Enter') void handleCreateTodo()
                  }}
                  placeholder="添加一条待办，日期时间均可自由选填"
                  className="flex-1 text-sm bg-transparent outline-none"
                />
                <button
                  onClick={() => void handleCreateTodo()}
                  className="btn-press flex items-center gap-1 px-3.5 py-1.5 rounded-xl text-xs font-medium text-white"
                  style={{ background: 'var(--accent)' }}
                >
                  <Plus size={14} /> 添加
                </button>
              </div>

              <div className="flex items-center gap-2 flex-wrap text-xs" style={{ color: 'var(--text-secondary)' }}>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="px-3 py-1.5 rounded-xl border bg-transparent text-xs tabular-nums"
                  style={{ borderColor: 'var(--border-strong)' }}
                />
                <TimePicker value={dueTime} onChange={setDueTime} placeholder="提醒时间" />
                <AppleSelect
                  size="sm"
                  value={priority}
                  onChange={setPriority}
                  options={[
                    { value: 'none', label: '无优先级' },
                    { value: 'low', label: '低优先级' },
                    { value: 'medium', label: '中优先级' },
                    { value: 'high', label: '高优先级' }
                  ]}
                />
                <AppleSelect
                  size="sm"
                  value={repeatType}
                  onChange={setRepeatType}
                  options={[
                    { value: 'none', label: '不重复' },
                    { value: 'daily', label: '每天重复' },
                    { value: 'weekly', label: '每周重复' },
                    { value: 'monthly', label: '每月重复' }
                  ]}
                />
              </div>
            </div>

            {promptParentId && (
              <div
                className="px-4 py-2.5 rounded-xl text-xs flex items-center justify-between"
                style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                <span>该待办下的所有子任务都已完成，是否同时完成父任务？</span>
                <div className="flex gap-2">
                  <button
                    onClick={async () => {
                      await window.deskPet.todos.complete(promptParentId, true)
                      setPromptParentId(null)
                      await load()
                    }}
                    className="font-semibold underline"
                  >
                    完成父任务
                  </button>
                  <button onClick={() => setPromptParentId(null)} className="opacity-75">
                    暂不
                  </button>
                </div>
              </div>
            )}

            <div className="space-y-2">
              {pendingParents.map(renderTodoCard)}
              {pendingParents.length === 0 && (
                <div className="text-center py-10 text-xs" style={{ color: 'var(--text-tertiary)' }}>
                  暂无未完成待办
                </div>
              )}
            </div>

            {completedParents.length > 0 && (
              <div className="pt-2">
                <button
                  onClick={() => setShowCompleted((v) => !v)}
                  className="flex items-center gap-1.5 text-xs font-medium mb-2"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {showCompleted ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  已完成 ({completedParents.length})
                </button>
                {showCompleted && <div className="space-y-2">{completedParents.map(renderTodoCard)}</div>}
              </div>
            )}
          </>
        ) : (
          /* Scheduled Tasks / Recurring Automations */
          <>
            {appSettings && (
              <div
                className="rounded-2xl border p-4 space-y-3 text-xs"
                style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-sm font-semibold">提醒规则与免打扰</span>
                  <div className="flex items-center gap-4">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={appSettings.dnd_manual}
                        onChange={(e) => void patchReminderSettings({ dnd_manual: e.target.checked })}
                        className="accent-[var(--accent)]"
                      />
                      <span>立即免打扰</span>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={appSettings.dnd_enabled}
                        onChange={(e) => void patchReminderSettings({ dnd_enabled: e.target.checked })}
                        className="accent-[var(--accent)]"
                      />
                      <span>启用免打扰时段</span>
                    </label>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <label className="space-y-1">
                    <span style={{ color: 'var(--text-secondary)' }}>待办提前提醒（分钟）</span>
                    <input
                      type="number"
                      min={0}
                      max={120}
                      value={appSettings.todo_remind_before_min}
                      onChange={(e) =>
                        void patchReminderSettings({ todo_remind_before_min: Number(e.target.value) })
                      }
                      className="w-full px-2.5 py-1.5 rounded-xl border bg-transparent tabular-nums outline-none"
                      style={{ borderColor: 'var(--border-strong)' }}
                    />
                  </label>
                  <label className="space-y-1">
                    <span style={{ color: 'var(--text-secondary)' }}>免打扰开始</span>
                    <input
                      type="time"
                      value={appSettings.dnd_start}
                      onChange={(e) => void patchReminderSettings({ dnd_start: e.target.value })}
                      className="w-full px-2.5 py-1.5 rounded-xl border bg-transparent tabular-nums outline-none"
                      style={{ borderColor: 'var(--border-strong)' }}
                    />
                  </label>
                  <label className="space-y-1">
                    <span style={{ color: 'var(--text-secondary)' }}>免打扰结束</span>
                    <input
                      type="time"
                      value={appSettings.dnd_end}
                      onChange={(e) => void patchReminderSettings({ dnd_end: e.target.value })}
                      className="w-full px-2.5 py-1.5 rounded-xl border bg-transparent tabular-nums outline-none"
                      style={{ borderColor: 'var(--border-strong)' }}
                    />
                  </label>
                </div>
                <div
                  className="pt-2.5 border-t flex flex-wrap items-center justify-between gap-3"
                  style={{ borderColor: 'var(--border-hairline)' }}
                >
                  <div className="flex items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={appSettings.care_sedentary_enabled}
                        onChange={(e) =>
                          void patchReminderSettings({ care_sedentary_enabled: e.target.checked })
                        }
                        className="accent-[var(--accent)]"
                      />
                      <span>久坐关怀提醒</span>
                    </label>
                    <span style={{ color: 'var(--text-tertiary)' }}>每</span>
                    <input
                      type="number"
                      min={15}
                      max={240}
                      value={appSettings.care_sedentary_minutes}
                      onChange={(e) => {
                        const v = Math.max(15, Math.min(240, Math.round(Number(e.target.value) || 60)))
                        void patchReminderSettings({ care_sedentary_minutes: v })
                      }}
                      className="w-14 px-2 py-0.5 rounded-lg border bg-transparent text-center tabular-nums outline-none"
                      style={{ borderColor: 'var(--border-strong)' }}
                    />
                    <span style={{ color: 'var(--text-tertiary)' }}>分钟（本机活跃时长）</span>
                  </div>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={appSettings.care_late_night_enabled}
                      onChange={(e) =>
                        void patchReminderSettings({ care_late_night_enabled: e.target.checked })
                      }
                      className="accent-[var(--accent)]"
                    />
                    <span>熬夜关怀（23:30 后活跃提醒早睡）</span>
                  </label>
                </div>
              </div>
            )}

            <div
              className="rounded-2xl border p-4 space-y-3 text-xs"
              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}
            >
              <div className="flex items-center gap-2.5 flex-wrap">
                <input
                  value={remName}
                  onChange={(e) => setRemName(e.target.value)}
                  placeholder="任务名称"
                  className="flex-1 min-w-[160px] px-3 py-1.5 rounded-xl border bg-transparent text-xs outline-none"
                  style={{ borderColor: 'var(--border-strong)' }}
                />
                <AppleSelect
                  size="sm"
                  value={remType}
                  onChange={setRemType}
                  options={[
                    { value: 'daily', label: '每天定时' },
                    { value: 'weekdays', label: '工作日' },
                    { value: 'weekly', label: '每周定时' },
                    { value: 'once', label: '指定日期' },
                    { value: 'interval', label: '每隔 N 分钟' }
                  ]}
                  className="w-32"
                />
                {remType === 'weekly' && (
                  <AppleSelect
                    size="sm"
                    value={String(remDow)}
                    onChange={(v) => setRemDow(Number(v))}
                    options={DOW_LABELS.map((l, i) => ({ value: String(i), label: l }))}
                    className="w-24"
                  />
                )}
                {remType === 'once' && (
                  <input
                    type="date"
                    value={remOnceDate}
                    onChange={(e) => setRemOnceDate(e.target.value)}
                    className="px-2.5 py-1.5 rounded-xl border bg-transparent text-xs tabular-nums outline-none"
                    style={{ borderColor: 'var(--border-strong)' }}
                  />
                )}
                {remType !== 'interval' ? (
                  <TimePicker value={remTime} onChange={setRemTime} allowClear={false} />
                ) : (
                  <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border" style={{ borderColor: 'var(--border-strong)' }}>
                    <span>每</span>
                    <input
                      type="number"
                      min={5}
                      max={720}
                      value={remInterval}
                      onChange={(e) => setRemInterval(Number(e.target.value))}
                      className="w-14 bg-transparent outline-none tabular-nums text-center"
                    />
                    <span>分钟</span>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2.5">
                <AppleSelect
                  size="sm"
                  value={remMode}
                  onChange={setRemMode}
                  options={[
                    { value: 'static', label: '固定文案' },
                    { value: 'ai', label: 'AI 动态生成' }
                  ]}
                  className="w-32"
                />
                <input
                  value={remTemplate}
                  onChange={(e) => setRemTemplate(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return
                    if (e.key === 'Enter') void handleCreateSchedule()
                  }}
                  placeholder="输入提醒内容或 AI 指令"
                  className="flex-1 px-3 py-1.5 rounded-xl border bg-transparent text-xs outline-none"
                  style={{ borderColor: 'var(--border-strong)' }}
                />
                <button
                  onClick={() => void handleCreateSchedule()}
                  className="btn-press flex items-center gap-1 px-4 py-1.5 rounded-xl text-xs font-medium text-white"
                  style={{ background: 'var(--accent)' }}
                >
                  <Plus size={14} /> 新建
                </button>
              </div>
            </div>

            <div className="space-y-2">
              {reminders.map((r) => (
                <div
                  key={r.id}
                  className="rounded-2xl border p-4 transition-colors hover:border-[var(--border-strong)]"
                  style={{
                    background: 'var(--bg-surface)',
                    borderColor: 'var(--border-hairline)',
                    opacity: r.enabled || editingRemId === r.id ? 1 : 0.55
                  }}
                >
                  {editingRemId === r.id ? (
                    <div className="space-y-2.5 text-xs">
                      <div className="flex items-center gap-2 flex-wrap">
                        <input
                          value={editRemName}
                          onChange={(e) => setEditRemName(e.target.value)}
                          className="flex-1 min-w-[140px] px-2.5 py-1.5 rounded-xl border bg-transparent outline-none"
                          style={{ borderColor: 'var(--border-strong)' }}
                        />
                        <AppleSelect
                          size="sm"
                          value={editRemType}
                          onChange={setEditRemType}
                          options={[
                            { value: 'daily', label: '每天定时' },
                            { value: 'weekdays', label: '工作日' },
                            { value: 'weekly', label: '每周定时' },
                            { value: 'once', label: '指定日期' },
                            { value: 'interval', label: '每隔 N 分钟' }
                          ]}
                          className="w-32"
                        />
                        {editRemType === 'weekly' && (
                          <AppleSelect
                            size="sm"
                            value={String(editRemDow)}
                            onChange={(v) => setEditRemDow(Number(v))}
                            options={DOW_LABELS.map((l, i) => ({ value: String(i), label: l }))}
                            className="w-24"
                          />
                        )}
                        {editRemType === 'once' && (
                          <input
                            type="date"
                            value={editRemOnceDate}
                            onChange={(e) => setEditRemOnceDate(e.target.value)}
                            className="px-2.5 py-1.5 rounded-xl border bg-transparent text-xs tabular-nums outline-none"
                            style={{ borderColor: 'var(--border-strong)' }}
                          />
                        )}
                        {editRemType !== 'interval' ? (
                          <TimePicker value={editRemTime} onChange={setEditRemTime} allowClear={false} />
                        ) : (
                          <input
                            type="number"
                            min={5}
                            max={720}
                            value={editRemInterval}
                            onChange={(e) => setEditRemInterval(Number(e.target.value))}
                            className="w-24 px-2.5 py-1.5 rounded-xl border bg-transparent tabular-nums outline-none"
                            style={{ borderColor: 'var(--border-strong)' }}
                          />
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <AppleSelect
                          size="sm"
                          value={editRemMode}
                          onChange={setEditRemMode}
                          options={[
                            { value: 'static', label: '固定文案' },
                            { value: 'ai', label: 'AI 动态生成' }
                          ]}
                          className="w-32"
                        />
                        <input
                          value={editRemTemplate}
                          onChange={(e) => setEditRemTemplate(e.target.value)}
                          className="flex-1 px-2.5 py-1.5 rounded-xl border bg-transparent outline-none"
                          style={{ borderColor: 'var(--border-strong)' }}
                        />
                        <button
                          onClick={() => setEditingRemId(null)}
                          className="btn-press px-3 py-1.5 rounded-xl border"
                          style={{ borderColor: 'var(--border-hairline)' }}
                        >
                          取消
                        </button>
                        <button
                          onClick={async () => {
                            const safeInterval = Math.max(5, Math.min(720, Math.round(editRemInterval || 60)))
                            await window.deskPet.reminders.save({
                              ...r,
                              name: editRemName.trim() || r.name,
                              schedule_type: editRemType,
                              day_of_week: editRemType === 'weekly' ? editRemDow : null,
                              once_date: editRemType === 'once' ? editRemOnceDate || formatLocalDate(new Date()) : null,
                              time_of_day: editRemType !== 'interval' ? editRemTime : null,
                              interval_minutes: editRemType === 'interval' ? safeInterval : null,
                              mode: editRemMode,
                              include_context: editRemMode === 'ai',
                              message_template: editRemTemplate
                            })
                            setEditingRemId(null)
                            await load()
                          }}
                          className="btn-press px-3 py-1.5 rounded-xl text-white"
                          style={{ background: 'var(--accent)' }}
                        >
                          保存
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-sm font-medium">
                          <Clock size={14} style={{ color: 'var(--accent)' }} />
                          <span>{r.name}</span>
                          <span
                            className="text-[11px] px-2 py-0.5 rounded-full tabular-nums font-normal"
                            style={{ background: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                          >
                            {r.schedule_type === 'daily'
                              ? `每天 ${r.time_of_day}`
                              : r.schedule_type === 'weekdays'
                                ? `工作日 ${r.time_of_day}`
                                : r.schedule_type === 'weekly'
                                  ? `每${DOW_LABELS[r.day_of_week ?? 5]} ${r.time_of_day}`
                                  : r.schedule_type === 'once'
                                    ? `${r.once_date || ''} ${r.time_of_day}`
                                    : `每 ${r.interval_minutes} 分钟`}
                          </span>
                          <span
                            className="text-[11px] px-2 py-0.5 rounded-full font-normal"
                            style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                          >
                            {r.mode === 'ai' ? 'AI 生成' : '固定文案'}
                          </span>
                        </div>
                        <p className="text-xs mt-1 truncate" style={{ color: 'var(--text-secondary)' }}>
                          {r.message_template}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          onClick={() => {
                            setEditingRemId(r.id)
                            setEditRemName(r.name)
                            setEditRemType(r.schedule_type)
                            setEditRemDow(r.day_of_week ?? 5)
                            setEditRemOnceDate(r.once_date || formatLocalDate(new Date()))
                            setEditRemTime(r.time_of_day || '12:00')
                            setEditRemInterval(r.interval_minutes || 60)
                            setEditRemMode(r.mode)
                            setEditRemTemplate(r.message_template)
                          }}
                          className="btn-press p-1.5 rounded-lg hover:bg-[var(--bg-subtle)]"
                          title="编辑定时任务"
                        >
                          <Pencil size={13} />
                        </button>
                        <input
                          type="checkbox"
                          checked={r.enabled}
                          onChange={(e) =>
                            void window.deskPet.reminders.save({ ...r, enabled: e.target.checked }).then(load)
                          }
                          className="w-4 h-4 accent-[var(--accent)]"
                        />
                        <button
                          onClick={() => setPendingDelete({ kind: 'reminder', id: r.id, label: r.name })}
                          className="btn-press p-1.5 rounded-lg hover:bg-[var(--bg-subtle)]"
                          style={{ color: 'var(--danger)' }}
                          title="删除"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
              {reminders.length === 0 && (
                <div className="text-center py-6 text-xs" style={{ color: 'var(--text-tertiary)' }}>
                  还没有定时提醒，可以在上方自由添加喝水、休息、工作复盘等任务
                </div>
              )}
            </div>

            {/* Unified Web Page Monitoring Section */}
            <div
              className="rounded-2xl border p-4 space-y-3 mt-4"
              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Globe size={15} style={{ color: 'var(--accent)' }} />
                  <span className="text-sm font-semibold">网页监控任务</span>
                  <span
                    className="text-[11px] px-2 py-0.5 rounded-full"
                    style={{
                      background: 'rgba(40,167,69,0.12)',
                      color: 'var(--success)'
                    }}
                  >
                    {(browserStatus?.clients.length ?? 0) > 0
                      ? `已连接 ${browserStatus!.clients.map((c) => c.browser).join('、')} · 内置后台可用`
                      : '内置后台就绪（免开浏览器）'}
                  </span>
                </div>
                <span className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                  支持关键词 / 内容变化 / AI 条件判断
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <input
                  value={watchName}
                  onChange={(e) => setWatchName(e.target.value)}
                  placeholder="监控名称"
                  className="px-3 py-1.5 rounded-xl border bg-transparent outline-none"
                  style={{ borderColor: 'var(--border-strong)' }}
                />
                <input
                  value={watchUrl}
                  onChange={(e) => setWatchUrl(e.target.value)}
                  placeholder="网页地址 https://..."
                  className="px-3 py-1.5 rounded-xl border bg-transparent outline-none"
                  style={{ borderColor: 'var(--border-strong)' }}
                />
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <AppleSelect
                  size="sm"
                  value={watchMode}
                  onChange={(v) => setWatchMode(v as 'keyword' | 'change' | 'ai')}
                  options={[
                    { value: 'keyword', label: '出现关键词时提醒' },
                    { value: 'change', label: '页面内容变化时提醒' },
                    { value: 'ai', label: 'AI 条件判断提醒' }
                  ]}
                  className="w-40"
                />
                {(watchMode === 'keyword' || watchMode === 'ai') && (
                  <input
                    value={watchKeyword}
                    onChange={(e) => setWatchKeyword(e.target.value)}
                    placeholder={
                      watchMode === 'ai'
                        ? '输入 AI 判断条件'
                        : '输入监控关键词'
                    }
                    className="px-3 py-1.5 rounded-xl border bg-transparent flex-1 min-w-[160px] outline-none"
                    style={{ borderColor: 'var(--border-strong)' }}
                  />
                )}
                <AppleSelect
                  size="sm"
                  value={watchBrowser}
                  onChange={(v) => setWatchBrowser(v as '' | 'builtin' | 'chrome' | 'edge')}
                  options={[
                    { value: 'builtin', label: '内置后台' },
                    { value: '', label: '自动选择' },
                    { value: 'chrome', label: '仅 Chrome' },
                    { value: 'edge', label: '仅 Edge' }
                  ]}
                  className="w-28"
                />
                <div className="flex items-center gap-1" style={{ color: 'var(--text-secondary)' }}>
                  <span>每</span>
                  <input
                    type="number"
                    min={15}
                    max={3600}
                    value={watchInterval}
                    onChange={(e) => setWatchInterval(e.target.value)}
                    onBlur={() => {
                      const n = Math.max(15, Math.min(3600, Math.round(Number(watchInterval) || 60)))
                      setWatchInterval(String(n))
                    }}
                    className="w-14 px-2 py-1 rounded-xl border bg-transparent text-center tabular-nums outline-none"
                    style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
                  />
                  <span>秒</span>
                </div>
                <button
                  onClick={async () => {
                    if (!watchName.trim() || !watchUrl.trim()) {
                      showToast('请填写监控名称和网址')
                      return
                    }
                    if (!/^https?:\/\//i.test(watchUrl.trim())) {
                      showToast('监控网址必须以 http:// 或 https:// 开头')
                      return
                    }
                    if ((watchMode === 'keyword' || watchMode === 'ai') && !watchKeyword.trim()) {
                      showToast(watchMode === 'ai' ? '请填写 AI 判断条件' : '请填写监控关键词')
                      return
                    }
                    const clampedInterval = Math.max(
                      15,
                      Math.min(3600, Math.round(Number(watchInterval) || 60))
                    )
                    const existingEditing = editingWatchId
                      ? browserStatus?.watches.find((w) => w.id === editingWatchId)
                      : undefined
                    try {
                      await window.deskPet.browser.saveWatch({
                        id: editingWatchId ?? undefined,
                        name: watchName.trim(),
                        url: watchUrl.trim(),
                        mode: watchMode,
                        keyword: watchKeyword.trim(),
                        interval_sec: clampedInterval,
                        browser: watchBrowser || null,
                        auto_reload: watchAutoReload,
                        pause_on_trigger: watchPauseOnTrigger,
                        enabled: existingEditing ? existingEditing.enabled : true
                      })
                      const wasEditing = Boolean(editingWatchId)
                      setEditingWatchId(null)
                      setWatchName('')
                      setWatchUrl('')
                      setWatchKeyword('')
                      setWatchInterval('60')
                      setWatchBrowser('builtin')
                      setWatchAutoReload(false)
                      setWatchPauseOnTrigger(false)
                      await load()
                      showToast(wasEditing ? '已更新网页监控任务' : '已添加网页监控任务')
                    } catch (err) {
                      showToast(
                        err instanceof Error
                          ? err.message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, '')
                          : '保存失败'
                      )
                    }
                  }}
                  className="btn-press flex items-center gap-1 px-3.5 py-1.5 rounded-xl text-white font-medium"
                  style={{ background: 'var(--accent)' }}
                >
                  <Plus size={13} /> {editingWatchId ? '保存修改' : '添加监控'}
                </button>
                {editingWatchId && (
                  <button
                    onClick={() => {
                      setEditingWatchId(null)
                      setWatchName('')
                      setWatchUrl('')
                      setWatchKeyword('')
                      setWatchInterval('60')
                      setWatchBrowser('builtin')
                      setWatchAutoReload(false)
                      setWatchPauseOnTrigger(false)
                    }}
                    className="btn-press px-2.5 py-1.5 rounded-xl border"
                    style={{ borderColor: 'var(--border-strong)' }}
                  >
                    取消
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-5 text-xs" style={{ color: 'var(--text-secondary)' }}>
                {watchBrowser !== 'builtin' && (
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={watchAutoReload}
                      onChange={(e) => setWatchAutoReload(e.target.checked)}
                      className="w-3.5 h-3.5 accent-[var(--accent)]"
                    />
                    <span>检测时自动刷新已打开的同网址标签页</span>
                  </label>
                )}
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={watchPauseOnTrigger}
                    onChange={(e) => setWatchPauseOnTrigger(e.target.checked)}
                    className="w-3.5 h-3.5 accent-[var(--accent)]"
                  />
                  <span>触发提醒一次后自动暂停</span>
                </label>
                {watchBrowser === 'builtin' && (
                  <span className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                    内置静默渲染，无需打开外部浏览器；需登录的页面可在添加后点「登录网页」保存登录态
                  </span>
                )}
              </div>

              {(browserStatus?.watches.length ?? 0) === 0 ? (
                <div className="text-xs py-3 text-center" style={{ color: 'var(--text-tertiary)' }}>
                  暂无网页监控任务
                </div>
              ) : (
                <div className="space-y-2 pt-1">
                  {browserStatus!.watches.map((w) => (
                    <div
                      key={w.id}
                      className="rounded-xl border px-3.5 py-3 flex items-center justify-between gap-3"
                      style={{ borderColor: 'var(--border-hairline)', background: 'var(--bg-canvas)' }}
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-2 text-xs">
                          <input
                            type="checkbox"
                            checked={w.enabled}
                            onChange={async (e) => {
                              await window.deskPet.browser.saveWatch({
                                ...w,
                                enabled: e.target.checked
                              })
                              await load()
                            }}
                            className="w-3.5 h-3.5 accent-[var(--accent)]"
                          />
                          <span className="font-semibold truncate">{w.name}</span>
                          <span
                            className="px-1.5 py-0.5 rounded-md text-[10px]"
                            style={{ background: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                          >
                            {w.browser === 'builtin'
                              ? '内置后台 · '
                              : w.browser === 'chrome'
                                ? 'Chrome · '
                                : w.browser === 'edge'
                                  ? 'Edge · '
                                  : '自动 · '}
                            {w.mode === 'ai'
                              ? `AI 判断：${w.keyword.slice(0, 18)}`
                              : w.mode === 'keyword'
                                ? `关键词：${w.keyword}`
                                : '内容变化'}{' '}
                            · 每 {w.interval_sec}s
                            {w.browser !== 'builtin' && w.auto_reload ? ' · 自动刷新' : ''}
                            {w.pause_on_trigger ? ' · 触发后暂停' : ''}
                          </span>
                        </div>
                        <div className="text-[11px] truncate pl-5" style={{ color: 'var(--text-tertiary)' }}>
                          {w.url}
                        </div>
                        <div className="text-[11px] pl-5" style={{ color: 'var(--text-secondary)' }}>
                          状态：{w.last_status}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {(w.browser === 'builtin' || !w.browser) && (
                          <button
                            onClick={() => void window.deskPet.browser.openWatchLogin(w.url)}
                            className="btn-press px-2.5 py-1 rounded-lg text-[11px] border hover:bg-[var(--bg-subtle)]"
                            style={{ borderColor: 'var(--border-strong)', color: 'var(--text-secondary)' }}
                            title="打开内置登录窗口，登录一次后后台监控即可保持登录态"
                          >
                            登录网页
                          </button>
                        )}
                        <button
                          onClick={() => {
                            setEditingWatchId(w.id)
                            setWatchName(w.name)
                            setWatchUrl(w.url)
                            setWatchMode(w.mode)
                            setWatchKeyword(w.keyword)
                            setWatchInterval(String(w.interval_sec))
                            setWatchBrowser(w.browser ?? '')
                            setWatchAutoReload(w.auto_reload)
                            setWatchPauseOnTrigger(w.pause_on_trigger)
                          }}
                          className="btn-press px-2.5 py-1 rounded-lg text-[11px] border"
                          style={{ borderColor: 'var(--border-strong)' }}
                        >
                          编辑
                        </button>
                        <button
                          disabled={checkingWatchId === w.id}
                          onClick={async () => {
                            setCheckingWatchId(w.id)
                            try {
                              const res = await window.deskPet.browser.checkWatchNow(w.id)
                              showToast(res.message)
                              await load()
                            } catch (err) {
                              showToast(
                                err instanceof Error
                                  ? err.message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, '')
                                  : '检测失败'
                              )
                            } finally {
                              setCheckingWatchId(null)
                            }
                          }}
                          className="btn-press px-2.5 py-1 rounded-lg text-[11px] border"
                          style={{ borderColor: 'var(--border-strong)' }}
                        >
                          {checkingWatchId === w.id ? '检测中...' : '立即检测'}
                        </button>
                        <button
                          onClick={() =>
                            setPendingDelete({ kind: 'browserWatch', id: w.id, label: w.name })
                          }
                          className="btn-press p-1.5 rounded-lg hover:bg-[var(--bg-subtle)]"
                          style={{ color: 'var(--danger)' }}
                          title="删除监控"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={
          pendingDelete?.kind === 'todo'
            ? '移入回收站？'
            : pendingDelete?.kind === 'browserWatch'
              ? '删除网页监控？'
              : '删除定时任务？'
        }
        description={
          pendingDelete?.kind === 'todo'
            ? `待办「${pendingDelete.label}」将被移入回收站，可随时恢复。`
            : pendingDelete?.kind === 'browserWatch'
              ? `确定删除网页监控任务「${pendingDelete.label}」吗？`
              : `确定删除定时任务「${pendingDelete?.label ?? ''}」吗？`
        }
        confirmLabel={pendingDelete?.kind === 'todo' ? '移入回收站' : '确认删除'}
        onCancel={() => setPendingDelete(null)}
        onConfirm={async () => {
          const target = pendingDelete
          setPendingDelete(null)
          if (!target) return
          if (target.kind === 'todo') {
            await window.deskPet.todos.delete(target.id)
          } else if (target.kind === 'browserWatch') {
            await window.deskPet.browser.deleteWatch(target.id)
            if (editingWatchId === target.id) {
              setEditingWatchId(null)
              setWatchName('')
              setWatchUrl('')
              setWatchKeyword('')
              setWatchInterval('60')
              setWatchBrowser('builtin')
              setWatchAutoReload(false)
              setWatchPauseOnTrigger(false)
            }
          } else {
            await window.deskPet.reminders.delete(target.id)
          }
          await load()
        }}
      />
      {toast && (
        <div
          className="fixed bottom-5 right-5 px-3.5 py-2 rounded-xl text-xs font-medium text-white z-50"
          style={{ background: 'rgba(29,29,31,0.9)' }}
        >
          {toast}
        </div>
      )}
    </div>
  )
}
