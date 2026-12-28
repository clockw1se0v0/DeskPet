import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Archive,
  BarChart3,
  Calendar as CalendarIcon,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  FilePlus2,
  Flame,
  ImagePlus,
  List,
  Loader2,
  Lock,
  Pencil,
  Plus,
  Save,
  SlidersHorizontal,
  Sparkles,
  StickyNote,
  Trash2,
  X
} from 'lucide-react'
import { formatLocalDate, getChineseLunarDayLabel, getTodayHolidayName } from '@shared/date'
import type { DayMaterials, JournalEntry, JournalType, MonthCalendarSummary } from '@shared/types'
import { MarkdownView } from '@renderer/shared/MarkdownView'
import { AppleSelect } from '@renderer/shared/AppleSelect'
import { ConfirmDialog } from '@renderer/shared/ConfirmDialog'
import { AnnualHeatmapModal } from '../components/AnnualHeatmapModal'
import {
  RichMarkdownEditor,
  type RichMarkdownEditorHandle
} from '@renderer/shared/RichMarkdownEditor'

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']
const MOD_KEY = /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent) ? '⌘' : 'Ctrl'
const TEMPLATE_HEADINGS = new Set(['今日所学', '疑问与延伸', '今日完成', '遇到的问题', '明日计划'])

