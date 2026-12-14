import { useCallback, useEffect, useRef, useState } from 'react'
import {
  CalendarRange,
  Check,
  CheckSquare,
  ChevronDown,
  Copy,
  Database,
  MessageSquarePlus,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  RotateCw,
  Send,
  Settings,
  Sparkles,
  Square,
  StickyNote,
  Trash2,
  Undo2,
  X
} from 'lucide-react'
import type { ChatMessage, Conversation, ModelProfile, PetSkin, QuickPromptItem } from '@shared/types'
import { MarkdownView } from '@renderer/shared/MarkdownView'
import { ConfirmDialog } from '@renderer/shared/ConfirmDialog'
import { PetAvatar } from '@renderer/shared/PetAvatar'
import type { ModelHealthState } from '../App'

const QUICK_PROMPTS = [
  {
    icon: CalendarRange,
    title: '回顾本周进展',
    prompt: '总结一下我这周都做了什么？'
  },
  {
    icon: CheckSquare,
    title: '查看今日待办',
    prompt: '我今天还有哪些待办没完成？'
  },
  {
    icon: StickyNote,
    title: '梳理最近灵感',
    prompt: '帮我回顾一下最近记的随手记'
  }
]

function formatMsgTime(ts: number): string {
  const d = new Date(ts)
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${hh}:${mi}`
}

export function ChatPage({
  refreshKey,
  modelHealth,
  onOpenModelSettings
}: {
  refreshKey: number
  modelHealth?: ModelHealthState
  onOpenModelSettings?: () => void
}) {
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [activeConvId, setActiveConvId] = useState<string | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [petName, setPetName] = useState('Mochi')
  const [modelName, setModelName] = useState('')
  const [modelProfiles, setModelProfiles] = useState<ModelProfile[]>([])
  const [activeProfileId, setActiveProfileId] = useState('')
  const [profileMenuOpen, setProfileMenuOpen] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [quickPrompts, setQuickPrompts] = useState<QuickPromptItem[]>([])
  const [quickModalOpen, setQuickModalOpen] = useState(false)
  const [editingQuickId, setEditingQuickId] = useState<string | null>(null)
  const [quickTitleDraft, setQuickTitleDraft] = useState('')
  const [quickPromptDraft, setQuickPromptDraft] = useState('')
  const [skin, setSkin] = useState<PetSkin | null>(null)
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [streamText, setStreamText] = useState('')
  const [toolStatus, setToolStatus] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [expandedSourceMsgId, setExpandedSourceMsgId] = useState<string | null>(null)
  const [pendingDeleteConvId, setPendingDeleteConvId] = useState<string | null>(null)
  const [pendingUndoAction, setPendingUndoAction] = useState<{
    entity: 'entry' | 'note' | 'todo' | 'reminder' | 'memory'
    entity_id: string
    label: string
  } | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [resolvingConfId, setResolvingConfId] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  const bottomRef = useRef<HTMLDivElement | null>(null)
  const composerRef = useRef<HTMLTextAreaElement | null>(null)
  const didInitRef = useRef(false)
  const activeConvIdRef = useRef<string | null>(null)
  const sendingRef = useRef(false)
  const streamingConvIdRef = useRef<string | null>(null)
  const expectingNewConvRef = useRef(false)
  const toastTimerRef = useRef<number | null>(null)

  useEffect(() => {
    activeConvIdRef.current = activeConvId
  }, [activeConvId])

  const showToast = (msg: string) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    setToast(msg)
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2200)
  }

  const loadConversations = useCallback(async () => {
    const [list, settings, skins] = await Promise.all([
      window.deskPet.ai.listConversations(),
      window.deskPet.settings.get(),
      window.deskPet.skins.list()
    ])
    setConversations(list)
    setPetName(settings.pet_name || 'Mochi')
    setModelName(settings.model_name || '')
    setModelProfiles(settings.model_profiles ?? [])
    setActiveProfileId(settings.active_model_profile_id || '')
    setQuickPrompts(settings.quick_prompts ?? [])
    setSkin(skins.find((s) => s.id === settings.pet_skin_id) ?? skins[0] ?? null)
    if (!didInitRef.current) {
      didInitRef.current = true
      if (list.length > 0) {
        setActiveConvId((prev) => prev ?? list[0].id)
      }
    }
  }, [])

  const loadMessages = useCallback(async (convId: string | null) => {
    if (!convId) {
      setMessages([])
      return
    }
    const msgs = await window.deskPet.ai.getMessages(convId)
    setMessages(msgs)
  }, [])

  useEffect(() => {
    void loadConversations()
  }, [loadConversations, refreshKey])

  useEffect(() => {
    void loadMessages(activeConvId)
  }, [activeConvId, loadMessages, refreshKey])

  useEffect(() => {
    const off = window.deskPet.on.aiStream((evt) => {
      if (expectingNewConvRef.current && evt.conversationId) {
        expectingNewConvRef.current = false
        streamingConvIdRef.current = evt.conversationId
        if (!activeConvIdRef.current) {
          activeConvIdRef.current = evt.conversationId
          setActiveConvId(evt.conversationId)
        }
      }
      if (!streamingConvIdRef.current || evt.conversationId !== streamingConvIdRef.current) {
        return
      }
      if (evt.delta) {
        setStreamText((prev) => prev + evt.delta)
        setToolStatus(null)
      }
      if (evt.toolStatus) {
        setToolStatus(evt.toolStatus)
      }
      if (evt.done) {
        const finishedConvId = streamingConvIdRef.current
        streamingConvIdRef.current = null
        expectingNewConvRef.current = false
        sendingRef.current = false
        setStreaming(false)
        setStreamText('')
        setToolStatus(null)
        if (evt.error) setErrorMsg(evt.error)
        void loadConversations()
        if (activeConvIdRef.current === finishedConvId) {
          void loadMessages(finishedConvId)
        }
      }
    })
    return off
  }, [loadConversations, loadMessages])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, streamText])

  useEffect(() => {
    const el = composerRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`
  }, [input])

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim()
    if (!text || streaming || sendingRef.current) return
    sendingRef.current = true
    const targetConvId = activeConvId
    if (!overrideText) setInput('')
    setErrorMsg(null)
    const tempId = `temp-user-${Date.now()}`
    setMessages((prev) => [
      ...prev,
      {
        id: tempId,
        conversation_id: targetConvId ?? '',
        role: 'user',
        content: text,
        tool_calls: null,
        tool_call_id: null,
        created_at: Date.now(),
        updated_at: Date.now(),
        deleted_at: null
      }
    ])
    streamingConvIdRef.current = targetConvId
    expectingNewConvRef.current = !targetConvId
    setStreaming(true)
    setStreamText('')
    try {
      const res = await window.deskPet.ai.sendChat({
        conversationId: targetConvId ?? undefined,
        message: text
      })
      if (activeConvIdRef.current === targetConvId) {
        activeConvIdRef.current = res.conversationId
        setActiveConvId(res.conversationId)
      }
    } catch (err) {
      streamingConvIdRef.current = null
      expectingNewConvRef.current = false
      sendingRef.current = false
      setStreaming(false)
      setStreamText('')
      setErrorMsg(err instanceof Error ? err.message : '发送失败')
      if (targetConvId) {
        void loadMessages(targetConvId)
      } else {
        setMessages((prev) => prev.filter((m) => m.id !== tempId))
      }
    } finally {
      sendingRef.current = false
    }
  }

  const activeConv = conversations.find((c) => c.id === activeConvId)
  const displayModelName = modelHealth?.modelName || modelName
  const healthStatus = modelHealth?.status ?? (displayModelName ? 'ok' : 'unconfigured')

  return (
    <div className="h-full flex overflow-hidden">
      {/* Left Conversation List */}
      {sidebarOpen && (
      <aside
        className="w-[236px] shrink-0 border-r flex flex-col p-3.5 overflow-y-auto scroll-stable"
        style={{ borderColor: 'var(--border-hairline)', background: 'var(--bg-surface)' }}
      >
        <div className="flex items-center justify-between mb-3 px-1">
          <span className="text-[14px] font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
            历史对话
          </span>
          <button
            onClick={() => {
              setActiveConvId(null)
              setMessages([])
              setErrorMsg(null)
            }}
            className="btn-press flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium"
            style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
          >
            <MessageSquarePlus size={13} /> 新对话
          </button>
        </div>

        <div className="space-y-1">
          {conversations.map((c) => {
            const active = c.id === activeConvId
            return (
              <div
                key={c.id}
                onClick={() => setActiveConvId(c.id)}
                className={`group flex items-center justify-between px-3 py-2.5 rounded-xl text-[13px] cursor-pointer transition-colors ${
                  active
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                    : 'text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                <div className="min-w-0 pr-2">
                  <div className="truncate leading-snug">{c.title}</div>
                  <div
                    className="text-[11px] mt-0.5 tabular-nums"
                    style={{ color: active ? 'var(--accent)' : 'var(--text-tertiary)', opacity: active ? 0.8 : 1 }}
                  >
                    {new Date(c.updated_at).toLocaleDateString('zh-CN')}
                  </div>
                </div>
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    setPendingDeleteConvId(c.id)
                  }}
                  className="opacity-0 group-hover:opacity-65 hover:!opacity-100 p-1 rounded-md hover:bg-[var(--bg-surface)]"
                  style={{ color: 'var(--danger)' }}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            )
          })}
          {conversations.length === 0 && (
            <p className="text-center text-xs py-10" style={{ color: 'var(--text-tertiary)' }}>
              暂无历史对话
            </p>
          )}
        </div>
      </aside>
      )}

      {/* Right Chat Workspace */}
      <div
        className="relative flex-1 flex flex-col min-w-0 overflow-hidden"
        style={{ background: 'var(--bg-canvas)' }}
      >
        {/* Chat Top Header */}
        <header
          className="relative z-10 px-6 py-3 border-b flex items-center justify-between gap-3 shrink-0 backdrop-blur-md"
          style={{
            borderColor: 'var(--border-hairline)',
            background: 'var(--bg-elevated)'
          }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              onClick={() => setSidebarOpen((v) => !v)}
              className="btn-press p-1.5 rounded-lg hover:bg-[var(--bg-subtle)] shrink-0"
              style={{ color: 'var(--text-secondary)' }}
              title={sidebarOpen ? '收起历史对话' : '展开历史对话'}
            >
              {sidebarOpen ? <PanelLeftClose size={15} /> : <PanelLeftOpen size={15} />}
            </button>
            {!sidebarOpen && (
              <button
                onClick={() => {
                  setActiveConvId(null)
                  setMessages([])
                  setErrorMsg(null)
                }}
                className="btn-press p-1.5 rounded-lg hover:bg-[var(--bg-subtle)] shrink-0"
                style={{ color: 'var(--accent)' }}
                title="新对话"
              >
                <MessageSquarePlus size={15} />
              </button>
            )}
            <div className="shrink-0">
              <PetAvatar skin={skin} state={streaming ? 'thinking' : 'idle'} size={30} />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold truncate">
                {activeConv?.title || `与 ${petName} 对话`}
              </div>
              {streaming && (
                <div className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                  {petName} 正在回复...
                </div>
              )}
            </div>
          </div>

          <div className="relative flex items-center gap-2 shrink-0">
            <button
              onClick={() => setProfileMenuOpen((v) => !v)}
              className="btn-press inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors hover:border-[var(--accent)]"
              style={{
                background: 'var(--bg-surface)',
                borderColor: 'var(--border-hairline)',
                color:
                  healthStatus === 'error'
                    ? 'var(--danger)'
                    : healthStatus === 'unconfigured'
                      ? 'var(--text-tertiary)'
                      : 'var(--text-secondary)'
              }}
              title={modelHealth?.message || '点击切换或配置 AI 模型'}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${healthStatus === 'checking' ? 'animate-pulse' : ''}`}
                style={{
                  background:
                    healthStatus === 'ok'
                      ? 'var(--success)'
                      : healthStatus === 'error'
                        ? 'var(--danger)'
                        : healthStatus === 'checking'
                          ? 'var(--accent)'
                          : 'var(--text-tertiary)'
                }}
              />
              <span>
                {healthStatus === 'ok'
                  ? displayModelName || '模型可用'
                  : healthStatus === 'checking'
                    ? '检测模型中...'
                    : healthStatus === 'error'
                      ? '模型连接异常'
                      : '未配置模型'}
              </span>
              <ChevronDown size={11} className="opacity-65" />
            </button>
            {profileMenuOpen && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setProfileMenuOpen(false)} />
                <div
                  className="absolute right-0 top-full mt-1.5 w-56 rounded-2xl border p-1.5 z-40 space-y-0.5 text-xs"
                  style={{
                    background: 'var(--bg-surface)',
                    borderColor: 'var(--border-hairline)',
                    boxShadow: 'var(--shadow-md)'
                  }}
                >
                  {modelProfiles.map((prof) => {
                    const isCur = prof.id === activeProfileId
                    return (
                      <button
                        key={prof.id}
                        onClick={async () => {
                          setProfileMenuOpen(false)
                          if (!isCur) {
                            await window.deskPet.settings.activateModelProfile(prof.id)
                            await loadConversations()
                            showToast(`已切换模型：${prof.name}`)
                          }
                        }}
                        className={`w-full text-left px-2.5 py-2 rounded-xl flex items-center justify-between gap-2 transition-colors ${
                          isCur
                            ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                            : 'hover:bg-[var(--bg-subtle)]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="truncate">{prof.name}</div>
                          <div className="text-[10px] truncate opacity-65">{prof.model_name}</div>
                        </div>
                        {isCur && <Check size={12} className="shrink-0" />}
                      </button>
                    )
                  })}
                  <div className="border-t my-1" style={{ borderColor: 'var(--border-hairline)' }} />
                  <button
                    onClick={() => {
                      setProfileMenuOpen(false)
                      onOpenModelSettings?.()
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded-xl flex items-center gap-1.5 hover:bg-[var(--bg-subtle)]"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    <Settings size={12} /> 管理模型配置
                  </button>
                </div>
              </>
            )}
          </div>
        </header>

        {/* Message Stream */}
        <div className="relative z-10 flex-1 overflow-y-auto scroll-stable px-6 py-5">
          <div className="max-w-3xl w-full mx-auto space-y-5">
            {messages.length === 0 && !streaming && (
              <div className="flex flex-col items-center justify-center text-center py-12 space-y-6">
                <div className="relative">
                  <div
                    className="w-20 h-20 rounded-3xl flex items-center justify-center border"
                    style={{
                      background: 'var(--bg-elevated)',
                      borderColor: 'var(--border-hairline)',
                      boxShadow: 'var(--shadow-md)'
                    }}
                  >
                    <PetAvatar skin={skin} state="idle" size={62} />
                  </div>
                </div>
                <h2 className="text-lg font-semibold tracking-tight">你好，我是 {petName}</h2>
                <div className="w-full max-w-xl space-y-2.5">
                  <div className="grid grid-cols-3 gap-2.5">
                    {quickPrompts.map((item, idx) => {
                      const Icon =
                        idx % 3 === 0 ? CalendarRange : idx % 3 === 1 ? CheckSquare : StickyNote
                      return (
                        <div
                          key={item.id}
                          onClick={() => void handleSend(item.prompt)}
                          className="btn-press group relative text-left p-3.5 rounded-2xl border cursor-pointer transition-all hover:border-[var(--accent)]"
                          style={{
                            background: 'var(--bg-elevated)',
                            borderColor: 'var(--border-hairline)',
                            boxShadow: 'var(--shadow-sm)'
                          }}
                        >
                          <div className="absolute top-2 right-2 flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                            <button
                              onClick={(e) => {
                                e.stopPropagation()
                                setEditingQuickId(item.id)
                                setQuickTitleDraft(item.title)
                                setQuickPromptDraft(item.prompt)
                                setQuickModalOpen(true)
                              }}
                              className="p-1 rounded-md hover:bg-[var(--bg-subtle)]"
                              style={{ color: 'var(--text-secondary)' }}
                              title="编辑快捷指令"
                            >
                              <Pencil size={11} />
                            </button>
                            <button
                              onClick={async (e) => {
                                e.stopPropagation()
                                const next = quickPrompts.filter((q) => q.id !== item.id)
                                setQuickPrompts(next)
                                await window.deskPet.settings.update({ quick_prompts: next })
                              }}
                              className="p-1 rounded-md hover:bg-[var(--bg-subtle)]"
                              style={{ color: 'var(--danger)' }}
                              title="删除快捷指令"
                            >
                              <Trash2 size={11} />
                            </button>
                          </div>
                          <div
                            className="w-7 h-7 rounded-xl flex items-center justify-center mb-2"
                            style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                          >
                            <Icon size={14} />
                          </div>
                          <div className="text-xs font-medium mb-0.5 pr-8 truncate">{item.title}</div>
                          <div
                            className="text-[11px] leading-snug line-clamp-2"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            {item.prompt}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                  <div className="flex justify-center">
                    <button
                      onClick={() => {
                        setEditingQuickId(null)
                        setQuickTitleDraft('')
                        setQuickPromptDraft('')
                        setQuickModalOpen(true)
                      }}
                      className="btn-press inline-flex items-center gap-1 px-3 py-1 rounded-full border text-[11px] hover:bg-[var(--bg-subtle)]"
                      style={{ borderColor: 'var(--border-hairline)', color: 'var(--text-secondary)' }}
                    >
                      <Plus size={11} /> 自定义快捷指令
                    </button>
                  </div>
                </div>
              </div>
            )}

            {messages.map((m, idx) => {
              const isUser = m.role === 'user'
              const prevUserMsg = !isUser
                ? [...messages.slice(0, idx)].reverse().find((x) => x.role === 'user')
                : undefined
              return (
                <div
                  key={m.id}
                  className={`group flex gap-2.5 ${isUser ? 'justify-end' : 'justify-start items-start'}`}
                >
                  {!isUser && (
                    <div
                      className="w-8 h-8 rounded-xl border flex items-center justify-center shrink-0 mt-0.5"
                      style={{
                        background: 'var(--bg-elevated)',
                        borderColor: 'var(--border-hairline)'
                      }}
                    >
                      <PetAvatar skin={skin} state="idle" size={26} />
                    </div>
                  )}

                  <div className={`flex flex-col max-w-[80%] ${isUser ? 'items-end' : 'items-start'}`}>
                    <div
                      className="flex items-center gap-2 mb-1 px-1 text-[10px]"
                      style={{ color: 'var(--text-tertiary)' }}
                    >
                      {!isUser && <span className="font-medium">{petName}</span>}
                      <span className="tabular-nums">{formatMsgTime(m.created_at)}</span>
                    </div>

                    <div
                      className={`px-4 py-3 text-sm ${
                        isUser
                          ? 'rounded-2xl rounded-tr-sm'
                          : 'rounded-2xl rounded-tl-sm backdrop-blur-sm'
                      }`}
                      style={{
                        background: isUser ? 'var(--accent)' : 'var(--bg-elevated)',
                        color: isUser ? '#FFFFFF' : 'var(--text-primary)',
                        border: isUser ? 'none' : '1px solid var(--border-hairline)',
                        boxShadow: isUser ? '0 2px 10px rgba(0, 113, 227, 0.2)' : 'var(--shadow-sm)'
                      }}
                    >
                      {isUser ? (
                        <p className="whitespace-pre-wrap leading-relaxed break-words">{m.content}</p>
                      ) : (
                        <MarkdownView content={m.content} />
                      )}

                      {m.sources && (
                        <div
                          className="mt-2.5 pt-2 border-t text-[11px]"
                          style={{ borderColor: 'var(--border-hairline)', color: 'var(--text-secondary)' }}
                        >
                          <button
                            onClick={() =>
                              setExpandedSourceMsgId(expandedSourceMsgId === m.id ? null : m.id)
                            }
                            className="flex items-center gap-1 hover:underline"
                          >
                            <Database size={11} />
                            读取了 {m.sources.entries} 篇记录、{m.sources.notes} 条随手记、{m.sources.todos} 条待办
                          </button>
                          {expandedSourceMsgId === m.id && m.sources.details.length > 0 && (
                            <ul className="mt-1 pl-4 list-disc space-y-0.5">
                              {m.sources.details.map((d, i) => (
                                <li key={i}>{d}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}

                      {m.undo_actions && m.undo_actions.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap gap-1.5">
                          {m.undo_actions.map((act) => (
                            <button
                              key={act.id}
                              disabled={Boolean(act.undone)}
                              onClick={() =>
                                setPendingUndoAction({
                                  entity: act.entity,
                                  entity_id: act.entity_id,
                                  label: act.label
                                })
                              }
                              className="btn-press flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] border disabled:opacity-50"
                              style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-canvas)' }}
                            >
                              <Undo2 size={11} /> {act.undone ? `已撤销：${act.label}` : `撤销：${act.label}`}
                            </button>
                          ))}
                        </div>
                      )}

                      {m.pending_confirmations && m.pending_confirmations.length > 0 && (
                        <div className="mt-3 space-y-2">
                          {m.pending_confirmations.map((conf) => {
                            const isDelete = conf.tool.includes('delete_')
                            const isBrowserAction = conf.tool.startsWith('browser_') && !isDelete
                            const isResolving = resolvingConfId === conf.id
                            return (
                              <div
                                key={conf.id}
                                className="rounded-xl border p-3 text-xs space-y-2"
                                style={{
                                  borderColor: isDelete ? 'var(--danger)' : 'var(--border-strong)',
                                  background: 'var(--bg-canvas)'
                                }}
                              >
                                <div
                                  className="font-semibold"
                                  style={{ color: isDelete ? 'var(--danger)' : 'var(--text-primary)' }}
                                >
                                  {conf.title}
                                </div>
                                {isDelete ? (
                                  <div className="p-2 rounded-lg text-[11px]" style={{ background: 'var(--bg-surface)' }}>
                                    <div className="font-medium mb-1 opacity-60">待删除内容</div>
                                    <pre className="whitespace-pre-wrap font-sans">
                                      {JSON.stringify(conf.before, null, 2)}
                                    </pre>
                                  </div>
                                ) : isBrowserAction ? (
                                  <div className="p-2 rounded-lg text-[11px]" style={{ background: 'var(--bg-surface)' }}>
                                    <div className="font-medium mb-1" style={{ color: 'var(--accent)' }}>
                                      待执行浏览器操作
                                    </div>
                                    <pre className="whitespace-pre-wrap font-sans">
                                      {JSON.stringify({ ...conf.before, ...conf.after }, null, 2)}
                                    </pre>
                                  </div>
                                ) : (
                                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                                    <div className="p-2 rounded-lg" style={{ background: 'var(--bg-surface)' }}>
                                      <div className="font-medium mb-1 opacity-60">修改前</div>
                                      <pre className="whitespace-pre-wrap font-sans">
                                        {JSON.stringify(conf.before, null, 2)}
                                      </pre>
                                    </div>
                                    <div className="p-2 rounded-lg" style={{ background: 'var(--bg-surface)' }}>
                                      <div className="font-medium mb-1" style={{ color: 'var(--accent)' }}>
                                        修改后
                                      </div>
                                      <pre className="whitespace-pre-wrap font-sans">
                                        {JSON.stringify(conf.after, null, 2)}
                                      </pre>
                                    </div>
                                  </div>
                                )}
                                {conf.status === 'pending' ? (
                                  <div className="flex gap-2">
                                    <button
                                      disabled={isResolving}
                                      onClick={async () => {
                                        setResolvingConfId(conf.id)
                                        try {
                                          await window.deskPet.ai.resolveConfirmation(conf.id, true)
                                          await loadMessages(activeConvId)
                                        } catch (err) {
                                          showToast(
                                            err instanceof Error
                                              ? err.message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, '')
                                              : '操作执行失败'
                                          )
                                        } finally {
                                          setResolvingConfId(null)
                                        }
                                      }}
                                      className="btn-press flex items-center gap-1 px-3 py-1 rounded-lg text-white disabled:opacity-50"
                                      style={{ background: isDelete ? 'var(--danger)' : 'var(--accent)' }}
                                    >
                                      <Check size={12} />{' '}
                                      {isResolving
                                        ? '执行中...'
                                        : isDelete
                                          ? '确认删除'
                                          : isBrowserAction
                                            ? '确认执行'
                                            : '确认修改'}
                                    </button>
                                    <button
                                      disabled={isResolving}
                                      onClick={async () => {
                                        setResolvingConfId(conf.id)
                                        try {
                                          await window.deskPet.ai.resolveConfirmation(conf.id, false)
                                          await loadMessages(activeConvId)
                                        } catch (err) {
                                          showToast(
                                            err instanceof Error
                                              ? err.message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, '')
                                              : '取消失败'
                                          )
                                        } finally {
                                          setResolvingConfId(null)
                                        }
                                      }}
                                      className="btn-press flex items-center gap-1 px-3 py-1 rounded-lg border disabled:opacity-50"
                                      style={{ borderColor: 'var(--border-strong)' }}
                                    >
                                      <X size={12} /> 取消
                                    </button>
                                  </div>
                                ) : (
                                  <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                                    {conf.status === 'confirmed'
                                      ? isDelete
                                        ? '已确认删除'
                                        : isBrowserAction
                                          ? '已确认执行'
                                          : '已确认生效'
                                      : '已取消操作'}
                                  </div>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>

                    {/* Assistant quick action bar */}
                    {!isUser && (
                      <div
                        className="flex items-center gap-1 mt-1 px-1 opacity-0 group-hover:opacity-100 transition-opacity text-[11px]"
                        style={{ color: 'var(--text-tertiary)' }}
                      >
                        <button
                          onClick={() => {
                            void navigator.clipboard.writeText(m.content)
                            setCopiedId(m.id)
                            window.setTimeout(() => setCopiedId(null), 1600)
                          }}
                          className="btn-press inline-flex items-center gap-1 px-2 py-0.5 rounded-lg hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                        >
                          {copiedId === m.id ? <Check size={11} /> : <Copy size={11} />}
                          {copiedId === m.id ? '已复制' : '复制'}
                        </button>
                        <button
                          onClick={async () => {
                            await window.deskPet.notes.create({ content: m.content })
                            showToast('已存为随手记')
                          }}
                          className="btn-press inline-flex items-center gap-1 px-2 py-0.5 rounded-lg hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                        >
                          <StickyNote size={11} /> 存为随手记
                        </button>
                        {prevUserMsg && !streaming && (
                          <button
                            onClick={() => void handleSend(prevUserMsg.content)}
                            className="btn-press inline-flex items-center gap-1 px-2 py-0.5 rounded-lg hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                          >
                            <RotateCw size={11} /> 重新生成
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )
            })}

            {streaming &&
              (streamingConvIdRef.current === activeConvId ||
                (expectingNewConvRef.current && !activeConvId)) && (
              <div className="flex gap-2.5 items-start">
                <div
                  className="w-8 h-8 rounded-xl border flex items-center justify-center shrink-0 mt-0.5"
                  style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border-hairline)' }}
                >
                  <PetAvatar skin={skin} state="thinking" size={26} />
                </div>
                <div
                  className="max-w-[80%] rounded-2xl rounded-tl-sm px-4 py-3 text-sm border backdrop-blur-sm"
                  style={{
                    background: 'var(--bg-elevated)',
                    borderColor: 'var(--border-hairline)',
                    boxShadow: 'var(--shadow-sm)'
                  }}
                >
                  {toolStatus && (
                    <div
                      className="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-0.5 rounded-full mb-2"
                      style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                    >
                      <Sparkles size={11} className="animate-pulse" />
                      {toolStatus}
                    </div>
                  )}
                  {streamText ? (
                    <MarkdownView content={streamText} />
                  ) : (
                    <div className="flex items-center gap-1.5 py-1">
                      <span
                        className="w-1.5 h-1.5 rounded-full animate-bounce"
                        style={{ background: 'var(--accent)', animationDelay: '0ms' }}
                      />
                      <span
                        className="w-1.5 h-1.5 rounded-full animate-bounce"
                        style={{ background: 'var(--accent)', animationDelay: '140ms' }}
                      />
                      <span
                        className="w-1.5 h-1.5 rounded-full animate-bounce"
                        style={{ background: 'var(--accent)', animationDelay: '280ms' }}
                      />
                    </div>
                  )}
                </div>
              </div>
            )}

            {errorMsg && (
              <div
                className="rounded-xl px-4 py-2.5 text-xs flex items-center justify-between"
                style={{ background: 'rgba(255,59,48,0.08)', color: 'var(--danger)' }}
              >
                <span>{errorMsg}</span>
                <button onClick={() => setErrorMsg(null)} className="underline">
                  关闭
                </button>
              </div>
            )}

            <div ref={bottomRef} />
          </div>
        </div>

        {/* Floating Composer Footer */}
        <div className="relative z-10 px-6 pb-5 pt-2 shrink-0">
          <div
            className="max-w-3xl mx-auto flex items-end gap-2 p-2 rounded-2xl border backdrop-blur-md"
            style={{
              background: 'var(--bg-elevated)',
              borderColor: 'var(--border-strong)',
              boxShadow: 'var(--shadow-md)'
            }}
          >
            <textarea
              ref={composerRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  void handleSend()
                }
              }}
              placeholder={`给 ${petName} 发消息...`}
              className="flex-1 px-3 py-2 bg-transparent text-sm leading-relaxed outline-none resize-none overflow-y-auto max-h-[140px] break-words"
            />
            {streaming ? (
              <button
                onClick={() => {
                  const targetId = streamingConvIdRef.current || activeConvId
                  if (targetId) void window.deskPet.ai.stopStream(targetId)
                }}
                className="btn-press flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium text-white shrink-0"
                style={{ background: 'var(--danger)' }}
              >
                <Square size={13} /> 停止
              </button>
            ) : (
              <button
                onClick={() => void handleSend()}
                className="btn-press flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium text-white shrink-0"
                style={{ background: 'var(--accent)' }}
              >
                <Send size={13} /> 发送
              </button>
            )}
          </div>
        </div>
      </div>

      {quickModalOpen && (
        <div
          className="fixed inset-0 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-5 z-50"
          onClick={() => setQuickModalOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border overflow-hidden"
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
              <h3 className="text-sm font-semibold">
                {editingQuickId ? '编辑快捷指令' : '新建快捷指令'}
              </h3>
              <button
                onClick={() => setQuickModalOpen(false)}
                className="p-1 rounded-lg hover:bg-[var(--bg-subtle)]"
              >
                <X size={15} />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <label className="block space-y-1">
                <span className="font-medium">按钮名称</span>
                <input
                  value={quickTitleDraft}
                  onChange={(e) => setQuickTitleDraft(e.target.value)}
                  placeholder="输入简短标题"
                  className="w-full px-3 py-2 rounded-xl border bg-transparent outline-none focus:border-[var(--accent)]"
                  style={{ borderColor: 'var(--border-strong)' }}
                />
              </label>
              <label className="block space-y-1">
                <span className="font-medium">发送给 AI 的指令</span>
                <textarea
                  rows={3}
                  value={quickPromptDraft}
                  onChange={(e) => setQuickPromptDraft(e.target.value)}
                  placeholder="输入点击后自动发送的内容"
                  className="w-full p-3 rounded-xl border bg-transparent outline-none focus:border-[var(--accent)]"
                  style={{ borderColor: 'var(--border-strong)' }}
                />
              </label>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  onClick={() => setQuickModalOpen(false)}
                  className="btn-press px-3.5 py-1.5 rounded-xl border"
                  style={{ borderColor: 'var(--border-strong)' }}
                >
                  取消
                </button>
                <button
                  onClick={async () => {
                    if (!quickTitleDraft.trim() || !quickPromptDraft.trim()) return
                    const next = editingQuickId
                      ? quickPrompts.map((q) =>
                          q.id === editingQuickId
                            ? { ...q, title: quickTitleDraft.trim(), prompt: quickPromptDraft.trim() }
                            : q
                        )
                      : [
                          ...quickPrompts,
                          {
                            id: `qp-${Date.now().toString(36)}`,
                            title: quickTitleDraft.trim(),
                            prompt: quickPromptDraft.trim()
                          }
                        ]
                    setQuickPrompts(next)
                    await window.deskPet.settings.update({ quick_prompts: next })
                    setQuickModalOpen(false)
                    showToast('快捷指令已保存')
                  }}
                  className="btn-press px-4 py-1.5 rounded-xl text-white font-medium"
                  style={{ background: 'var(--accent)' }}
                >
                  保存
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingUndoAction)}
        title="确认撤销？"
        description={`确定要撤销「${pendingUndoAction?.label ?? ''}」吗？`}
        confirmLabel="确认撤销"
        onCancel={() => setPendingUndoAction(null)}
        onConfirm={async () => {
          const act = pendingUndoAction
          setPendingUndoAction(null)
          if (!act) return
          try {
            await window.deskPet.ai.undoAction(act.entity, act.entity_id)
            await loadMessages(activeConvId)
            showToast('已撤销')
          } catch (err) {
            showToast(err instanceof Error ? err.message : '撤销失败')
          }
        }}
      />

      <ConfirmDialog
        open={Boolean(pendingDeleteConvId)}
        title="删除这段对话？"
        description="确定要删除这段历史对话吗？"
        confirmLabel="确认删除"
        onCancel={() => setPendingDeleteConvId(null)}
        onConfirm={async () => {
          const id = pendingDeleteConvId
          setPendingDeleteConvId(null)
          if (!id) return
          await window.deskPet.ai.deleteConversation(id)
          if (activeConvId === id) setActiveConvId(null)
          await loadConversations()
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
