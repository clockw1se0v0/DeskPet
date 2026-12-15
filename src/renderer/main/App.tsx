import { useCallback, useEffect, useState } from 'react'
import {
  BellRing,
  CalendarDays,
  CheckSquare,
  Loader2,
  MessageCircle,
  Search,
  Settings,
  Snowflake,
  Sparkles,
  StickyNote,
  Timer,
  Trash2
} from 'lucide-react'
import type { AppSettings, FocusSessionState, SearchResult } from '@shared/types'
import { isLocalModelUrl } from '@shared/model-presets'
import { MarkdownView } from '@renderer/shared/MarkdownView'
import { SnowfallCanvas } from '@renderer/shared/SnowfallCanvas'
import { JournalPage, type JournalJumpTarget } from './pages/JournalPage'
import { NotesPage } from './pages/NotesPage'
import { TodosPage } from './pages/TodosPage'
import { FocusPage } from './pages/FocusPage'
import { ChatPage } from './pages/ChatPage'
import { SettingsPage, type SettingsTab } from './pages/SettingsPage'
import { TrashPage } from './pages/TrashPage'

type Route = 'journal' | 'notes' | 'todos' | 'schedules' | 'focus' | 'chat' | 'trash' | 'settings'

export interface ModelHealthState {
  status: 'unconfigured' | 'checking' | 'ok' | 'error'
  message: string
  modelName: string
  checkedAt?: number
}

export interface MonthSummaryTask {
  open: boolean
  loading: boolean
  label: string
  text: string | null
  error: string | null
}

function formatIpcError(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : String(err || '')
  const cleaned = raw.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, '').trim()
  return cleaned || fallback
}

const IS_MAC = /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent)

