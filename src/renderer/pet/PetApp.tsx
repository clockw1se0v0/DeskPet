import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Check,
  Clock,
  Copy,
  Database,
  ExternalLink,
  MessageSquarePlus,
  Pause,
  Play,
  RefreshCw,
  Send,
  Snowflake,
  Square,
  Timer,
  Trash2,
  Undo2,
  X
} from 'lucide-react'
import type {
  AppSettings,
  ChatMessage,
  FocusSessionState,
  Note,
  PetBubbleNotification,
  PetCustomAction,
  PetSkin,
  PetState,
  Todo,
  TodoPriority
} from '@shared/types'
import { isLocalModelUrl } from '@shared/model-presets'
import { PetAvatar } from '@renderer/shared/PetAvatar'
import { MarkdownView } from '@renderer/shared/MarkdownView'
import { SnowfallCanvas } from '@renderer/shared/SnowfallCanvas'

type InputMode = 'ask' | 'note' | 'todo'

const PET_HAPPY_LINES = [
  '嘿嘿，好舒服～',
  '摸摸头，今天也要顺顺利利！',
  '我在呢，随时叫我～',
  '能量充满！有什么要记的吗？',
  '被顺毛了，开心得想转个圈～',
  '别光顾着摸我，记得喝口水呀。',
  '收到投喂的好心情！继续陪你干活。',
  '软乎乎的头被你摸热啦～',
  '有我在桌面守着，安心推进就好。',
  '摸一下充 10% 电量，再摸一下就满格啦！',
  '哎呀痒痒的～今天过得怎么样？',
  '随时待命，想记待办还是聊两句都行～'
]

const PRIORITY_COLORS: Record<TodoPriority, string> = {
  none: 'transparent',
  low: '#34C759',
  medium: '#FF9500',
  high: '#FF3B30'
}

const MODE_TO_MAIN_ROUTE: Record<InputMode, string> = {
  ask: 'chat',
  note: 'notes',
  todo: 'todos'
}