function getEntryPreviewTitle(entry: JournalEntry, fallback = '空白记录', maxLen = 28): string {
  if (entry.title?.trim()) return entry.title.trim().slice(0, maxLen)
  const lines = entry.content
    .split('\n')
    .map((line) =>
      line
        .replace(/!\[[^\]]*\]\([^)]*\)/g, '[图片]')
        .replace(/^[\s#>*\-•+`]+/, '')
        .replace(/[*_`~]/g, '')
        .trim()
    )
    .filter((line) => line.length > 0 && line !== '-')
  const meaningful = lines.find((line) => !TEMPLATE_HEADINGS.has(line)) ?? lines[0]
  return meaningful ? meaningful.slice(0, maxLen) : fallback
}

export interface JournalJumpTarget {
  date: string
  entryId: string
  nonce: number
}

export function JournalPage({
  refreshKey,
  jumpTarget,
  monthSummaryLoading = false,
  onRunMonthSummary
}: {
  refreshKey: number
  jumpTarget?: JournalJumpTarget | null
  monthSummaryLoading?: boolean
  onRunMonthSummary?: (year: number, month: number) => void
}) {
  const todayStr = formatLocalDate(new Date())
  const [selectedDate, setSelectedDate] = useState(todayStr)
  const [viewYear, setViewYear] = useState(new Date().getFullYear())
  const [viewMonth, setViewMonth] = useState(new Date().getMonth() + 1)

  const [leftMode, setLeftMode] = useState<'calendar' | 'list'>('calendar')
  const [listFilter, setListFilter] = useState('')
  const [recentEntries, setRecentEntries] = useState<JournalEntry[]>([])
  const [types, setTypes] = useState<JournalType[]>([])
  const [userBirthday, setUserBirthday] = useState('')
  const [summary, setSummary] = useState<MonthCalendarSummary | null>(null)
  const [entries, setEntries] = useState<JournalEntry[]>([])
  const [dayMaterials, setDayMaterials] = useState<DayMaterials | null>(null)
  const [dayOverviewOpen, setDayOverviewOpen] = useState(true)

  const [activeId, setActiveId] = useState<string | null>(null)
  const [draftTitle, setDraftTitle] = useState('')
  const [draftContent, setDraftContent] = useState('')
  const [draftTypeId, setDraftTypeId] = useState('')
  const [draftPrivate, setDraftPrivate] = useState(false)
  const [expectedUpdatedAt, setExpectedUpdatedAt] = useState<number | undefined>(undefined)
  const [isEditing, setIsEditing] = useState(false)
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'conflict'>('idle')
  const [aiBusy, setAiBusy] = useState(false)
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null)
  const [heatmapOpen, setHeatmapOpen] = useState(false)
  const [typeManagerOpen, setTypeManagerOpen] = useState(false)
  const [newTypeName, setNewTypeName] = useState('')
  const [newTypeColor, setNewTypeColor] = useState('#0071E3')
  const [pendingDeleteType, setPendingDeleteType] = useState<JournalType | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  const saveTimerRef = useRef<number | null>(null)
  const dirtyRef = useRef(false)
  const loadSeqRef = useRef(0)
  const toastTimerRef = useRef<number | null>(null)
  const editorRef = useRef<RichMarkdownEditorHandle | null>(null)
  const draftStateRef = useRef({
    activeId: null as string | null,
    selectedDate: todayStr,
    draftTitle: '',
    draftContent: '',
    draftTypeId: '',
    draftPrivate: false,
    expectedUpdatedAt: undefined as number | undefined
  })
  draftStateRef.current = {
    activeId,
    selectedDate,
    draftTitle,
    draftContent,
    draftTypeId,
    draftPrivate,
    expectedUpdatedAt
  }

  const showToast = (msg: string) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    setToast(msg)
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600)
  }

  const loadData = useCallback(async () => {
    const seq = ++loadSeqRef.current
    const [tList, mSum, dayEntries, dayMat, appSettings, recent] = await Promise.all([
      window.deskPet.journal.listTypes(true),
      window.deskPet.journal.getMonthSummary(viewYear, viewMonth),
      window.deskPet.journal.listEntriesByDate(selectedDate),
      window.deskPet.journal.getDayMaterials(selectedDate),
      window.deskPet.settings.get(),
      window.deskPet.journal.listRecentEntries(80)
    ])
    if (seq !== loadSeqRef.current) return
    setTypes(tList)
    setUserBirthday(appSettings.user_birthday || '')
    setSummary(mSum)
    setEntries(dayEntries)
    setDayMaterials(dayMat)
    setRecentEntries(recent)

    if (!dirtyRef.current) {
      if (activeId) {
        const found = dayEntries.find((e) => e.id === activeId)
        if (found) {
          setDraftTitle(found.title)
          setDraftContent(found.content)
          setDraftTypeId(found.type_id)
          setDraftPrivate(found.is_private)
          setExpectedUpdatedAt(found.updated_at)
        } else if (dayEntries.length > 0) {
          const first = dayEntries[0]
          setActiveId(first.id)
          setDraftTitle(first.title)
          setDraftContent(first.content)
          setDraftTypeId(first.type_id)
          setDraftPrivate(first.is_private)
          setExpectedUpdatedAt(first.updated_at)
        } else {
          setActiveId(null)
        }
      } else if (dayEntries.length > 0) {
        const first = dayEntries[0]
        setActiveId(first.id)
        setDraftTitle(first.title)
        setDraftContent(first.content)
        setDraftTypeId(first.type_id)
        setDraftPrivate(first.is_private)
        setExpectedUpdatedAt(first.updated_at)
      }
    }
  }, [viewYear, viewMonth, selectedDate, activeId])

  useEffect(() => {
    void loadData()
  }, [loadData, refreshKey])

  const flushPendingSave = useCallback(async () => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    const cur = draftStateRef.current
    if (!dirtyRef.current || !cur.activeId || !cur.draftTypeId) return
    dirtyRef.current = false
    try {
      const res = await window.deskPet.journal.saveEntry({
        id: cur.activeId,
        type_id: cur.draftTypeId,
        date: cur.selectedDate,
        title: cur.draftTitle,
        content: cur.draftContent,
        is_private: cur.draftPrivate,
        expected_updated_at: cur.expectedUpdatedAt
      })
      if (res.conflict) {
        setSaveStatus('conflict')
      }
    } catch {
      setSaveStatus('idle')
    }
  }, [])

  useEffect(() => {
    if (!jumpTarget) return
    void (async () => {
      await flushPendingSave()
      const [yy, mm] = jumpTarget.date.split('-').map(Number)
      if (yy && mm) {
        setViewYear(yy)
        setViewMonth(mm)
      }
      dirtyRef.current = false
      setIsEditing(false)
      setSelectedDate(jumpTarget.date)
      setActiveId(jumpTarget.entryId)
    })()
  }, [jumpTarget, flushPendingSave])

  const selectEntry = (entry: JournalEntry) => {
    if (entry.id !== activeId) {
      void flushPendingSave()
    }
    dirtyRef.current = false
    setIsEditing(false)
    setActiveId(entry.id)
    setDraftTitle(entry.title)
    setDraftContent(entry.content)
    setDraftTypeId(entry.type_id)
    setDraftPrivate(entry.is_private)
    setExpectedUpdatedAt(entry.updated_at)
    setSaveStatus('idle')
  }

  const createNewEntry = async (typeId: string) => {
    await flushPendingSave()
    const t = types.find((x) => x.id === typeId) ?? types[0]
    if (!t) return
    const res = await window.deskPet.journal.saveEntry({
      type_id: t.id,
      date: selectedDate,
      title: '',
      content: t.template || '',
      is_private: t.default_private
    })
    dirtyRef.current = false
    setActiveId(res.entry.id)
    setDraftTitle(res.entry.title)
    setDraftContent(res.entry.content)
    setDraftTypeId(res.entry.type_id)
    setDraftPrivate(res.entry.is_private)
    setExpectedUpdatedAt(res.entry.updated_at)
    setIsEditing(true)
    await loadData()
  }

  const persistDraft = useCallback(
    async (
      id: string,
      typeId: string,
      title: string,
      content: string,
      isPrivate: boolean,
      force = false
    ) => {
      setSaveStatus('saving')
      try {
        const res = await window.deskPet.journal.saveEntry({
          id,
          type_id: typeId,
          date: selectedDate,
          title,
          content,
          is_private: isPrivate,
          expected_updated_at: force ? undefined : expectedUpdatedAt
        })
        if (res.conflict) {
          setSaveStatus('conflict')
          return false
        }
        dirtyRef.current = false
        setExpectedUpdatedAt(res.entry.updated_at)
        setSaveStatus('saved')
        setEntries((prev) => prev.map((e) => (e.id === res.entry.id ? res.entry : e)))
        return true
      } catch {
        setSaveStatus('idle')
        return false
      }
    },
    [selectedDate, expectedUpdatedAt]
  )

  useEffect(() => {
    return () => {
      void flushPendingSave()
    }
  }, [flushPendingSave])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        const cur = draftStateRef.current
        if (!cur.activeId || !cur.draftTypeId) return
        e.preventDefault()
        if (saveTimerRef.current) {
          window.clearTimeout(saveTimerRef.current)
          saveTimerRef.current = null
        }
        void persistDraft(
          cur.activeId,
          cur.draftTypeId,
          cur.draftTitle,
          cur.draftContent,
          cur.draftPrivate
        ).then((ok) => {
          void loadData()
          if (ok) showToast('已保存')
        })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [persistDraft, loadData])

  const scheduleAutosave = (
    nextTitle: string,
    nextContent: string,
    nextTypeId: string,
    nextPrivate: boolean
  ) => {
    if (!activeId) return
    dirtyRef.current = true
    setSaveStatus('idle')
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
    saveTimerRef.current = window.setTimeout(() => {
      void persistDraft(activeId, nextTypeId, nextTitle, nextContent, nextPrivate)
    }, 800)
  }

  const insertAtCursor = (snippet: string) => {
    if (editorRef.current && isEditing) {
      editorRef.current.insertText(snippet)
    } else {
      const next = draftContent ? `${draftContent}\n${snippet}` : snippet
      setDraftContent(next)
      setIsEditing(true)
      scheduleAutosave(draftTitle, next, draftTypeId, draftPrivate)
    }
  }

  const handlePickImage = async () => {
    const saved = await window.deskPet.attachments.pickAndSaveImage()
    if (saved) {
      if (editorRef.current && isEditing) {
        editorRef.current.insertImage(saved.assetUrl, '图片')
      } else {
        insertAtCursor(`\n![图片](${saved.assetUrl})\n`)
      }
    }
  }

  const handleAiDraft = async (typeId: string) => {
    setAiBusy(true)
    try {
      const res = await window.deskPet.ai.runScene({
        scene: 'draft_journal',
        params: { date: selectedDate, typeId }
      })
      if (res.entry) {
        selectEntry(res.entry)
        setIsEditing(true)
        await loadData()
        showToast('AI 已起草新记录')
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'AI 起草失败')
    } finally {
      setAiBusy(false)
    }
  }

  const handleMonthSummary = () => {
    onRunMonthSummary?.(viewYear, viewMonth)
  }

  // Build calendar grid matching actual week rows (5 or 6 rows) to avoid unnecessary empty row gap
  const firstDayOfWeek = new Date(viewYear, viewMonth - 1, 1).getDay()
  const daysInMonth = new Date(viewYear, viewMonth, 0).getDate()
  const cells: Array<number | null> = [
    ...Array.from({ length: firstDayOfWeek }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1)
  ]
  const totalCells = Math.ceil(cells.length / 7) * 7
  while (cells.length < totalCells) {
    cells.push(null)
  }

  const activeTypes = types.filter((t) => !t.archived)
  const typeMap = new Map(types.map((t) => [t.id, t]))

  const dayPendingTodos = dayMaterials?.duePendingTodos ?? []
  const dayCompletedTodos = dayMaterials?.completedTodos ?? []
  const dayNotes = dayMaterials?.notes ?? []
  const dayItemsCount = dayPendingTodos.length + dayCompletedTodos.length + dayNotes.length

  const toggleDayTodo = async (todoId: string, completed: boolean) => {
    await window.deskPet.todos.complete(todoId, completed)
    await loadData()
    showToast(completed ? '已完成待办' : '已恢复为未完成')
  }

  const shiftMonth = (delta: number) => {
    const d = new Date(viewYear, viewMonth - 1 + delta, 1)
    setViewYear(d.getFullYear())
    setViewMonth(d.getMonth() + 1)
  }

  return (
    <div className="flex h-full overflow-hidden">
      {/* Left Calendar / List Column */}
      <aside
        className="w-[304px] shrink-0 border-r flex flex-col p-4 overflow-y-auto scroll-stable"
        style={{ borderColor: 'var(--border-hairline)', background: 'var(--bg-surface)' }}
      >
        {/* Mode Switcher: Calendar vs List */}
        <div className="flex p-1 rounded-xl gap-0.5 mb-3" style={{ background: 'var(--bg-subtle)' }}>
          <button
            onClick={() => setLeftMode('calendar')}
            className="btn-press flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-medium"
            style={{
              background: leftMode === 'calendar' ? 'var(--bg-surface)' : 'transparent',
              color: leftMode === 'calendar' ? 'var(--text-primary)' : 'var(--text-secondary)',
              boxShadow: leftMode === 'calendar' ? 'var(--shadow-sm)' : 'none'
            }}
          >
            <CalendarIcon size={13} /> 日历
          </button>
          <button
            onClick={() => setLeftMode('list')}
            className="btn-press flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-medium"
            style={{
              background: leftMode === 'list' ? 'var(--bg-surface)' : 'transparent',
              color: leftMode === 'list' ? 'var(--text-primary)' : 'var(--text-secondary)',
              boxShadow: leftMode === 'list' ? 'var(--shadow-sm)' : 'none'
            }}
          >
            <List size={13} /> 记录列表 ({recentEntries.length})
          </button>
        </div>

        {leftMode === 'list' ? (
          <div className="space-y-2 flex-1 flex flex-col min-h-0">
            <input
              value={listFilter}
              onChange={(e) => setListFilter(e.target.value)}
              placeholder="筛选历史记录..."
              className="w-full px-3 py-1.5 rounded-xl border bg-transparent text-xs outline-none focus:border-[var(--accent)]"
              style={{ borderColor: 'var(--border-hairline)' }}
            />
            <div className="space-y-1.5 flex-1 overflow-y-auto">
            {recentEntries
              .filter((item) => {
                const q = listFilter.trim().toLowerCase()
                if (!q) return true
                const tName = typeMap.get(item.type_id)?.name ?? ''
                return (
                  item.title.toLowerCase().includes(q) ||
                  item.content.toLowerCase().includes(q) ||
                  item.date.includes(q) ||
                  tName.toLowerCase().includes(q)
                )
              })
              .map((item) => {
              const t = typeMap.get(item.type_id)
              const isCurrent = item.id === activeId
              return (
                <div
                  key={item.id}
                  onClick={() => {
                    void flushPendingSave().then(() => {
                      setSelectedDate(item.date)
                      const [yy, mm] = item.date.split('-').map(Number)
                      setViewYear(yy)
                      setViewMonth(mm)
                      selectEntry(item)
                    })
                  }}
                  className="group relative p-2.5 rounded-xl border cursor-pointer"
                  style={{
                    background: isCurrent ? 'var(--accent-soft)' : 'var(--bg-canvas)',
                    borderColor: isCurrent ? 'var(--accent)' : 'var(--border-hairline)'
                  }}
                >
                  <div className="flex items-center justify-between text-[11px] mb-1">
                    <span className="flex items-center gap-1.5 tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                      <span className="w-2 h-2 rounded-full" style={{ background: t?.color ?? '#0071E3' }} />
                      {item.date} · {t?.name ?? '记录'}
                      {item.is_private && <Lock size={10} />}
                    </span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation()
                        setPendingDeleteId(item.id)
                      }}
                      className="opacity-0 group-hover:opacity-75 hover:!opacity-100 p-0.5 rounded hover:bg-[var(--bg-subtle)]"
                      style={{ color: 'var(--danger)' }}
                      title="移入回收站"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                  <div className="text-xs font-medium truncate">
                    {getEntryPreviewTitle(item, '空白记录', 36)}
                  </div>
                </div>
              )
            })}
            {recentEntries.length === 0 && (
              <p className="text-center text-xs py-10" style={{ color: 'var(--text-tertiary)' }}>
                暂无任何记录
              </p>
            )}
            </div>
          </div>
        ) : (
          <>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-[15px] font-semibold tracking-tight tabular-nums">
            {viewYear} 年 {viewMonth} 月
          </h2>
          <div className="flex items-center gap-1">
            <button
              onClick={() => shiftMonth(-1)}
              className="btn-press p-1.5 rounded-lg hover:bg-[var(--bg-subtle)]"
              title="上个月"
            >
              <ChevronLeft size={16} />
            </button>
            <button
              onClick={() => {
                void flushPendingSave().then(() => {
                  const now = new Date()
                  setViewYear(now.getFullYear())
                  setViewMonth(now.getMonth() + 1)
                  dirtyRef.current = false
                  setIsEditing(false)
                  setActiveId(null)
                  setSelectedDate(todayStr)
                })
              }}
              className="btn-press px-2 py-1 text-xs rounded-lg hover:bg-[var(--bg-subtle)]"
              style={{ color: 'var(--accent)' }}
            >
              今天
            </button>
            <button
              onClick={() => shiftMonth(1)}
              className="btn-press p-1.5 rounded-lg hover:bg-[var(--bg-subtle)]"
              title="下个月"
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </div>

        {/* Weekday header */}
        <div className="grid grid-cols-7 gap-1 mb-1">
          {WEEKDAYS.map((w) => (
            <div
              key={w}
              className="text-center text-[11px] font-medium py-1"
              style={{ color: 'var(--text-tertiary)' }}
            >
              {w}
            </div>
          ))}
        </div>

        {/* Calendar grid (fixed 6 rows, zero vertical jitter) */}
        <div className="grid grid-cols-7 gap-1">
          {cells.map((day, idx) => {
            if (!day) return <div key={`empty-${idx}`} className="h-12" />
            const dateStr = `${viewYear}-${String(viewMonth).padStart(2, '0')}-${String(day).padStart(2, '0')}`
            const info = summary?.days[dateStr]
            const isSelected = dateStr === selectedDate
            const isToday = dateStr === todayStr
            const cellDate = new Date(viewYear, viewMonth - 1, day)
            const holiday = getTodayHolidayName(cellDate, userBirthday)
            const lunarLabel = getChineseLunarDayLabel(cellDate)
            const subLabel = holiday || lunarLabel
            return (
              <button
                key={dateStr}
                onClick={() => {
                  if (dateStr === selectedDate) return
                  void flushPendingSave().then(() => {
                    dirtyRef.current = false
                    setIsEditing(false)
                    setActiveId(null)
                    setSelectedDate(dateStr)
                  })
                }}
                title={holiday ? `${dateStr} · ${holiday}` : `${dateStr} · 农历${lunarLabel}`}
                className={`btn-press relative flex flex-col items-center justify-center h-12 rounded-xl text-[13px] tabular-nums transition-colors ${
                  isSelected
                    ? 'bg-[var(--accent)] text-white font-semibold'
                    : isToday
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-semibold'
                      : 'text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                <span className="leading-none">{day}</span>
                <span
                  className="text-[9px] leading-tight mt-0.5 truncate max-w-full px-0.5"
                  style={{
                    color: isSelected
                      ? 'rgba(255,255,255,0.88)'
                      : holiday === '生日'
                        ? 'var(--warning)'
                        : holiday
                          ? 'var(--danger)'
                          : 'var(--text-tertiary)',
                    fontWeight: holiday ? 600 : 400
                  }}
                >
                  {subLabel}
                </span>
                {(info?.entryTypeColors?.length ?? 0) > 0 && (
                  <div className="absolute bottom-0.5 flex items-center gap-0.5">
                    {info!.entryTypeColors.slice(0, 3).map((c, i) => (
                      <span
                        key={i}
                        className="w-1 h-1 rounded-full"
                        style={{ background: isSelected ? '#FFFFFF' : c }}
                      />
                    ))}
                  </div>
                )}
                {info && info.dueTodoCount > 0 && (
                  <span
                    className="absolute top-0.5 right-1 text-[9px] font-semibold"
                    style={{ color: isSelected ? 'rgba(255,255,255,0.85)' : 'var(--warning)' }}
                  >
                    {info.dueTodoCount}
                  </span>
                )}
              </button>
            )
          })}
        </div>

        {/* Selected Day Entries List (Apple Notes style) */}
        {entries.length > 0 && (
          <div className="mt-2.5 space-y-1.5">
            <div className="text-xs font-medium flex items-center justify-between" style={{ color: 'var(--text-primary)' }}>
              <span>{selectedDate} 记录</span>
              <span className="tabular-nums" style={{ color: 'var(--text-secondary)' }}>{entries.length} 篇</span>
            </div>
            <div className="space-y-1">
              {entries.map((entry) => {
                const t = typeMap.get(entry.type_id)
                const active = entry.id === activeId
                return (
                  <div
                    key={entry.id}
                    onClick={() => selectEntry(entry)}
                    className="group flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border text-xs cursor-pointer"
                    style={{
                      background: active ? 'var(--accent-soft)' : 'var(--bg-canvas)',
                      borderColor: active ? 'var(--accent)' : 'var(--border-hairline)'
                    }}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="w-2 h-2 rounded-full shrink-0" style={{ background: t?.color ?? '#0071E3' }} />
                      <span className="truncate font-medium">
                        {getEntryPreviewTitle(entry, t?.name || '空白记录', 24)}
                      </span>
                      {entry.is_private && <Lock size={10} className="shrink-0 opacity-60" />}
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation()
                        setPendingDeleteId(entry.id)
                      }}
                      className="opacity-0 group-hover:opacity-75 hover:!opacity-100 p-0.5 rounded hover:bg-[var(--bg-subtle)] shrink-0"
                      style={{ color: 'var(--danger)' }}
                      title="移入回收站"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* Monthly Stats */}
        <div
          className="mt-3 p-3 rounded-2xl border"
          style={{ borderColor: 'var(--border-hairline)', background: 'var(--bg-canvas)' }}
        >
          <div className="flex items-center justify-between text-xs mb-2">
            <span className="font-medium" style={{ color: 'var(--text-primary)' }}>本月记录</span>
            <span className="font-semibold tabular-nums flex items-center gap-1">
              <Flame size={13} style={{ color: 'var(--warning)' }} />
              连续 {summary?.currentStreak ?? 0} 天 · 共 {summary?.totalActiveDays ?? 0} 天
            </span>
          </div>
          <div className="space-y-1.5">
            {activeTypes.map((t) => (
              <div key={t.id} className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full" style={{ background: t.color }} />
                  {t.name}
                </span>
                <span className="tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                  {summary?.typeDayCounts[t.id] ?? 0} 天
                </span>
              </div>
            ))}
          </div>
          <div className="mt-3 pt-2.5 border-t flex gap-2" style={{ borderColor: 'var(--border-hairline)' }}>
            <button
              disabled={monthSummaryLoading}
              onClick={handleMonthSummary}
              className="btn-press flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-xl text-xs font-medium border disabled:opacity-65"
              style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-surface)' }}
            >
              {monthSummaryLoading ? (
                <>
                  <Loader2 size={13} className="animate-spin" style={{ color: 'var(--accent)' }} />
                  生成中...
                </>
              ) : (
                <>
                  <Sparkles size={13} style={{ color: 'var(--accent)' }} />
                  AI 本月总结
                </>
              )}
            </button>
            <button
              onClick={() => {
                const mm = String(viewMonth).padStart(2, '0')
                const lastDay = new Date(viewYear, viewMonth, 0).getDate()
                void window.deskPet.journal.exportMarkdown({
                  startDate: `${viewYear}-${mm}-01`,
                  endDate: `${viewYear}-${mm}-${String(lastDay).padStart(2, '0')}`
                })
              }}
              className="btn-press p-1.5 rounded-xl border"
              style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-surface)' }}
              title="导出本月 Markdown"
            >
              <Download size={14} />
            </button>
            <button
              onClick={() => setHeatmapOpen(true)}
              className="btn-press p-1.5 rounded-xl border"
              style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-surface)' }}
              title="记录与专注热力图回顾"
            >
              <BarChart3 size={14} style={{ color: 'var(--accent)' }} />
            </button>
          </div>
        </div>
          </>
        )}
      </aside>

      {/* Right Main Area */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Top bar for selected date */}
        <header
          className="px-6 py-3.5 border-b flex items-center justify-between gap-3 shrink-0"
          style={{ borderColor: 'var(--border-hairline)', background: 'var(--bg-surface)' }}
        >
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <CalendarIcon size={17} style={{ color: 'var(--accent)' }} />
            <h1 className="text-[16px] font-semibold tracking-tight tabular-nums">{selectedDate}</h1>
            <span className="text-xs px-2 py-0.5 rounded-full" style={{ background: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}>
              {entries.length} 篇记录
            </span>
            {dayPendingTodos.length > 0 && (
              <span
                className="text-xs px-2 py-0.5 rounded-full tabular-nums"
                style={{ background: 'rgba(255,149,0,0.12)', color: 'var(--warning)' }}
              >
                待办 {dayPendingTodos.length}
              </span>
            )}
            {dayCompletedTodos.length > 0 && (
              <span
                className="text-xs px-2 py-0.5 rounded-full tabular-nums"
                style={{ background: 'rgba(52,199,89,0.12)', color: 'var(--success)' }}
              >
                已完成 {dayCompletedTodos.length}
              </span>
            )}
            {dayNotes.length > 0 && (
              <span
                className="text-xs px-2 py-0.5 rounded-full tabular-nums"
                style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                随手记 {dayNotes.length}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {activeTypes.map((t) => (
              <button
                key={t.id}
                onClick={() => void createNewEntry(t.id)}
                className="btn-press flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium border hover:bg-[var(--bg-subtle)]"
                style={{ borderColor: 'var(--border-hairline)' }}
              >
                <span className="w-2 h-2 rounded-full" style={{ background: t.color }} />
                + {t.name}
              </button>
            ))}
            <button
              onClick={() => setTypeManagerOpen(true)}
              className="btn-press p-1.5 rounded-xl border hover:bg-[var(--bg-subtle)]"
              style={{ borderColor: 'var(--border-hairline)', color: 'var(--text-secondary)' }}
              title="管理分类"
            >
              <SlidersHorizontal size={14} />
            </button>
            {activeTypes[0] && (
              <button
                disabled={aiBusy}
                onClick={() => void handleAiDraft(draftTypeId || activeTypes[0].id)}
                className="btn-press flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium text-white"
                style={{ background: 'var(--accent)' }}
              >
                <Sparkles size={13} />
                {aiBusy ? '生成中...' : 'AI 起草'}
              </button>
            )}
          </div>
        </header>

        {/* Editor or Empty State */}
        {activeId ? (
          <div className="flex-1 flex flex-col min-h-0 p-6 overflow-hidden">
            {/* Collapsible Day Overview Bar (Todos + Completed + Notes) */}
            {dayItemsCount > 0 && (
              <div
                className="mb-3 rounded-2xl border overflow-hidden shrink-0"
                style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}
              >
                <button
                  type="button"
                  onClick={() => setDayOverviewOpen((v) => !v)}
                  className="w-full px-3.5 py-2 flex items-center justify-between text-xs hover:bg-[var(--bg-subtle)] transition-colors"
                >
                  <span className="font-medium flex items-center gap-1.5">
                    {dayOverviewOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    当日待办与随手记
                    <span style={{ color: 'var(--text-tertiary)' }}>({dayItemsCount})</span>
                  </span>
                  <span className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                    {dayOverviewOpen ? '收起' : '展开'}
                  </span>
                </button>
                {dayOverviewOpen && (
                  <div
                    className="px-3.5 pb-3 pt-1 border-t max-h-36 overflow-y-auto scroll-stable space-y-1.5 text-xs"
                    style={{ borderColor: 'var(--border-hairline)' }}
                  >
                    {dayPendingTodos.map((t) => (
                      <div key={t.id} className="flex items-center justify-between gap-2 py-0.5">
                        <button
                          onClick={() => void toggleDayTodo(t.id, true)}
                          className="flex items-center gap-2 min-w-0 text-left group"
                          title="点击标记完成"
                        >
                          <span
                            className="w-4 h-4 rounded-full border shrink-0 flex items-center justify-center group-hover:border-[var(--accent)]"
                            style={{ borderColor: 'var(--warning)' }}
                          >
                            <Check size={10} className="opacity-0 group-hover:opacity-60" />
                          </span>
                          <span className="truncate">{t.title}</span>
                          {t.due_time && (
                            <span className="inline-flex items-center gap-0.5 text-[11px] tabular-nums shrink-0" style={{ color: 'var(--warning)' }}>
                              <Clock size={10} /> {t.due_time}
                            </span>
                          )}
                        </button>
                        <button
                          onClick={() => insertAtCursor(`\n- [ ] ${t.title}`)}
                          className="text-[11px] px-1.5 py-0.5 rounded hover:bg-[var(--bg-subtle)] shrink-0"
                          style={{ color: 'var(--text-tertiary)' }}
                        >
                          插入正文
                        </button>
                      </div>
                    ))}
                    {dayCompletedTodos.map((t) => (
                      <div key={t.id} className="flex items-center justify-between gap-2 py-0.5">
                        <button
                          onClick={() => void toggleDayTodo(t.id, false)}
                          className="flex items-center gap-2 min-w-0 text-left"
                          title="点击取消完成"
                        >
                          <span
                            className="w-4 h-4 rounded-full shrink-0 flex items-center justify-center text-white"
                            style={{ background: 'var(--success)' }}
                          >
                            <Check size={10} strokeWidth={3} />
                          </span>
                          <span className="truncate line-through opacity-60">{t.title}</span>
                        </button>
                        <button
                          onClick={() => insertAtCursor(`\n- [x] ${t.title}`)}
                          className="text-[11px] px-1.5 py-0.5 rounded hover:bg-[var(--bg-subtle)] shrink-0"
                          style={{ color: 'var(--text-tertiary)' }}
                        >
                          插入正文
                        </button>
                      </div>
                    ))}
                    {dayNotes.map((n) => (
                      <div key={n.id} className="flex items-center justify-between gap-2 py-0.5">
                        <div className="flex items-center gap-2 min-w-0">
                          <StickyNote size={13} className="shrink-0" style={{ color: 'var(--accent)' }} />
                          <span className="truncate" style={{ color: 'var(--text-secondary)' }}>
                            {n.content.replace(/\s+/g, ' ').slice(0, 80)}
                          </span>
                        </div>
                        <button
                          onClick={() => insertAtCursor(`\n- ${n.content.trim()}`)}
                          className="text-[11px] px-1.5 py-0.5 rounded hover:bg-[var(--bg-subtle)] shrink-0"
                          style={{ color: 'var(--accent)' }}
                        >
                          插入正文
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {saveStatus === 'conflict' && (
              <div
                className="mb-3 px-3.5 py-2 rounded-xl text-xs flex items-center justify-between"
                style={{ background: 'rgba(255,149,0,0.12)', color: 'var(--warning)' }}
              >
                <span>这篇记录刚刚在别处被更新过，是否用当前内容覆盖？</span>
                <div className="flex gap-2">
                  <button
                    onClick={() => void persistDraft(activeId, draftTypeId, draftTitle, draftContent, draftPrivate, true)}
                    className="underline font-medium"
                  >
                    强制保存
                  </button>
                  <button
                    onClick={() => {
                      dirtyRef.current = false
                      setSaveStatus('idle')
                      void loadData()
                    }}
                    className="underline"
                  >
                    重新加载
                  </button>
                </div>
              </div>
            )}

            {/* Entry toolbar */}
            <div className="flex items-center justify-between gap-3 mb-3">
              <div className="flex items-center gap-2 flex-1 min-w-0">
                {isEditing ? (
                  <>
                    <AppleSelect
                      size="sm"
                      value={draftTypeId}
                      options={types.map((t) => ({ value: t.id, label: t.name }))}
                      onChange={(nextType) => {
                        setDraftTypeId(nextType)
                        scheduleAutosave(draftTitle, draftContent, nextType, draftPrivate)
                      }}
                      title="切换分类"
                      className="shrink-0"
                    />
                    <input
                      value={draftTitle}
                      onChange={(e) => {
                        setDraftTitle(e.target.value)
                        scheduleAutosave(e.target.value, draftContent, draftTypeId, draftPrivate)
                      }}
                      placeholder="输入标题"
                      className="flex-1 min-w-0 text-[19px] font-semibold bg-transparent outline-none"
                    />
                  </>
                ) : (
                  <>
                    {(() => {
                      const curType = typeMap.get(draftTypeId)
                      return (
                        <span
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium shrink-0"
                          style={{ background: 'var(--bg-subtle)', color: 'var(--text-primary)' }}
                        >
                          <span
                            className="w-2 h-2 rounded-full"
                            style={{ background: curType?.color ?? 'var(--accent)' }}
                          />
                          {curType?.name ?? '记录'}
                        </span>
                      )
                    })()}
                    <h2 className="flex-1 min-w-0 text-[19px] font-semibold truncate">
                      {draftTitle || '无标题记录'}
                    </h2>
                  </>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {isEditing ? (
                  <>
                    <span className="text-[11px] mr-1" style={{ color: 'var(--text-tertiary)' }}>
                      {saveStatus === 'saving' ? '保存中...' : saveStatus === 'saved' ? '已保存' : ''}
                    </span>
                    <button
                      onClick={() => void handlePickImage()}
                      className="btn-press p-1.5 rounded-lg hover:bg-[var(--bg-subtle)]"
                      title={`插入图片（也可直接 ${MOD_KEY}+V 粘贴截图）`}
                    >
                      <ImagePlus size={16} />
                    </button>
                    <button
                      onClick={async () => {
                        if (saveTimerRef.current) {
                          window.clearTimeout(saveTimerRef.current)
                          saveTimerRef.current = null
                        }
                        const ok = await persistDraft(
                          activeId,
                          draftTypeId,
                          draftTitle,
                          draftContent,
                          draftPrivate
                        )
                        await loadData()
                        if (ok) {
                          setIsEditing(false)
                          showToast('已保存')
                        }
                      }}
                      className="btn-press flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-medium text-white"
                      style={{ background: 'var(--accent)' }}
                      title={`保存并完成编辑 (${MOD_KEY}+S)`}
                    >
                      <Save size={13} /> 完成
                    </button>
                  </>
                ) : (
                  <button
                    onClick={() => {
                      setIsEditing(true)
                      requestAnimationFrame(() => editorRef.current?.focus())
                    }}
                    className="btn-press flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-medium text-white"
                    style={{ background: 'var(--accent)' }}
                    title="进入编辑模式"
                  >
                    <Pencil size={13} /> 编辑
                  </button>
                )}
                <button
                  onClick={() => {
                    void navigator.clipboard.writeText(draftContent)
                    showToast('已复制 Markdown')
                  }}
                  className="btn-press p-1.5 rounded-lg hover:bg-[var(--bg-subtle)]"
                  title="复制 Markdown"
                >
                  <Copy size={15} />
                </button>
                <button
                  onClick={() => void window.deskPet.journal.exportMarkdown({ entryId: activeId })}
                  className="btn-press p-1.5 rounded-lg hover:bg-[var(--bg-subtle)]"
                  title="导出 .md"
                >
                  <Download size={15} />
                </button>
                <button
                  onClick={() => setPendingDeleteId(activeId)}
                  className="btn-press p-1.5 rounded-lg hover:bg-[var(--bg-subtle)]"
                  style={{ color: 'var(--danger)' }}
                  title="移入回收站"
                >
                  <Trash2 size={15} />
                </button>
              </div>
            </div>

            {/* Editor body */}
            <div
              className="flex-1 min-h-0 rounded-2xl border p-4 overflow-y-auto"
              style={{
                borderColor: isEditing ? 'var(--accent)' : 'var(--border-hairline)',
                background: 'var(--bg-surface)'
              }}
            >
              {isEditing ? (
                <RichMarkdownEditor
                  ref={editorRef}
                  value={draftContent}
                  onChange={(md) => {
                    setDraftContent(md)
                    scheduleAutosave(draftTitle, md, draftTypeId, draftPrivate)
                  }}
                  onPasteImage={async (buf, mime) => {
                    const saved = await window.deskPet.attachments.saveFromBuffer(buf, mime)
                    showToast('已插入截图')
                    return saved
                  }}
                  placeholder={`自由记录今天学的东西、做的事情或灵感... 支持 ${MOD_KEY}+V 原位粘贴截图`}
                />
              ) : (
                <div
                  onDoubleClick={() => setIsEditing(true)}
                  className="cursor-text min-h-[260px]"
                  title="双击进入编辑"
                >
                  <MarkdownView
                    content={draftContent || '*暂无内容，双击或点击右上角「编辑」即可开始写*'}
                  />
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto scroll-stable p-6">
            <div className="max-w-2xl mx-auto flex flex-col gap-5 py-4">
              {dayItemsCount > 0 && (
                <div
                  className="rounded-2xl border p-4 space-y-3"
                  style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium">{selectedDate} 当日动态</span>
                    <span className="text-xs tabular-nums" style={{ color: 'var(--text-tertiary)' }}>
                      共 {dayItemsCount} 项
                    </span>
                  </div>

                  {dayPendingTodos.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-medium" style={{ color: 'var(--warning)' }}>
                        待办事项 ({dayPendingTodos.length})
                      </div>
                      {dayPendingTodos.map((t) => (
                        <div
                          key={t.id}
                          className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs"
                          style={{ background: 'var(--bg-canvas)', borderColor: 'var(--border-hairline)' }}
                        >
                          <button
                            onClick={() => void toggleDayTodo(t.id, true)}
                            className="flex items-center gap-2 min-w-0 text-left group flex-1"
                            title="点击标记完成"
                          >
                            <span
                              className="w-4 h-4 rounded-full border shrink-0 flex items-center justify-center group-hover:border-[var(--accent)]"
                              style={{ borderColor: 'var(--warning)' }}
                            >
                              <Check size={10} className="opacity-0 group-hover:opacity-60" />
                            </span>
                            <span className="truncate">{t.title}</span>
                          </button>
                          {t.due_time && (
                            <span
                              className="inline-flex items-center gap-1 text-[11px] tabular-nums shrink-0"
                              style={{ color: 'var(--text-secondary)' }}
                            >
                              <Clock size={11} /> {t.due_time}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {dayCompletedTodos.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-medium" style={{ color: 'var(--success)' }}>
                        已完成待办 ({dayCompletedTodos.length})
                      </div>
                      {dayCompletedTodos.map((t) => (
                        <div
                          key={t.id}
                          className="flex items-center gap-2 px-3 py-2 rounded-xl border text-xs"
                          style={{ background: 'var(--bg-canvas)', borderColor: 'var(--border-hairline)' }}
                        >
                          <button
                            onClick={() => void toggleDayTodo(t.id, false)}
                            className="flex items-center gap-2 min-w-0 text-left flex-1"
                            title="点击取消完成"
                          >
                            <span
                              className="w-4 h-4 rounded-full shrink-0 flex items-center justify-center text-white"
                              style={{ background: 'var(--success)' }}
                            >
                              <Check size={10} strokeWidth={3} />
                            </span>
                            <span className="truncate line-through opacity-65">{t.title}</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {dayNotes.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-medium" style={{ color: 'var(--accent)' }}>
                        当日随手记 ({dayNotes.length})
                      </div>
                      {dayNotes.map((n) => (
                        <div
                          key={n.id}
                          className="px-3 py-2 rounded-xl border text-xs whitespace-pre-wrap leading-relaxed"
                          style={{ background: 'var(--bg-canvas)', borderColor: 'var(--border-hairline)' }}
                        >
                          {n.content}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-col items-center justify-center p-8 text-center">
                <FilePlus2 size={34} className="mb-3 opacity-30" />
                <p className="text-sm font-medium mb-1">
                  {entries.length > 0 ? `${selectedDate} 已有 ${entries.length} 篇已保存记录` : `${selectedDate} 还没有文字记录`}
                </p>
                <p className="text-xs mb-4" style={{ color: 'var(--text-secondary)' }}>
                  {entries.length > 0
                    ? '点击下方已有记录继续编辑，或新建一篇'
                    : `点击下方分类即可开始写，支持 ${MOD_KEY}+V 原位粘贴截图`}
                </p>
                {entries.length > 0 && (
                  <div className="flex flex-wrap justify-center gap-2 mb-4 max-w-lg">
                    {entries.map((entry) => {
                      const t = typeMap.get(entry.type_id)
                      return (
                        <button
                          key={entry.id}
                          onClick={() => selectEntry(entry)}
                          className="btn-press flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border"
                          style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-surface)' }}
                        >
                          <span className="w-2 h-2 rounded-full" style={{ background: t?.color ?? '#0071E3' }} />
                          {entry.title || entry.content.split('\n')[0]?.slice(0, 18) || t?.name || '未命名'}
                        </button>
                      )
                    })}
                  </div>
                )}
                <div className="flex gap-2">
                  {activeTypes.map((t) => (
                    <button
                      key={t.id}
                      onClick={() => void createNewEntry(t.id)}
                      className="btn-press px-3.5 py-2 rounded-xl text-xs font-medium border"
                      style={{ borderColor: 'var(--border-hairline)', background: 'var(--bg-surface)' }}
                    >
                      + 新建「{t.name}」
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {typeManagerOpen && (
        <div
          className="fixed inset-0 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-5 z-50"
          onClick={() => setTypeManagerOpen(false)}
        >
          <div
            className="w-full max-w-lg max-h-[82vh] rounded-2xl border overflow-hidden flex flex-col"
            style={{
              background: 'var(--bg-surface)',
              borderColor: 'var(--border-hairline)',
              boxShadow: 'var(--shadow-lg)'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="px-5 py-4 border-b flex items-center justify-between shrink-0"
              style={{ borderColor: 'var(--border-hairline)' }}
            >
              <h3 className="text-[15px] font-semibold tracking-tight">管理记录分类</h3>
              <button
                onClick={() => setTypeManagerOpen(false)}
                className="p-1 rounded-lg hover:bg-[var(--bg-subtle)]"
                style={{ color: 'var(--text-secondary)' }}
              >
                <X size={16} />
              </button>
            </div>
            <div className="p-5 space-y-4 overflow-y-auto scroll-stable">
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={newTypeColor}
                  onChange={(e) => setNewTypeColor(e.target.value)}
                  className="w-8 h-8 rounded-lg cursor-pointer bg-transparent shrink-0"
                />
                <input
                  value={newTypeName}
                  onChange={(e) => setNewTypeName(e.target.value)}
                  placeholder="新增分类名"
                  className="flex-1 px-3 py-1.5 rounded-xl border bg-transparent text-xs outline-none"
                  style={{ borderColor: 'var(--border-strong)' }}
                />
                <button
                  onClick={async () => {
                    if (!newTypeName.trim()) return
                    await window.deskPet.journal.saveType({
                      name: newTypeName.trim(),
                      color: newTypeColor
                    })
                    setNewTypeName('')
                    await loadData()
                    showToast('已添加分类')
                  }}
                  className="btn-press flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs text-white shrink-0"
                  style={{ background: 'var(--accent)' }}
                >
                  <Plus size={13} /> 添加
                </button>
              </div>

              <div className="space-y-2.5">
                {types.map((t) => (
                  <div
                    key={t.id}
                    className="rounded-2xl border p-3.5 space-y-2 text-xs"
                    style={{
                      background: 'var(--bg-canvas)',
                      borderColor: 'var(--border-hairline)',
                      opacity: t.archived ? 0.55 : 1
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="w-3 h-3 rounded-full" style={{ background: t.color }} />
                        <span className="font-semibold text-sm">{t.name}</span>
                        {t.archived && (
                          <span className="px-1.5 py-0.5 rounded bg-[var(--bg-subtle)]">已归档</span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() =>
                            void window.deskPet.journal.archiveType(t.id, !t.archived).then(loadData)
                          }
                          className="flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-[var(--bg-subtle)]"
                        >
                          <Archive size={12} /> {t.archived ? '取消归档' : '归档'}
                        </button>
                        <button
                          onClick={() => setPendingDeleteType(t)}
                          className="flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-[var(--bg-subtle)]"
                          style={{ color: 'var(--danger)' }}
                          title="删除分类"
                        >
                          <Trash2 size={12} /> 删除
                        </button>
                      </div>
                    </div>
                    <textarea
                      rows={2}
                      defaultValue={t.template}
                      onBlur={(e) => {
                        if (e.target.value !== t.template) {
                          void window.deskPet.journal
                            .saveType({ ...t, template: e.target.value })
                            .then(loadData)
                        }
                      }}
                      placeholder="默认正文模板"
                      className="w-full p-2 rounded-xl border bg-transparent text-xs outline-none"
                      style={{ borderColor: 'var(--border-hairline)' }}
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingDeleteType)}
        title="删除记录分类？"
        description={`确定删除分类「${pendingDeleteType?.name ?? ''}」吗？已写过的历史记录仍会保留。`}
        confirmLabel="确认删除"
        onCancel={() => setPendingDeleteType(null)}
        onConfirm={async () => {
          const target = pendingDeleteType
          setPendingDeleteType(null)
          if (!target) return
          try {
            await window.deskPet.journal.deleteType(target.id)
            await loadData()
            showToast('已删除分类')
          } catch (err) {
            showToast(err instanceof Error ? err.message : '删除失败')
          }
        }}
      />

      <ConfirmDialog
        open={Boolean(pendingDeleteId)}
        title="移入回收站？"
        description="这条记录将被移入回收站，你可以随时在左侧「回收站」中恢复。"
        confirmLabel="移入回收站"
        onCancel={() => setPendingDeleteId(null)}
        onConfirm={async () => {
          const targetId = pendingDeleteId
          setPendingDeleteId(null)
          if (!targetId) return
          await window.deskPet.journal.deleteEntry(targetId)
          if (activeId === targetId) {
            if (saveTimerRef.current) {
              window.clearTimeout(saveTimerRef.current)
              saveTimerRef.current = null
            }
            dirtyRef.current = false
            setIsEditing(false)
            setActiveId(null)
          }
          await loadData()
          showToast('已移入回收站')
        }}
      />

      <AnnualHeatmapModal
        open={heatmapOpen}
        onClose={() => setHeatmapOpen(false)}
        onSelectDate={(dateStr) => {
          const [y, m] = dateStr.split('-').map(Number)
          if (y && m) {
            setViewYear(y)
            setViewMonth(m)
          }
          void flushPendingSave().then(() => {
            dirtyRef.current = false
            setIsEditing(false)
            setActiveId(null)
            setSelectedDate(dateStr)
            setLeftMode('calendar')
          })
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