export function App() {
  const [route, setRoute] = useState<Route>('journal')
  const [refreshKey, setRefreshKey] = useState(0)
  const [petName, setPetName] = useState('Mochi')
  const [snowEnabled, setSnowEnabled] = useState(true)
  const [trashCount, setTrashCount] = useState(0)
  const [pendingTodoCount, setPendingTodoCount] = useState(0)
  const [focusState, setFocusState] = useState<FocusSessionState | null>(null)
  const [journalJump, setJournalJump] = useState<JournalJumpTarget | null>(null)
  const [settingsTabRequest, setSettingsTabRequest] = useState<{
    tab: SettingsTab
    nonce: number
  } | null>(null)
  const [schedulePrefillRequest, setSchedulePrefillRequest] = useState<{
    prefillWatch?: { name: string; url: string }
    nonce: number
  } | null>(null)
  const [modelHealth, setModelHealth] = useState<ModelHealthState>({
    status: 'unconfigured',
    message: '未配置 API Key',
    modelName: ''
  })
  const [monthSummary, setMonthSummary] = useState<MonthSummaryTask | null>(null)

  // Global Cmd/Ctrl+K Search
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResult, setSearchResult] = useState<SearchResult | null>(null)
  const [searchSelectedIndex, setSearchSelectedIndex] = useState(0)

  const applyTheme = (theme: AppSettings['theme'], accent?: AppSettings['accent_color']) => {
    document.documentElement.setAttribute('data-theme', theme)
    if (accent) {
      document.documentElement.setAttribute('data-accent', accent)
    }
  }

  const checkCurrentModel = useCallback(async (settings?: AppSettings) => {
    const s = settings ?? (await window.deskPet.settings.get())
    if (!s.has_api_key && !isLocalModelUrl(s.model_base_url)) {
      setModelHealth({
        status: 'unconfigured',
        message: '尚未配置 API Key',
        modelName: s.model_name || ''
      })
      return
    }
    setModelHealth({
      status: 'checking',
      message: '正在检测模型连通性...',
      modelName: s.model_name || ''
    })
    try {
      const res = await window.deskPet.settings.testModelConnection()
      setModelHealth({
        status: res.ok ? 'ok' : 'error',
        message: res.message,
        modelName: s.model_name || '',
        checkedAt: Date.now()
      })
    } catch (err) {
      setModelHealth({
        status: 'error',
        message: formatIpcError(err, '连接检测失败'),
        modelName: s.model_name || '',
        checkedAt: Date.now()
      })
    }
  }, [])

  const runMonthSummary = useCallback(async (year: number, month: number) => {
    const label = `${year} 年 ${month} 月`
    setMonthSummary({
      open: true,
      loading: true,
      label,
      text: null,
      error: null
    })
    try {
      const mm = String(month).padStart(2, '0')
      const lastDay = new Date(year, month, 0).getDate()
      const res = await window.deskPet.ai.runScene({
        scene: 'range_summary',
        params: {
          startDate: `${year}-${mm}-01`,
          endDate: `${year}-${mm}-${String(lastDay).padStart(2, '0')}`
        }
      })
      setMonthSummary((prev) =>
        prev
          ? {
              ...prev,
              loading: false,
              text: res.text,
              error: null
            }
          : null
      )
    } catch (err) {
      setMonthSummary((prev) =>
        prev
          ? {
              ...prev,
              loading: false,
              text: null,
              error: formatIpcError(err, '生成总结失败')
            }
          : null
      )
    }
  }, [])

  useEffect(() => {
    const refreshBadges = () => {
      void window.deskPet.trash.list().then((list) => setTrashCount(list.length))
      void window.deskPet.todos
        .list('all')
        .then((list) =>
          setPendingTodoCount(list.filter((t) => !t.parent_id && t.status === 'pending').length)
        )
    }

    void window.deskPet.settings.get().then((s) => {
      applyTheme(s.theme, s.accent_color)
      setPetName(s.pet_name || 'Mochi')
      setSnowEnabled(s.snow_enabled)
      void checkCurrentModel(s)
    })
    refreshBadges()
    void window.deskPet.focus.getState().then(setFocusState).catch(() => {})
    const offFocus = window.deskPet.on.focusState(setFocusState)

    const offData = window.deskPet.on.dataChanged((evt) => {
      setRefreshKey((k) => k + 1)
      refreshBadges()
    void window.deskPet.focus.getState().then(setFocusState).catch(() => {})
    const offFocus = window.deskPet.on.focusState(setFocusState)
      if (evt.scope === 'settings' || evt.scope === 'all') {
        void window.deskPet.settings.get().then((s) => {
          applyTheme(s.theme, s.accent_color)
          setPetName(s.pet_name || 'Mochi')
          setSnowEnabled(s.snow_enabled)
        })
      }
    })
    const offNav = window.deskPet.on.mainNavigate((r) => {
      if (
        r === 'journal' ||
        r === 'notes' ||
        r === 'todos' ||
        r === 'schedules' ||
        r === 'focus' ||
        r === 'chat' ||
        r === 'trash' ||
        r === 'settings'
      ) {
        setRoute(r)
      }
    })

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSearchOpen((prev) => !prev)
      } else if (e.key === 'Escape') {
        setSearchOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      offData()
      offNav()
      offFocus()
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [checkCurrentModel])

  useEffect(() => {
    if (!searchOpen) return
    const timer = window.setTimeout(() => {
      if (searchQuery.trim()) {
        void window.deskPet.search.query(searchQuery).then(setSearchResult)
      } else {
        setSearchResult(null)
      }
    }, 150)
    return () => window.clearTimeout(timer)
  }, [searchQuery, searchOpen])

  const focusBadgeText =
    focusState && focusState.phase !== 'idle'
      ? `${String(Math.floor(focusState.remaining_sec / 60)).padStart(2, '0')}:${String(focusState.remaining_sec % 60).padStart(2, '0')}`
      : undefined

  const navItems: Array<{
    id: Route
    label: string
    icon: typeof CalendarDays
    badge?: number | string
    accentBadge?: boolean
  }> = [
    { id: 'journal', label: '每日记录', icon: CalendarDays },
    { id: 'notes', label: '随手记', icon: StickyNote },
    { id: 'todos', label: '待办清单', icon: CheckSquare, badge: pendingTodoCount },
    { id: 'schedules', label: '定时与监控', icon: BellRing },
    { id: 'focus', label: '专注模式', icon: Timer, badge: focusBadgeText, accentBadge: Boolean(focusBadgeText) },
    { id: 'chat', label: 'AI 对话', icon: MessageCircle },
    { id: 'trash', label: '回收站', icon: Trash2, badge: trashCount },
    { id: 'settings', label: '设置', icon: Settings }
  ]

  return (
    <div className="h-full flex flex-col overflow-hidden" style={{ background: 'var(--bg-canvas)' }}>
      {/* Sleek Integrated Titlebar (macOS traffic-light safe padding + Windows overlay) */}
      <div
        className={`titlebar-drag h-9 shrink-0 flex items-center justify-between border-b select-none ${
          IS_MAC ? 'pl-20 pr-4' : 'px-4'
        }`}
        style={{ background: 'var(--bg-sidebar)', borderColor: 'var(--border-hairline)' }}
      >
        <div className="flex items-center gap-2">
          <div
            className="w-5 h-5 rounded-md flex items-center justify-center text-white"
            style={{ background: 'var(--accent)' }}
          >
            <Sparkles size={11} />
          </div>
          <span className="text-xs font-semibold tracking-tight">DeskPet</span>
        </div>
        <div className="w-32" />
      </div>

      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Airy Apple-style Sidebar */}
        <nav
          className="w-[208px] shrink-0 border-r flex flex-col justify-between p-3"
          style={{ background: 'var(--bg-sidebar)', borderColor: 'var(--border-hairline)' }}
        >
          <div>
            <button
              onClick={() => setSearchOpen(true)}
              className="btn-press w-full flex items-center justify-between px-3 py-2 mb-3 rounded-xl text-xs border"
              style={{
                background: 'var(--bg-surface)',
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-secondary)'
              }}
            >
              <span className="flex items-center gap-2">
                <Search size={13} /> 全局搜索
              </span>
              <kbd className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] tabular-nums">
                {IS_MAC ? '⌘ K' : 'Ctrl K'}
              </kbd>
            </button>

            <div className="space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon
                const active = route === item.id
                return (
                  <button
                    key={item.id}
                    onClick={() => setRoute(item.id)}
                    className={`btn-press w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-[13px] font-medium transition-colors ${
                      active
                        ? 'bg-[var(--bg-surface)] text-[var(--accent)]'
                        : 'text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                    }`}
                    style={{
                      boxShadow: active ? 'var(--shadow-sm)' : 'none'
                    }}
                  >
                    <Icon size={16} strokeWidth={1.8} />
                    <span className="flex-1 text-left">{item.label}</span>
                    {item.badge !== undefined &&
                      (typeof item.badge === 'string' ? item.badge.length > 0 : item.badge > 0) && (
                        <span
                          className="text-[10px] px-1.5 py-0.5 rounded-full tabular-nums"
                          style={{
                            background: item.accentBadge ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                            color: item.accentBadge ? 'var(--accent)' : 'var(--text-secondary)'
                          }}
                        >
                          {item.badge}
                        </span>
                      )}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <button
              onClick={() => {
                const next = !snowEnabled
                setSnowEnabled(next)
                void window.deskPet.settings.update({ snow_enabled: next })
              }}
              className="btn-press w-full py-2 px-3 rounded-xl text-xs font-medium border flex items-center justify-center gap-1.5"
              style={{
                background: snowEnabled ? 'var(--accent-soft)' : 'var(--bg-surface)',
                borderColor: snowEnabled ? 'var(--accent)' : 'var(--border-hairline)',
                color: snowEnabled ? 'var(--accent)' : 'var(--text-secondary)'
              }}
              title="全局开关飘雪特效"
            >
              <Snowflake size={13} />
              {snowEnabled ? '飘雪特效：开' : '飘雪特效：关'}
            </button>
            <button
              onClick={() => void window.deskPet.window.togglePet()}
              className="btn-press w-full py-2 px-3 rounded-xl text-xs font-medium border text-center"
              style={{
                background: 'var(--bg-surface)',
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-secondary)'
              }}
            >
              显示 / 隐藏桌宠
            </button>
          </div>
        </nav>

        {/* Main Workspace */}
        <main className="relative flex-1 min-w-0 overflow-hidden" style={{ background: 'var(--bg-canvas)' }}>
          <SnowfallCanvas enabled={snowEnabled} className="pointer-events-none absolute inset-0 w-full h-full z-30" />
          {route === 'journal' && (
            <JournalPage
              refreshKey={refreshKey}
              jumpTarget={journalJump}
              monthSummaryLoading={Boolean(monthSummary?.loading)}
              onRunMonthSummary={(y, m) => void runMonthSummary(y, m)}
            />
          )}
          {route === 'notes' && (
            <NotesPage
              refreshKey={refreshKey}
              onJumpToJournal={(date, entryId) => {
                setJournalJump({ date, entryId, nonce: Date.now() })
                setRoute('journal')
              }}
            />
          )}
          {route === 'todos' && <TodosPage refreshKey={refreshKey} section="todos" />}
          {route === 'schedules' && (
            <TodosPage
              refreshKey={refreshKey}
              section="schedules"
              prefillWatchRequest={schedulePrefillRequest}
              onConsumedPrefill={() => setSchedulePrefillRequest(null)}
            />
          )}
          {route === 'focus' && <FocusPage refreshKey={refreshKey} />}
          {route === 'chat' && (
            <ChatPage
              refreshKey={refreshKey}
              modelHealth={modelHealth}
              onOpenModelSettings={() => {
                setSettingsTabRequest({ tab: 'model', nonce: Date.now() })
                setRoute('settings')
              }}
            />
          )}
          {route === 'trash' && <TrashPage refreshKey={refreshKey} />}
          {route === 'settings' && (
            <SettingsPage
              refreshKey={refreshKey}
              onThemeChange={applyTheme}
              initialTabRequest={settingsTabRequest}
              modelHealth={modelHealth}
              onModelHealthChange={setModelHealth}
              onRecheckModel={checkCurrentModel}
              onOpenScheduledWatches={(prefillWatch) => {
                setSchedulePrefillRequest({ prefillWatch, nonce: Date.now() })
                setRoute('schedules')
              }}
            />
          )}
        </main>
      </div>

      {/* Persistent Month Summary Modal (survives page navigation!) */}
      {monthSummary && monthSummary.open && (
        <div
          className="fixed inset-0 bg-black/35 flex items-center justify-center p-6 z-50"
          onClick={() =>
            setMonthSummary((prev) => (prev ? { ...prev, open: false } : null))
          }
        >
          <div
            className="w-full max-w-2xl max-h-[80vh] rounded-2xl border flex flex-col overflow-hidden"
            style={{
              background: 'var(--bg-surface)',
              borderColor: 'var(--border-hairline)',
              boxShadow: 'var(--shadow-md)'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="px-5 py-3.5 border-b flex items-center justify-between"
              style={{ borderColor: 'var(--border-hairline)' }}
            >
              <span className="font-semibold text-sm flex items-center gap-2">
                <Sparkles size={15} style={{ color: 'var(--accent)' }} />
                AI 阶段总结（{monthSummary.label}）
              </span>
              <div className="flex items-center gap-1.5">
                {monthSummary.loading && (
                  <button
                    onClick={() =>
                      setMonthSummary((prev) => (prev ? { ...prev, open: false } : null))
                    }
                    className="text-xs px-2.5 py-1 rounded-lg hover:bg-[var(--bg-subtle)]"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    后台生成
                  </button>
                )}
                <button
                  onClick={() => setMonthSummary(null)}
                  className="text-xs px-2.5 py-1 rounded-lg hover:bg-[var(--bg-subtle)]"
                >
                  关闭
                </button>
              </div>
            </div>
            <div className="p-5 overflow-y-auto scroll-stable">
              {monthSummary.loading ? (
                <div className="py-12 flex flex-col items-center justify-center gap-3 text-center">
                  <Loader2 size={24} className="animate-spin" style={{ color: 'var(--accent)' }} />
                  <div className="text-sm font-medium">正在整理 {monthSummary.label} 的记录...</div>
                  <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                    你可以点击右上角「后台生成」先去处理其他事情，生成完毕不会丢失
                  </p>
                </div>
              ) : monthSummary.error ? (
                <div
                  className="rounded-xl p-4 text-xs space-y-1.5"
                  style={{ background: 'rgba(255,59,48,0.08)', color: 'var(--danger)' }}
                >
                  <div className="font-semibold">生成失败</div>
                  <p>{monthSummary.error}</p>
                </div>
              ) : (
                <MarkdownView content={monthSummary.text || '本月暂无可总结的内容'} />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Minimized Month Summary Floating Pill */}
      {monthSummary && !monthSummary.open && (
        <button
          onClick={() => setMonthSummary((prev) => (prev ? { ...prev, open: true } : null))}
          className="btn-press fixed bottom-5 right-5 px-3.5 py-2 rounded-2xl border text-xs font-medium flex items-center gap-2 z-40"
          style={{
            background: 'var(--bg-surface)',
            borderColor: 'var(--accent)',
            boxShadow: 'var(--shadow-md)',
            color: 'var(--text-primary)'
          }}
        >
          {monthSummary.loading ? (
            <>
              <Loader2 size={13} className="animate-spin" style={{ color: 'var(--accent)' }} />
              正在生成 {monthSummary.label} 总结...
            </>
          ) : monthSummary.error ? (
            <span style={{ color: 'var(--danger)' }}>本月总结生成失败（点击查看）</span>
          ) : (
            <>
              <Sparkles size={13} style={{ color: 'var(--accent)' }} />
              {monthSummary.label} 总结已就绪（点击查看）
            </>
          )}
        </button>
      )}

      {/* Global Search Palette (Ctrl+K) */}
      {searchOpen && (() => {
        const entryItems = searchResult?.entries ?? []
        const noteItems = searchResult?.notes ?? []
        const todoItems = searchResult?.todos ?? []
        const flatActions: Array<() => void> = [
          ...entryItems.map((e) => () => {
            setJournalJump({ date: e.date, entryId: e.id, nonce: Date.now() })
            setRoute('journal')
            setSearchOpen(false)
          }),
          ...noteItems.map(() => () => {
            setRoute('notes')
            setSearchOpen(false)
          }),
          ...todoItems.map(() => () => {
            setRoute('todos')
            setSearchOpen(false)
          })
        ]
        const activeIdx =
          flatActions.length > 0
            ? Math.min(searchSelectedIndex, flatActions.length - 1)
            : -1
        const entryOffset = 0
        const noteOffset = entryItems.length
        const todoOffset = entryItems.length + noteItems.length

        return (
        <div
          className="fixed inset-0 bg-black/35 flex items-start justify-center pt-20 p-4 z-50"
          onClick={() => setSearchOpen(false)}
        >
          <div
            className="w-full max-w-xl rounded-2xl border overflow-hidden"
            style={{
              background: 'var(--bg-surface)',
              borderColor: 'var(--border-hairline)',
              boxShadow: 'var(--shadow-md)'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5 px-4 py-3 border-b" style={{ borderColor: 'var(--border-hairline)' }}>
              <Search size={16} style={{ color: 'var(--text-tertiary)' }} />
              <input
                autoFocus
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value)
                  setSearchSelectedIndex(0)
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                  if (e.key === 'ArrowDown' && flatActions.length > 0) {
                    e.preventDefault()
                    setSearchSelectedIndex((i) => (i + 1) % flatActions.length)
                  } else if (e.key === 'ArrowUp' && flatActions.length > 0) {
                    e.preventDefault()
                    setSearchSelectedIndex((i) => (i - 1 + flatActions.length) % flatActions.length)
                  } else if (e.key === 'Enter' && activeIdx >= 0) {
                    e.preventDefault()
                    flatActions[activeIdx]()
                  }
                }}
                placeholder="搜索每日记录、随手记、待办..."
                className="flex-1 text-sm bg-transparent outline-none"
              />
              <button
                onClick={() => setSearchOpen(false)}
                className="text-[11px] px-2 py-0.5 rounded bg-[var(--bg-subtle)]"
              >
                Esc
              </button>
            </div>
            <div className="max-h-[420px] overflow-y-auto p-3 space-y-3">
              {searchResult ? (
                <>
                  {entryItems.length > 0 && (
                    <div>
                      <div className="text-[11px] font-semibold px-2 mb-1" style={{ color: 'var(--text-tertiary)' }}>
                        每日记录 ({entryItems.length})
                      </div>
                      {entryItems.map((e, i) => {
                        const idx = entryOffset + i
                        const selected = idx === activeIdx
                        const preview = (e.title || e.content.replace(/^[\s#>*\-•+`]+/gm, '').trim()).slice(0, 60)
                        return (
                          <button
                            key={e.id}
                            onMouseEnter={() => setSearchSelectedIndex(idx)}
                            onClick={flatActions[idx]}
                            className={`w-full text-left px-3 py-2 rounded-xl text-xs transition-colors ${
                              selected ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--bg-subtle)]'
                            }`}
                          >
                            <span className="font-medium tabular-nums mr-2">{e.date}</span>
                            <span className="mr-2" style={{ color: e.type_color }}>
                              [{e.type_name}]
                            </span>
                            <span>{preview}</span>
                          </button>
                        )
                      })}
                    </div>
                  )}
                  {noteItems.length > 0 && (
                    <div>
                      <div className="text-[11px] font-semibold px-2 mb-1" style={{ color: 'var(--text-tertiary)' }}>
                        随手记 ({noteItems.length})
                      </div>
                      {noteItems.map((n, i) => {
                        const idx = noteOffset + i
                        const selected = idx === activeIdx
                        return (
                          <button
                            key={n.id}
                            onMouseEnter={() => setSearchSelectedIndex(idx)}
                            onClick={flatActions[idx]}
                            className={`w-full text-left px-3 py-2 rounded-xl text-xs truncate transition-colors ${
                              selected ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--bg-subtle)]'
                            }`}
                          >
                            {n.content.slice(0, 80)}
                          </button>
                        )
                      })}
                    </div>
                  )}
                  {todoItems.length > 0 && (
                    <div>
                      <div className="text-[11px] font-semibold px-2 mb-1" style={{ color: 'var(--text-tertiary)' }}>
                        待办 ({todoItems.length})
                      </div>
                      {todoItems.map((t, i) => {
                        const idx = todoOffset + i
                        const selected = idx === activeIdx
                        return (
                          <button
                            key={t.id}
                            onMouseEnter={() => setSearchSelectedIndex(idx)}
                            onClick={flatActions[idx]}
                            className={`w-full text-left px-3 py-2 rounded-xl text-xs flex justify-between transition-colors ${
                              selected ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--bg-subtle)]'
                            }`}
                          >
                            <span>{t.title}</span>
                            <span className="tabular-nums opacity-60">{t.due_date || ''}</span>
                          </button>
                        )
                      })}
                    </div>
                  )}
                  {flatActions.length === 0 && (
                    <p className="text-center text-xs py-6" style={{ color: 'var(--text-tertiary)' }}>
                      没有找到匹配的内容
                    </p>
                  )}
                </>
              ) : (
                <p className="text-center text-xs py-6" style={{ color: 'var(--text-tertiary)' }}>
                  输入关键词开始搜索
                </p>
              )}
            </div>
          </div>
        </div>
        )
      })()}
    </div>
  )
}