function formatShortTime(ts: number): string {
  const d = new Date(ts)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}/${dd} ${hh}:${mi}`
}

function formatCountdown(sec: number): string {
  const safe = Math.max(0, Math.floor(sec))
  const m = Math.floor(safe / 60)
  const s = safe % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

const IDLE_FOCUS_STATE: FocusSessionState = {
  phase: 'idle',
  label: '',
  todo_id: null,
  duration_sec: 0,
  remaining_sec: 0,
  paused: false,
  started_at: null
}

export function PetApp() {
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [skin, setSkin] = useState<PetSkin | null>(null)
  const [petState, setPetState] = useState<PetState>('idle')
  const [expanded, setExpanded] = useState(false)
  const [mode, setMode] = useState<InputMode>('ask')

  const [inputText, setInputText] = useState('')
  const [recentNotes, setRecentNotes] = useState<Note[]>([])
  const [pendingTodos, setPendingTodos] = useState<Todo[]>([])
  const [conversationId, setConversationId] = useState<string | undefined>(undefined)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [streaming, setStreaming] = useState(false)
  const [streamText, setStreamText] = useState('')
  const [toolStatus, setToolStatus] = useState<string | null>(null)
  const [errorText, setErrorText] = useState<string | null>(null)
  const [lastPrompt, setLastPrompt] = useState<string | null>(null)
  const [quickFeedback, setQuickFeedback] = useState<string | null>(null)
  const [notification, setNotification] = useState<PetBubbleNotification | null>(null)
  const [expandedSourceId, setExpandedSourceId] = useState<string | null>(null)
  const [focusState, setFocusState] = useState<FocusSessionState>(IDLE_FOCUS_STATE)
  const [focusPanelOpen, setFocusPanelOpen] = useState(false)
  const [focusMinutes, setFocusMinutes] = useState(30)
  const [focusMinutesInput, setFocusMinutesInput] = useState('30')
  const focusMinInitRef = useRef(false)
  const [focusLabel, setFocusLabel] = useState('')
  const [focusTodoId, setFocusTodoId] = useState('')
  const snowEnabled = settings?.snow_enabled ?? true
  const clickThrough = settings?.pet_click_through ?? false
  const clickThroughModifier = settings?.pet_click_through_modifier ?? 'Alt'
  const modifierBypassRef = useRef(false)

  const toggleSnow = () => {
    const next = !snowEnabled
    setSettings((prev) => (prev ? { ...prev, snow_enabled: next } : prev))
    void window.deskPet.settings.update({ snow_enabled: next })
  }

  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const chatBottomRef = useRef<HTMLDivElement | null>(null)
  const streamingConvIdRef = useRef<string | null>(null)
  const expectingNewConvRef = useRef(false)
  const convIdRef = useRef<string | undefined>(undefined)
  const sendingRef = useRef(false)
  const [toastActionBusy, setToastActionBusy] = useState(false)
  const [resolvingConfId, setResolvingConfId] = useState<string | null>(null)
  const [confirmingUndoId, setConfirmingUndoId] = useState<string | null>(null)
  const [petFlipX, setPetFlipX] = useState(false)
  const [activeCustomAction, setActiveCustomAction] = useState<PetCustomAction | null>(null)
  const petHoveredRef = useRef(false)
  const skinRef = useRef<PetSkin | null>(null)
  skinRef.current = skin
  const customActionTimerRef = useRef<number | null>(null)

  const playCustomAction = useCallback((action: PetCustomAction, durationMs = 6000) => {
    setActiveCustomAction(action)
    if (customActionTimerRef.current) window.clearTimeout(customActionTimerRef.current)
    customActionTimerRef.current = window.setTimeout(() => {
      setActiveCustomAction(null)
    }, durationMs)
  }, [])

  useEffect(() => {
    convIdRef.current = conversationId
  }, [conversationId])
  const dragRef = useRef<{ dragging: boolean; moved: boolean; startX: number; startY: number }>({
    dragging: false,
    moved: false,
    startX: 0,
    startY: 0
  })
  const clickTimerRef = useRef<number | null>(null)
  const petMotionRef = useRef<{ lastX: number; reversals: number; lastDir: number; lastTs: number }>({
    lastX: 0,
    reversals: 0,
    lastDir: 0,
    lastTs: 0
  })
  const happyTimerRef = useRef<number | null>(null)
  const lastHappyLineRef = useRef<string>('')

  const triggerTemporaryHappy = useCallback((line?: string) => {
    setPetState('happy')
    if (line) {
      setQuickFeedback(line)
      window.setTimeout(() => setQuickFeedback(null), 2400)
    }
    if (happyTimerRef.current) window.clearTimeout(happyTimerRef.current)
    happyTimerRef.current = window.setTimeout(() => {
      setPetState((cur) => (cur === 'happy' ? 'idle' : cur))
    }, 2200)
  }, [])

  const loadConfig = useCallback(async () => {
    const [s, skins] = await Promise.all([
      window.deskPet.settings.get(),
      window.deskPet.skins.list()
    ])
    setSettings(s)
    if (!focusMinInitRef.current) {
      focusMinInitRef.current = true
      const defMin = s.focus_default_minutes || 30
      setFocusMinutes(defMin)
      setFocusMinutesInput(String(defMin))
    }
    document.documentElement.setAttribute('data-theme', s.theme)
    document.documentElement.setAttribute('data-accent', s.accent_color || 'blue')
    const matched = skins.find((x) => x.id === s.pet_skin_id) ?? skins[0] ?? null
    setSkin(matched)
    if (s.dnd_manual) {
      setPetState('sleeping')
    } else if (!s.has_api_key && !isLocalModelUrl(s.model_base_url)) {
      setPetState('offline')
    }
  }, [])

  const refreshQuickLists = useCallback(async () => {
    const [notesList, todosList] = await Promise.all([
      window.deskPet.notes.list({ limit: 20 }),
      window.deskPet.todos.list('all')
    ])
    setRecentNotes(notesList)
    const pending = todosList
      .filter((t) => !t.parent_id && t.status === 'pending')
      .sort((a, b) => {
        if (a.due_date && !b.due_date) return -1
        if (!a.due_date && b.due_date) return 1
        if (a.due_date && b.due_date && a.due_date !== b.due_date) {
          return a.due_date.localeCompare(b.due_date)
        }
        return b.created_at - a.created_at
      })
    setPendingTodos(pending)
  }, [])

  const refreshMessages = useCallback(async (convId?: string) => {
    if (!convId) return
    const list = await window.deskPet.ai.getMessages(convId)
    setMessages(list)
  }, [])

  useEffect(() => {
    void loadConfig()
    void refreshQuickLists()
    void window.deskPet.focus.getState().then(setFocusState).catch(() => {})

    // First-launch friendly welcome greeting (shown once per installation)
    let welcomeTimer: number | null = null
    let welcomeDismissTimer: number | null = null
    try {
      if (!window.localStorage.getItem('deskpet_welcomed_v1')) {
        welcomeTimer = window.setTimeout(() => {
          window.localStorage.setItem('deskpet_welcomed_v1', '1')
          triggerTemporaryHappy()
          setNotification((cur) =>
            cur ?? {
              id: 'welcome-onboarding',
              kind: 'custom',
              title: '你好呀，欢迎来到 DeskPet ✨',
              body: '摸摸头可以互动，双击我可随时聊天或记待办；打开主窗口还能 DIY 专属皮肤或一键接入本地 Ollama 模型～',
              actions: [],
              created_at: Date.now()
            }
          )
          welcomeDismissTimer = window.setTimeout(() => {
            setNotification((cur) => (cur?.id === 'welcome-onboarding' ? null : cur))
          }, 12000)
        }, 1400)
      }
    } catch {
      // ignore storage errors
    }
    const offFocusState = window.deskPet.on.focusState((st) => {
      setFocusState(st)
    })
    const offData = window.deskPet.on.dataChanged((evt) => {
      if (evt.scope === 'settings' || evt.scope === 'skins' || evt.scope === 'all') {
        void loadConfig()
      }
      if (evt.scope === 'notes' || evt.scope === 'todos' || evt.scope === 'all') {
        void refreshQuickLists()
      }
      if ((evt.scope === 'conversations' || evt.scope === 'all') && convIdRef.current) {
        void refreshMessages(convIdRef.current)
      }
    })
    const offState = window.deskPet.on.petStateChange((nextState) => {
      if (nextState === 'happy') {
        triggerTemporaryHappy()
      } else {
        setPetState(nextState)
      }
    })
    const offPlayAction = window.deskPet.on.petPlayAction((actionName) => {
      const list = skinRef.current?.custom_actions ?? []
      if (list.length === 0) return
      const matched =
        list.find((a) => a.name === actionName) ??
        list.find((a) => a.name.includes(actionName) || actionName.includes(a.name))
      if (matched) {
        playCustomAction(matched, 6500)
      }
    })
    const offNotif = window.deskPet.on.petNotification((notif) => {
      setNotification(notif)
    })
    const offFocus = window.deskPet.on.petFocusInput((targetMode) => {
      if (targetMode) setMode(targetMode)
      setExpanded(true)
      setPetState('listening')
      requestAnimationFrame(() => inputRef.current?.focus())
    })
    const offCollapse = window.deskPet.on.petCollapse(() => {
      setExpanded(false)
      setNotification(null)
      setPetState((cur) => (cur === 'listening' || cur === 'reminding' ? 'idle' : cur))
    })
    const offStream = window.deskPet.on.aiStream((evt) => {
      if (expectingNewConvRef.current && evt.conversationId) {
        expectingNewConvRef.current = false
        streamingConvIdRef.current = evt.conversationId
        setConversationId(evt.conversationId)
      }
      if (!streamingConvIdRef.current || evt.conversationId !== streamingConvIdRef.current) {
        return
      }
      if (evt.delta) {
        setPetState('speaking')
        setStreamText((prev) => prev + evt.delta)
        setToolStatus(null)
      }
      if (evt.toolStatus) {
        setPetState('thinking')
        setToolStatus(evt.toolStatus)
      }
      if (evt.done) {
        const finishedConvId = streamingConvIdRef.current
        streamingConvIdRef.current = null
        expectingNewConvRef.current = false
        sendingRef.current = false
        setStreaming(false)
        setToolStatus(null)
        setStreamText('')
        if (evt.error) {
          setErrorText(evt.error)
          setPetState('offline')
          if (finishedConvId && convIdRef.current === finishedConvId) {
            void refreshMessages(finishedConvId)
          }
        } else {
          setPetState('listening')
          if (finishedConvId && (!convIdRef.current || convIdRef.current === finishedConvId)) {
            setConversationId(finishedConvId)
            void refreshMessages(finishedConvId)
          }
        }
      }
    })

    return () => {
      offData()
      offState()
      offPlayAction()
      offNotif()
      offFocus()
      offFocusState()
      offCollapse()
      offStream()
      if (welcomeTimer) window.clearTimeout(welcomeTimer)
      if (welcomeDismissTimer) window.clearTimeout(welcomeDismissTimer)
    }
  }, [loadConfig, refreshMessages, refreshQuickLists, triggerTemporaryHappy])

  useEffect(() => {
    if (mode === 'ask') {
      chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
  }, [messages, streamText, mode])

  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    if (!inputText) {
      el.style.height = ''
      return
    }
    el.style.height = `${Math.min(el.scrollHeight, 108)}px`
  }, [inputText, expanded])

  const dismissToast = useCallback(() => {
    setNotification(null)
    setPetState((cur) => (cur === 'reminding' ? 'idle' : cur))
    void window.deskPet.window.setPetToast(false)
  }, [])

  const setExpandedState = useCallback((next: boolean) => {
    setExpanded(next)
    void window.deskPet.window.setPetExpanded(next)
    if (next) {
      setPetState((cur) => (cur === 'idle' ? 'listening' : cur))
      requestAnimationFrame(() => inputRef.current?.focus())
    } else {
      setNotification(null)
      setPetState((cur) => (cur === 'listening' || cur === 'reminding' ? 'idle' : cur))
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return
      if (e.key === 'Escape' && expanded) {
        setExpandedState(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [expanded, setExpandedState])

  // Optional autonomous desktop micro-behaviors (gentle stroll, brief happy wiggle, micro-nap)
  useEffect(() => {
    if (!settings?.pet_autonomous_actions || expanded || notification || petState !== 'idle') {
      return
    }
    let cancelled = false
    let triggerTimer: number | null = null
    let stepTimer: number | null = null
    let poseTimer: number | null = null

    const scheduleNext = () => {
      if (cancelled) return
      const delayMs = 24000 + Math.floor(Math.random() * 18000)
      triggerTimer = window.setTimeout(() => {
        if (cancelled) return
        if (dragRef.current.dragging || petHoveredRef.current) {
          scheduleNext()
          return
        }
        const customList = skinRef.current?.custom_actions ?? []
        const roll = Math.random()
        if (customList.length > 0 && roll < 0.38) {
          const picked = customList[Math.floor(Math.random() * customList.length)]
          if (picked) {
            playCustomAction(picked, 6000)
            poseTimer = window.setTimeout(() => {
              scheduleNext()
            }, 6200)
            return
          }
        }
        if (roll < 0.65) {
          const dir = Math.random() < 0.5 ? -1 : 1
          setPetFlipX(dir < 0)
          let stepsLeft = 8 + Math.floor(Math.random() * 6)
          const walkStep = async () => {
            if (cancelled) return
            if (stepsLeft <= 0 || dragRef.current.dragging || petHoveredRef.current) {
              scheduleNext()
              return
            }
            stepsLeft -= 1
            try {
              const res = await window.deskPet.window.nudgePetPosition(dir * 5)
              if (!res.moved || res.hitEdge) {
                scheduleNext()
                return
              }
            } catch {
              scheduleNext()
              return
            }
            stepTimer = window.setTimeout(() => void walkStep(), 85)
          }
          void walkStep()
        } else if (roll < 0.8) {
          setPetState('happy')
          poseTimer = window.setTimeout(() => {
            setPetState((cur) => (cur === 'happy' ? 'idle' : cur))
          }, 2200)
        } else {
          setPetState('sleeping')
          poseTimer = window.setTimeout(() => {
            setPetState((cur) => (cur === 'sleeping' ? 'idle' : cur))
          }, 4500)
        }
      }, delayMs)
    }

    scheduleNext()

    return () => {
      cancelled = true
      if (triggerTimer) window.clearTimeout(triggerTimer)
      if (stepTimer) window.clearTimeout(stepTimer)
      if (poseTimer) window.clearTimeout(poseTimer)
    }
  }, [settings?.pet_autonomous_actions, expanded, notification, petState])

  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return
    dragRef.current = { dragging: true, moved: false, startX: e.screenX, startY: e.screenY }
    void window.deskPet.window.startPetDrag()

    const onMove = (ev: MouseEvent) => {
      if (
        !dragRef.current.moved &&
        (Math.abs(ev.screenX - dragRef.current.startX) > 3 ||
          Math.abs(ev.screenY - dragRef.current.startY) > 3)
      ) {
        dragRef.current.moved = true
      }
      if (dragRef.current.moved) {
        void window.deskPet.window.updatePetDrag()
      }
    }

    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      window.removeEventListener('blur', onUp)
      if (dragRef.current.moved) {
        void window.deskPet.window.endPetDrag()
      }
      dragRef.current.dragging = false
    }

    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    window.addEventListener('blur', onUp)
  }

  const handlePetClick = () => {
    if (dragRef.current.moved) return
    if (clickTimerRef.current) {
      window.clearTimeout(clickTimerRef.current)
      clickTimerRef.current = null
      setExpandedState(false)
      void window.deskPet.window.openMain()
      return
    }
    clickTimerRef.current = window.setTimeout(() => {
      clickTimerRef.current = null
      setExpandedState(!expanded)
    }, 220)
  }

  const handlePetMouseMove = (e: React.MouseEvent) => {
    if (dragRef.current.dragging) return
    const now = Date.now()
    const pm = petMotionRef.current
    if (now - pm.lastTs > 900) {
      pm.reversals = 0
      pm.lastDir = 0
    }
    const dx = e.clientX - pm.lastX
    if (Math.abs(dx) > 6) {
      const dir = dx > 0 ? 1 : -1
      if (pm.lastDir !== 0 && dir !== pm.lastDir) {
        pm.reversals += 1
        if (pm.reversals >= 4) {
          pm.reversals = 0
          const pool =
            settings?.pet_happy_lines && settings.pet_happy_lines.length > 0
              ? settings.pet_happy_lines
              : PET_HAPPY_LINES
          const candidates = pool.filter((l) => l !== lastHappyLineRef.current)
          const line = candidates[Math.floor(Math.random() * candidates.length)] ?? pool[0]
          lastHappyLineRef.current = line
          triggerTemporaryHappy(line)
        }
      }
      pm.lastDir = dir
      pm.lastX = e.clientX
      pm.lastTs = now
    }
  }

  const handleDropText = async (e: React.DragEvent) => {
    e.preventDefault()
    const text = e.dataTransfer.getData('text/plain')?.trim()
    if (!text) return
    await window.deskPet.notes.create({ content: text })
    triggerTemporaryHappy('已存为随手记！')
  }

  const handleSubmit = async (retryText?: string) => {
    const text = (retryText ?? inputText).trim()
    if (!text) return

    if (mode === 'note') {
      await window.deskPet.notes.create({ content: text })
      setInputText('')
      await refreshQuickLists()
      triggerTemporaryHappy('已保存到随手记')
      return
    }

    if (mode === 'todo') {
      await window.deskPet.todos.create({ title: text })
      setInputText('')
      await refreshQuickLists()
      triggerTemporaryHappy('已创建待办')
      return
    }

    // Normal multi-turn chat mode
    if (streaming || sendingRef.current) return
    sendingRef.current = true
    const targetConvId = conversationId
    const tempId = `temp-${Date.now()}`
    setInputText('')
    setErrorText(null)
    setNotification(null)
    setLastPrompt(text)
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
    streamingConvIdRef.current = targetConvId ?? null
    expectingNewConvRef.current = !targetConvId
    setStreaming(true)
    setStreamText('')
    setPetState('thinking')
    try {
      const res = await window.deskPet.ai.sendChat({ conversationId: targetConvId, message: text })
      if (convIdRef.current === targetConvId) {
        convIdRef.current = res.conversationId
        setConversationId(res.conversationId)
      }
    } catch (err) {
      streamingConvIdRef.current = null
      expectingNewConvRef.current = false
      sendingRef.current = false
      setStreaming(false)
      setStreamText('')
      setPetState('offline')
      setErrorText(err instanceof Error ? err.message : '请求失败')
      if (targetConvId) {
        void refreshMessages(targetConvId)
      } else {
        setMessages((prev) => prev.filter((m) => m.id !== tempId))
      }
    } finally {
      sendingRef.current = false
    }
  }

  const cycleMode = () => {
    const order: InputMode[] = ['ask', 'note', 'todo']
    setMode(order[(order.indexOf(mode) + 1) % order.length])
  }

  const petPixelSize = Math.round(80 * (settings?.pet_scale || 1))

  const handleResizeMouseDown =
    (dir: 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se') => (e: React.MouseEvent) => {
      e.preventDefault()
      e.stopPropagation()
      void window.deskPet.window.startBubbleResize(dir)
      const onMove = () => {
        void window.deskPet.window.updateBubbleResize()
      }
      const onUp = () => {
        window.removeEventListener('mousemove', onMove)
        window.removeEventListener('mouseup', onUp)
        window.removeEventListener('blur', onUp)
        void window.deskPet.window.endBubbleResize()
      }
      window.addEventListener('mousemove', onMove)
      window.addEventListener('mouseup', onUp)
      window.addEventListener('blur', onUp)
    }

  const showToastBubble = !expanded && Boolean(notification)

  return (
    <div
      className={`w-full h-full flex flex-col select-none ${
        expanded || showToastBubble ? 'justify-end items-end p-0.5' : 'items-center justify-center'
      }`}
    >
      {/* Compact Speech Bubble Toast above Pet (non-intrusive reminder!) */}
      {showToastBubble && notification && (
        <div className="animate-bubble-in relative w-full mb-2 px-1">
          <div
            className="rounded-2xl border p-3 text-xs space-y-2 select-text"
            style={{
              background: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
              boxShadow: 'var(--shadow-bubble)'
            }}
          >
            {notification.title ? (
              <>
                <div className="flex items-start justify-between gap-2">
                  <div className="font-semibold text-[12.5px] leading-snug">{notification.title}</div>
                  <button
                    onClick={dismissToast}
                    className="p-0.5 rounded-md hover:bg-[var(--bg-subtle)] shrink-0"
                    style={{ color: 'var(--text-tertiary)' }}
                    title="关闭提示"
                  >
                    <X size={13} />
                  </button>
                </div>
                <p
                  className="whitespace-pre-wrap leading-relaxed line-clamp-3"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {notification.body}
                </p>
              </>
            ) : (
              <div className="flex items-start justify-between gap-2">
                <p
                  className="whitespace-pre-wrap leading-relaxed line-clamp-3 text-[12.5px]"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {notification.body}
                </p>
                <button
                  onClick={dismissToast}
                  className="p-0.5 rounded-md hover:bg-[var(--bg-subtle)] shrink-0"
                  style={{ color: 'var(--text-tertiary)' }}
                  title="关闭提示"
                >
                  <X size={13} />
                </button>
              </div>
            )}
            {notification.actions.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {notification.actions.map((a) => (
                  <button
                    key={a.id}
                    disabled={toastActionBusy}
                    onClick={async () => {
                      if (toastActionBusy) return
                      setToastActionBusy(true)
                      try {
                        if (a.id !== 'dismiss') {
                          await window.deskPet.reminders.triggerNotificationAction(
                            notification.id,
                            a.id,
                            a.payload
                          )
                        }
                        dismissToast()
                      } catch {
                        dismissToast()
                      } finally {
                        setToastActionBusy(false)
                      }
                    }}
                    className="btn-press px-2.5 py-1 rounded-lg text-[11px] font-medium disabled:opacity-50"
                    style={{
                      background: a.kind === 'primary' ? 'var(--accent)' : 'var(--bg-subtle)',
                      color: a.kind === 'primary' ? '#FFF' : 'var(--text-primary)'
                    }}
                  >
                    {a.label}
                  </button>
                ))}
              </div>
            )}
          </div>
          {/* Cute Speech Bubble Pointer Tail */}
          <div
            className="w-2.5 h-2.5 rotate-45 border-r border-b absolute right-9 -bottom-1.5"
            style={{
              background: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)'
            }}
          />
        </div>
      )}

      {/* Expanded Chat & Action Bubble (Pure crisp surface, 8-way free resize) */}
      {expanded && (
        <div
          className="animate-bubble-in relative w-full flex-1 mb-1 rounded-2xl border flex flex-col overflow-hidden"
          style={{
            background: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
            boxShadow: '0 2px 8px rgba(0, 0, 0, 0.08)'
          }}
        >
          {/* 4 Edge Resize Handles */}
          <div onMouseDown={handleResizeMouseDown('n')} className="absolute top-0 left-3 right-3 h-1.5 cursor-ns-resize z-20" />
          <div onMouseDown={handleResizeMouseDown('s')} className="absolute bottom-0 left-3 right-3 h-1.5 cursor-ns-resize z-20" />
          <div onMouseDown={handleResizeMouseDown('w')} className="absolute left-0 top-3 bottom-3 w-1.5 cursor-ew-resize z-20" />
          <div onMouseDown={handleResizeMouseDown('e')} className="absolute right-0 top-3 bottom-3 w-1.5 cursor-ew-resize z-20" />
          {/* 4 Corner Resize Handles */}
          <div onMouseDown={handleResizeMouseDown('nw')} className="absolute top-0 left-0 w-3 h-3 cursor-nwse-resize z-30" />
          <div onMouseDown={handleResizeMouseDown('ne')} className="absolute top-0 right-0 w-3 h-3 cursor-nesw-resize z-30" />
          <div onMouseDown={handleResizeMouseDown('sw')} className="absolute bottom-0 left-0 w-3 h-3 cursor-nesw-resize z-30" />
          <div onMouseDown={handleResizeMouseDown('se')} className="absolute bottom-0 right-0 w-3 h-3 cursor-nwse-resize z-30" />
          {/* Ambient Snowfall inside Expanded Bubble (all tabs, synced globally) */}
          <SnowfallCanvas
            enabled={snowEnabled}
            className="pointer-events-none absolute inset-0 w-full h-full z-20"
          />
          {/* Bubble Header */}
          <div
            className="relative z-10 px-3 py-2 border-b flex items-center justify-between text-[13px] shrink-0"
            style={{ borderColor: 'var(--border-hairline)', background: 'var(--bg-elevated)' }}
          >
            <div className="flex items-center gap-1">
              {(
                [
                  ['ask', '对话'],
                  ['note', '随手记'],
                  ['todo', '待办']
                ] as Array<[InputMode, string]>
              ).map(([m, label]) => (
                <button
                  key={m}
                  onClick={() => setMode(m)}
                  className="btn-press px-2.5 py-1 rounded-lg font-medium"
                  style={{
                    background: mode === m ? 'var(--accent)' : 'transparent',
                    color: mode === m ? '#FFF' : 'var(--text-secondary)'
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1">
              <button
                onClick={() => setFocusPanelOpen((v) => !v)}
                className="btn-press inline-flex items-center gap-1 px-1.5 py-1 rounded-lg hover:bg-[var(--bg-subtle)] text-[11px] font-medium tabular-nums"
                style={{
                  background:
                    focusPanelOpen || focusState.phase !== 'idle' ? 'var(--accent-soft)' : 'transparent',
                  color:
                    focusPanelOpen || focusState.phase !== 'idle'
                      ? 'var(--accent)'
                      : 'var(--text-tertiary)'
                }}
                title="专注模式"
              >
                <Timer size={13} />
                {focusState.phase !== 'idle' && <span>{formatCountdown(focusState.remaining_sec)}</span>}
              </button>
              <button
                onClick={toggleSnow}
                className="p-1 rounded-lg hover:bg-[var(--bg-subtle)]"
                style={{ color: snowEnabled ? 'var(--accent)' : 'var(--text-tertiary)' }}
                title={snowEnabled ? '关闭全局飘雪特效' : '开启全局飘雪特效'}
              >
                <Snowflake size={13} />
              </button>
              {mode === 'ask' && messages.length > 0 && (
                <button
                  onClick={() => {
                    if (streamingConvIdRef.current) {
                      void window.deskPet.ai.stopStream(streamingConvIdRef.current)
                    }
                    streamingConvIdRef.current = null
                    expectingNewConvRef.current = false
                    sendingRef.current = false
                    setStreaming(false)
                    setStreamText('')
                    setToolStatus(null)
                    convIdRef.current = undefined
                    setConversationId(undefined)
                    setMessages([])
                    setErrorText(null)
                  }}
                  className="p-1 rounded-lg hover:bg-[var(--bg-subtle)]"
                  title="开始新对话"
                >
                  <MessageSquarePlus size={13} />
                </button>
              )}
              <button
                onClick={() => {
                  setExpandedState(false)
                  void window.deskPet.window.openMain(MODE_TO_MAIN_ROUTE[mode])
                }}
                className="p-1 rounded-lg hover:bg-[var(--bg-subtle)]"
                title="在主窗口打开当前页"
              >
                <ExternalLink size={13} />
              </button>
              <button
                onClick={() => setExpandedState(false)}
                className="p-1 rounded-lg hover:bg-[var(--bg-subtle)]"
                title="收起 (Esc)"
              >
                <X size={14} />
              </button>
            </div>
          </div>

          {/* Inline Focus / Pomodoro Panel */}
          {focusPanelOpen && (
            <div
              className="relative z-10 px-3 py-2.5 border-b text-xs space-y-2 shrink-0"
              style={{ borderColor: 'var(--border-hairline)', background: 'var(--bg-canvas)' }}
            >
              {focusState.phase === 'idle' ? (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1">
                      {[
                        ...(settings?.focus_default_minutes &&
                        settings.focus_default_minutes !== 30 &&
                        settings.focus_default_minutes !== 60
                          ? [{ value: settings.focus_default_minutes, label: `${settings.focus_default_minutes}分` }]
                          : []),
                        { value: 30, label: '30分' },
                        { value: 60, label: '1小时' }
                      ].map((p) => (
                        <button
                          key={p.value}
                          onClick={() => {
                            setFocusMinutes(p.value)
                            setFocusMinutesInput(String(p.value))
                          }}
                          className="btn-press px-2 py-1 rounded-lg text-[11px] font-medium"
                          style={{
                            background: focusMinutes === p.value ? 'var(--accent)' : 'var(--bg-surface)',
                            color: focusMinutes === p.value ? '#FFF' : 'var(--text-secondary)'
                          }}
                        >
                          {p.label}
                        </button>
                      ))}
                      <input
                        type="number"
                        min={1}
                        max={180}
                        value={focusMinutesInput}
                        onChange={(e) => {
                          setFocusMinutesInput(e.target.value)
                          const n = Number(e.target.value)
                          if (Number.isFinite(n) && n >= 1 && n <= 180) {
                            setFocusMinutes(Math.round(n))
                          }
                        }}
                        onBlur={() => {
                          const n = Number(focusMinutesInput)
                          const clamped = Number.isFinite(n) && n >= 1 ? Math.max(1, Math.min(180, Math.round(n))) : focusMinutes
                          setFocusMinutes(clamped)
                          setFocusMinutesInput(String(clamped))
                        }}
                        className="w-12 px-1.5 py-1 rounded-lg border text-[11px] text-center tabular-nums bg-transparent outline-none focus:border-[var(--accent)]"
                        style={{ borderColor: 'var(--border-strong)' }}
                      />
                    </div>
                    <button
                      onClick={async () => {
                        const parsed = Math.max(1, Math.min(180, Math.round(Number(focusMinutesInput)) || focusMinutes || 30))
                        setFocusMinutes(parsed)
                        setFocusMinutesInput(String(parsed))
                        const matchedTodo = pendingTodos.find((t) => t.id === focusTodoId)
                        const label = focusLabel.trim() || matchedTodo?.title || ''
                        await window.deskPet.focus.start({
                          minutes: parsed,
                          label,
                          todoId: focusTodoId || null,
                          phase: 'focus'
                        })
                        setFocusPanelOpen(false)
                      }}
                      className="btn-press inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium text-white shrink-0"
                      style={{ background: 'var(--accent)' }}
                    >
                      <Play size={11} /> 开始
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      value={focusLabel}
                      onChange={(e) => setFocusLabel(e.target.value)}
                      placeholder="专注主题（可选）"
                      className="flex-1 min-w-0 px-2.5 py-1 rounded-lg border text-[11px] bg-transparent outline-none focus:border-[var(--accent)]"
                      style={{ borderColor: 'var(--border-strong)' }}
                    />
                    {pendingTodos.length > 0 && (
                      <select
                        value={focusTodoId}
                        onChange={(e) => {
                          setFocusTodoId(e.target.value)
                          const picked = pendingTodos.find((t) => t.id === e.target.value)
                          if (picked && !focusLabel.trim()) setFocusLabel(picked.title)
                        }}
                        className="max-w-[120px] px-2 py-1 rounded-lg border text-[11px] outline-none"
                        style={{
                          background: 'var(--bg-surface)',
                          borderColor: 'var(--border-strong)',
                          color: 'var(--text-secondary)'
                        }}
                      >
                        <option value="">关联待办</option>
                        {pendingTodos.slice(0, 12).map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.title}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </>
              ) : (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span
                          className="w-1.5 h-1.5 rounded-full shrink-0"
                          style={{
                            background: focusState.phase === 'break' ? 'var(--success)' : 'var(--accent)'
                          }}
                        />
                        <span className="font-semibold tabular-nums text-[13px]">
                          {formatCountdown(focusState.remaining_sec)}
                        </span>
                        <span className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                          {focusState.phase === 'break'
                            ? '休息中'
                            : focusState.paused
                              ? '已暂停'
                              : '专注中'}
                        </span>
                      </div>
                      {focusState.label && (
                        <div className="text-[11px] truncate mt-0.5" style={{ color: 'var(--text-tertiary)' }}>
                          {focusState.label}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => void window.deskPet.focus.togglePause()}
                        className="btn-press inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px]"
                        style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-surface)' }}
                      >
                        {focusState.paused ? <Play size={11} /> : <Pause size={11} />}
                        {focusState.paused ? '继续' : '暂停'}
                      </button>
                      <button
                        onClick={() => void window.deskPet.focus.stop()}
                        className="btn-press inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px]"
                        style={{ background: 'var(--bg-subtle)', color: 'var(--danger)' }}
                      >
                        <Square size={10} /> 结束
                      </button>
                    </div>
                  </div>
                  <div className="h-1 rounded-full overflow-hidden" style={{ background: 'var(--bg-subtle)' }}>
                    <div
                      className="h-full rounded-full transition-all duration-500"
                      style={{
                        width: `${
                          focusState.duration_sec > 0
                            ? Math.max(
                                2,
                                Math.min(
                                  100,
                                  ((focusState.duration_sec - focusState.remaining_sec) /
                                    focusState.duration_sec) *
                                    100
                                )
                              )
                            : 0
                        }%`,
                        background: focusState.phase === 'break' ? 'var(--success)' : 'var(--accent)'
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Bubble Content */}
          <div className="relative z-10 flex-1 overflow-y-auto scroll-stable p-3.5 text-[13.5px] leading-relaxed space-y-2.5 select-text">
            {notification && (
              <div
                className="rounded-xl border p-3 space-y-2"
                style={{ background: 'var(--bg-surface)', borderColor: 'var(--accent)' }}
              >
                {notification.title ? (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-semibold text-[13px]">{notification.title}</div>
                      <button
                        onClick={() => {
                          setNotification(null)
                          setPetState((cur) => (cur === 'reminding' ? 'listening' : cur))
                        }}
                        className="p-0.5 rounded hover:bg-[var(--bg-subtle)]"
                        style={{ color: 'var(--text-tertiary)' }}
                        title="关闭提醒"
                      >
                        <X size={13} />
                      </button>
                    </div>
                    <p className="whitespace-pre-wrap leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                      {notification.body}
                    </p>
                  </>
                ) : (
                  <div className="flex items-start justify-between gap-2">
                    <p className="whitespace-pre-wrap leading-relaxed" style={{ color: 'var(--text-primary)' }}>
                      {notification.body}
                    </p>
                    <button
                      onClick={() => {
                        setNotification(null)
                        setPetState((cur) => (cur === 'reminding' ? 'listening' : cur))
                      }}
                      className="p-0.5 rounded hover:bg-[var(--bg-subtle)] shrink-0"
                      style={{ color: 'var(--text-tertiary)' }}
                      title="关闭提醒"
                    >
                      <X size={13} />
                    </button>
                  </div>
                )}
                {notification.actions.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {notification.actions.map((a) => (
                      <button
                        key={a.id}
                        disabled={toastActionBusy}
                        onClick={async () => {
                          if (toastActionBusy) return
                          setToastActionBusy(true)
                          try {
                            if (a.id !== 'dismiss') {
                              await window.deskPet.reminders.triggerNotificationAction(
                                notification.id,
                                a.id,
                                a.payload
                              )
                            }
                            setNotification(null)
                            setPetState((cur) => (cur === 'reminding' ? 'listening' : cur))
                          } catch (err) {
                            setQuickFeedback(err instanceof Error ? err.message : '操作失败')
                          } finally {
                            setToastActionBusy(false)
                          }
                        }}
                        className="btn-press px-2.5 py-1 rounded-lg text-[11px] font-medium disabled:opacity-50"
                        style={{
                          background: a.kind === 'primary' ? 'var(--accent)' : 'var(--bg-subtle)',
                          color: a.kind === 'primary' ? '#FFF' : 'var(--text-primary)'
                        }}
                      >
                        {a.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {quickFeedback && (
              <div
                className="px-3 py-1.5 rounded-xl text-center font-medium"
                style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                {quickFeedback}
              </div>
            )}

            {/* Multi-turn Chat History */}
            {mode === 'ask' &&
              messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className="max-w-[90%] rounded-2xl px-3 py-2"
                    style={{
                      background: m.role === 'user' ? 'var(--accent)' : 'var(--bg-surface)',
                      color: m.role === 'user' ? '#FFFFFF' : 'var(--text-primary)',
                      border: m.role === 'user' ? 'none' : '1px solid var(--border-hairline)'
                    }}
                  >
                    {m.role === 'user' ? (
                      <p className="whitespace-pre-wrap">{m.content}</p>
                    ) : (
                      <MarkdownView content={m.content} />
                    )}

                    {m.sources && (
                      <div
                        className="mt-2 pt-1.5 border-t text-[11px]"
                        style={{ borderColor: 'var(--border-hairline)', color: 'var(--text-secondary)' }}
                      >
                        <button
                          onClick={() =>
                            setExpandedSourceId(expandedSourceId === m.id ? null : m.id)
                          }
                          className="flex items-center gap-1 hover:underline"
                        >
                          <Database size={11} />
                          读取了 {m.sources.entries} 篇记录、{m.sources.notes} 条随手记、
                          {m.sources.todos} 条待办
                          {m.sources.skippedPrivate > 0 && `（跳过 ${m.sources.skippedPrivate} 条私密）`}
                        </button>
                        {expandedSourceId === m.id && (
                          <ul className="mt-1 pl-4 list-disc">
                            {m.sources.details.map((d, i) => (
                              <li key={i}>{d}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}

                    {m.undo_actions && m.undo_actions.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {m.undo_actions.map((act) =>
                          confirmingUndoId === act.id && !act.undone ? (
                            <div key={act.id} className="inline-flex items-center gap-1">
                              <button
                                onClick={async () => {
                                  setConfirmingUndoId(null)
                                  try {
                                    await window.deskPet.ai.undoAction(act.entity, act.entity_id)
                                    await refreshMessages(conversationId)
                                    triggerTemporaryHappy('已撤销')
                                  } catch (err) {
                                    setQuickFeedback(err instanceof Error ? err.message : '撤销失败')
                                  }
                                }}
                                className="btn-press flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] text-white"
                                style={{ background: 'var(--danger)' }}
                              >
                                <Check size={11} /> 确认撤销
                              </button>
                              <button
                                onClick={() => setConfirmingUndoId(null)}
                                className="btn-press px-2 py-0.5 rounded-lg border text-[11px]"
                                style={{ borderColor: 'var(--border-strong)' }}
                              >
                                取消
                              </button>
                            </div>
                          ) : (
                            <button
                              key={act.id}
                              disabled={Boolean(act.undone)}
                              onClick={() => setConfirmingUndoId(act.id)}
                              className="btn-press flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] disabled:opacity-50"
                              style={{ borderColor: 'var(--border-strong)' }}
                            >
                              <Undo2 size={11} /> {act.undone ? `已撤销：${act.label}` : `撤销：${act.label}`}
                            </button>
                          )
                        )}
                      </div>
                    )}

                    {m.pending_confirmations && m.pending_confirmations.length > 0 && (
                      <div className="mt-2 space-y-1.5">
                        {m.pending_confirmations.map((c) => {
                          const isDelete = c.tool.includes('delete_')
                          const isBrowserAction = c.tool.startsWith('browser_') && !isDelete
                          const isResolving = resolvingConfId === c.id
                          return (
                            <div
                              key={c.id}
                              className="rounded-xl border p-2 space-y-1.5"
                              style={{
                                borderColor: isDelete ? 'var(--danger)' : 'var(--border-strong)',
                                background: 'var(--bg-canvas)'
                              }}
                            >
                              <div
                                className="font-semibold"
                                style={{ color: isDelete ? 'var(--danger)' : 'var(--text-primary)' }}
                              >
                                {c.title}
                              </div>
                              {c.status === 'pending' ? (
                                <div className="flex gap-1.5">
                                  <button
                                    disabled={isResolving}
                                    onClick={async () => {
                                      setResolvingConfId(c.id)
                                      try {
                                        await window.deskPet.ai.resolveConfirmation(c.id, true)
                                        await refreshMessages(conversationId)
                                      } catch (err) {
                                        setQuickFeedback(
                                          err instanceof Error
                                            ? err.message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, '')
                                            : '操作执行失败'
                                        )
                                      } finally {
                                        setResolvingConfId(null)
                                      }
                                    }}
                                    className="btn-press flex items-center gap-1 px-2.5 py-1 rounded-lg text-white text-[11px] disabled:opacity-50"
                                    style={{ background: isDelete ? 'var(--danger)' : 'var(--accent)' }}
                                  >
                                    <Check size={11} />{' '}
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
                                      setResolvingConfId(c.id)
                                      try {
                                        await window.deskPet.ai.resolveConfirmation(c.id, false)
                                        await refreshMessages(conversationId)
                                      } catch (err) {
                                        setQuickFeedback(
                                          err instanceof Error
                                            ? err.message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, '')
                                            : '取消失败'
                                        )
                                      } finally {
                                        setResolvingConfId(null)
                                      }
                                    }}
                                    className="btn-press px-2.5 py-1 rounded-lg border text-[11px] disabled:opacity-50"
                                    style={{ borderColor: 'var(--border-strong)' }}
                                  >
                                    取消
                                  </button>
                                </div>
                              ) : (
                                <div className="text-[11px] opacity-70">
                                  {c.status === 'confirmed'
                                    ? isDelete
                                      ? '已确认删除'
                                      : isBrowserAction
                                        ? '已确认执行'
                                        : '已确认生效'
                                    : '已取消'}
                                </div>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                </div>
              ))}

            {mode === 'ask' && streaming && (
              <div className="flex flex-col items-start">
                <div
                  className="max-w-[90%] rounded-2xl px-3 py-2 border"
                  style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}
                >
                  {toolStatus && (
                    <div className="text-[11px] mb-1" style={{ color: 'var(--accent)' }}>
                      {toolStatus}
                    </div>
                  )}
                  <MarkdownView content={streamText || '思考中...'} />
                </div>
              </div>
            )}

            {mode === 'ask' && !streaming && errorText && (
              <div
                className="rounded-xl p-2.5 space-y-1.5"
                style={{ background: 'rgba(255,59,48,0.1)', color: 'var(--danger)' }}
              >
                <p>{errorText}</p>
                {lastPrompt && (
                  <button
                    onClick={() => void handleSubmit(lastPrompt)}
                    className="btn-press inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/80 text-black text-[11px] font-medium"
                  >
                    <RefreshCw size={11} /> 重试
                  </button>
                )}
              </div>
            )}

            {/* Quick Notes List */}
            {mode === 'note' && recentNotes.length > 0 && (
              <div className="space-y-1.5">
                {recentNotes.map((n) => (
                  <div
                    key={n.id}
                    className="group rounded-xl border px-2.5 py-2 transition-colors hover:border-[var(--border-strong)]"
                    style={{
                      background: 'var(--bg-canvas)',
                      borderColor: 'var(--border-hairline)'
                    }}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span
                        className="text-[10px] tabular-nums"
                        style={{ color: 'var(--text-tertiary)' }}
                      >
                        {formatShortTime(n.created_at)}
                      </span>
                      <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                        <button
                          onClick={() => {
                            void navigator.clipboard.writeText(n.content)
                            triggerTemporaryHappy('已复制')
                          }}
                          className="p-1 rounded hover:bg-[var(--bg-subtle)]"
                          style={{ color: 'var(--text-secondary)' }}
                          title="复制内容"
                        >
                          <Copy size={11} />
                        </button>
                        <button
                          onClick={async () => {
                            await window.deskPet.notes.delete(n.id)
                            await refreshQuickLists()
                          }}
                          className="p-1 rounded hover:bg-[var(--bg-subtle)]"
                          style={{ color: 'var(--danger)' }}
                          title="移入回收站"
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                    </div>
                    <p className="whitespace-pre-wrap break-words leading-relaxed text-[13.5px]">
                      {n.content}
                    </p>
                  </div>
                ))}
              </div>
            )}

            {/* Quick Pending Todos List */}
            {mode === 'todo' && pendingTodos.length > 0 && (
              <div className="space-y-1.5">
                {pendingTodos.map((t) => (
                  <div
                    key={t.id}
                    className="group flex items-start gap-2 rounded-xl border px-2.5 py-2 transition-colors hover:border-[var(--border-strong)]"
                    style={{
                      background: 'var(--bg-canvas)',
                      borderColor: 'var(--border-hairline)'
                    }}
                  >
                    <button
                      onClick={async () => {
                        await window.deskPet.todos.complete(t.id, true)
                        await refreshQuickLists()
                        triggerTemporaryHappy('已完成待办！')
                      }}
                      className="btn-press mt-0.5 w-4 h-4 rounded-full border shrink-0 flex items-center justify-center hover:border-[var(--accent)]"
                      style={{
                        borderColor:
                          t.priority !== 'none'
                            ? PRIORITY_COLORS[t.priority]
                            : 'var(--border-strong)'
                      }}
                      title="标记完成"
                    >
                      <Check size={10} className="opacity-0 group-hover:opacity-50" />
                    </button>
                    <div className="flex-1 min-w-0">
                      <p className="whitespace-pre-wrap break-words leading-snug text-[13.5px]">
                        {t.title}
                      </p>
                      {(t.due_date || t.due_time) && (
                        <div
                          className="flex items-center gap-1 mt-1 text-[10px] tabular-nums"
                          style={{ color: 'var(--text-tertiary)' }}
                        >
                          <Clock size={10} />
                          <span>
                            {t.due_date || ''} {t.due_time || ''}
                          </span>
                        </div>
                      )}
                    </div>
                    <button
                      onClick={async () => {
                        await window.deskPet.todos.delete(t.id)
                        await refreshQuickLists()
                      }}
                      className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-[var(--bg-subtle)] shrink-0 transition-opacity"
                      style={{ color: 'var(--danger)' }}
                      title="移入回收站"
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {!notification &&
              !quickFeedback &&
              ((mode === 'ask' && !streaming && messages.length === 0 && !errorText) ||
                (mode === 'note' && recentNotes.length === 0) ||
                (mode === 'todo' && pendingTodos.length === 0)) && (
              <div className="h-full flex flex-col items-center justify-center text-center py-6 opacity-65">
                <p>
                  {mode === 'ask'
                    ? `你好，我是 ${settings?.pet_name ?? 'Mochi'}，有什么想聊的？`
                    : mode === 'note'
                      ? '还没有随手记'
                      : '暂无待办事项'}
                </p>
              </div>
            )}
            <div ref={chatBottomRef} />
          </div>

          {/* Input Footer */}
          <div
            className="relative z-10 p-2.5 border-t flex items-end gap-1.5 shrink-0"
            style={{ borderColor: 'var(--border-hairline)', background: 'var(--bg-elevated)' }}
          >
            <textarea
              ref={inputRef}
              rows={1}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onPaste={async (e) => {
                if (mode !== 'note') return
                const items = e.clipboardData?.items
                if (!items) return
                for (const item of Array.from(items)) {
                  if (item.type.startsWith('image/')) {
                    e.preventDefault()
                    const file = item.getAsFile()
                    if (!file) return
                    const buf = new Uint8Array(await file.arrayBuffer())
                    const saved = await window.deskPet.attachments.saveFromBuffer(buf, item.type)
                    await window.deskPet.notes.create({
                      content: `${inputText ? `${inputText}\n` : ''}![截图](${saved.assetUrl})`
                    })
                    setInputText('')
                    await refreshQuickLists()
                    triggerTemporaryHappy('截图已存为随手记')
                    return
                  }
                }
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                if (e.key === 'Tab') {
                  e.preventDefault()
                  cycleMode()
                } else if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  void handleSubmit()
                }
              }}
              placeholder={
                mode === 'ask'
                  ? '和我聊点什么...'
                  : mode === 'note'
                    ? '记一条随手记...'
                    : '添加一条待办...'
              }
              className="flex-1 px-3 py-2 rounded-xl border bg-transparent text-[13.5px] leading-relaxed outline-none focus:border-[var(--accent)] resize-none overflow-y-auto max-h-[116px] break-words"
              style={{ borderColor: 'var(--border-strong)' }}
            />
            {mode === 'ask' && streaming ? (
              <button
                onClick={() => {
                  const targetId = streamingConvIdRef.current || conversationId
                  if (targetId) void window.deskPet.ai.stopStream(targetId)
                }}
                className="btn-press p-2 rounded-xl text-white shrink-0"
                style={{ background: 'var(--danger)' }}
              >
                <Square size={12} />
              </button>
            ) : (
              <button
                onClick={() => void handleSubmit()}
                className="btn-press p-2 rounded-xl text-white shrink-0"
                style={{ background: 'var(--accent)' }}
              >
                <Send size={12} />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Compact Transparent Pet Character (Only the character intercepts clicks!) */}
      <div
        className="relative inline-flex items-center justify-center shrink-0"
        onMouseEnter={(e) => {
          petHoveredRef.current = true
          if (!expanded) {
            if (clickThrough) {
              const modHeld =
                clickThroughModifier === 'Ctrl'
                  ? e.ctrlKey || e.metaKey
                  : clickThroughModifier === 'Shift'
                    ? e.shiftKey
                    : e.altKey
              if (modHeld) {
                modifierBypassRef.current = true
                void window.deskPet.window.setPetIgnoreMouse(false, true)
              }
            } else {
              void window.deskPet.window.setPetIgnoreMouse(false)
            }
            void window.deskPet.window.setPetEdgeHover(true)
          }
        }}
        onMouseMove={(e) => {
          if (!expanded && clickThrough && !dragRef.current.dragging) {
            const modHeld =
              clickThroughModifier === 'Ctrl'
                ? e.ctrlKey || e.metaKey
                : clickThroughModifier === 'Shift'
                  ? e.shiftKey
                  : e.altKey
            if (modHeld && !modifierBypassRef.current) {
              modifierBypassRef.current = true
              void window.deskPet.window.setPetIgnoreMouse(false, true)
            } else if (!modHeld && modifierBypassRef.current) {
              modifierBypassRef.current = false
              void window.deskPet.window.setPetIgnoreMouse(true, false)
            }
          }
        }}
        onMouseLeave={() => {
          petHoveredRef.current = false
          modifierBypassRef.current = false
          if (!expanded && !dragRef.current.dragging) {
            void window.deskPet.window.setPetIgnoreMouse(true)
            void window.deskPet.window.setPetEdgeHover(false)
          }
        }}
      >
        <div
          onMouseDown={handleMouseDown}
          onClick={handlePetClick}
          onMouseMove={handlePetMouseMove}
          onContextMenu={(e) => {
            e.preventDefault()
            void window.deskPet.window.showPetContextMenu()
          }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => void handleDropText(e)}
          className={`cursor-pointer transition-opacity ${clickThrough ? 'opacity-50' : 'opacity-100'}`}
        >
          <PetAvatar
            skin={skin}
            state={petState}
            size={petPixelSize}
            flipX={!expanded && petFlipX}
            overrideAsset={
              activeCustomAction
                ? {
                    type: activeCustomAction.type,
                    src: activeCustomAction.src,
                    chromaKey: activeCustomAction.chromaKey,
                    chromaTolerance: activeCustomAction.chromaTolerance,
                    chromaColor: activeCustomAction.chromaColor
                  }
                : null
            }
          />
        </div>
        {!expanded && focusState.phase !== 'idle' && (
          <div
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            className="group absolute bottom-0.5 left-1/2 -translate-x-1/2 z-20 inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-semibold tabular-nums backdrop-blur-md shadow-sm"
            style={{
              background: 'var(--bg-elevated)',
              borderColor: focusState.phase === 'break' ? 'var(--success)' : 'var(--accent)',
              color: 'var(--text-primary)'
            }}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${focusState.paused ? '' : 'animate-pulse'}`}
              style={{
                background: focusState.phase === 'break' ? 'var(--success)' : 'var(--accent)'
              }}
            />
            <span>{formatCountdown(focusState.remaining_sec)}</span>
            <button
              onClick={(e) => {
                e.stopPropagation()
                void window.deskPet.focus.togglePause()
              }}
              className="hidden group-hover:inline-flex items-center justify-center p-0.5 rounded hover:bg-[var(--bg-subtle)]"
              title={focusState.paused ? '继续' : '暂停'}
            >
              {focusState.paused ? <Play size={9} /> : <Pause size={9} />}
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation()
                void window.deskPet.focus.stop()
              }}
              className="hidden group-hover:inline-flex items-center justify-center p-0.5 rounded hover:bg-[var(--bg-subtle)]"
              style={{ color: 'var(--danger)' }}
              title="结束"
            >
              <Square size={8} />
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
