import crypto from 'node:crypto'
import type OpenAI from 'openai'
import type {
  AiStreamChunkEvent,
  ChatMessage,
  Conversation,
  DataSourceSummary,
  JournalEntry,
  Note,
  PendingConfirmation,
  Todo,
  UndoAction
} from '@shared/types'
import { formatLocalDate } from '@shared/date'
import type { AppDatabase } from '../db'
import type { JournalService } from '../services/journal-service'
import type { NotesService } from '../services/notes-service'
import type { TodosService } from '../services/todos-service'
import type { SearchService } from '../services/search-service'
import type { SettingsService } from '../services/settings-service'
import type { PromptsService } from '../services/prompts-service'
import type { RemindersService } from '../services/reminders-service'
import type { BrowserBridge } from '../browser/browser-bridge'
import type { MemoriesService } from '../services/memories-service'
import type { FocusService } from '../services/focus-service'
import { assembleSystemPrompt, stripAssetUrlsForAi } from './prompts'
import { ALL_AI_TOOLS, AiToolExecutor, type ToolExecContext } from './tools'
import { isLocalUrl, OpenAiCompatibleClient, type LlmClient } from './client'

const SESSION_IDLE_MS = 30 * 60 * 1000
const MAX_TOOL_ROUNDS = 8
const MAX_SUMMARY_CHARS = 60000

export class AiOrchestrator {
  private readonly toolExecutor: AiToolExecutor
  private readonly client: LlmClient
  private readonly activeStreams = new Map<string, AbortController>()
  private readonly resolvingConfirmations = new Set<string>()

  constructor(
    private readonly database: AppDatabase,
    private readonly journalService: JournalService,
    private readonly notesService: NotesService,
    private readonly todosService: TodosService,
    searchService: SearchService,
    private readonly settingsService: SettingsService,
    private readonly promptsService: PromptsService,
    client?: LlmClient,
    private readonly onStreamEvent?: (event: AiStreamChunkEvent) => void,
    private readonly onChanged?: (scope: 'conversations') => void,
    private readonly remindersService?: RemindersService,
    private readonly browserBridge?: BrowserBridge,
    private readonly getPetCustomActions?: () => string[],
    private readonly onPetPlayAction?: (actionName: string) => void,
    private readonly memoriesService?: MemoriesService,
    private readonly focusService?: FocusService
  ) {
    this.toolExecutor = new AiToolExecutor(
      database,
      journalService,
      notesService,
      todosService,
      searchService,
      remindersService,
      browserBridge,
      settingsService,
      memoriesService,
      focusService
    )
    this.client = client ?? new OpenAiCompatibleClient()
  }

  private getModelConfig() {
    const s = this.settingsService.get()
    return {
      protocol: s.model_protocol || 'openai',
      baseUrl: s.model_base_url,
      apiKey: this.settingsService.getApiKey(),
      model: s.model_name
    }
  }

  public async testConnection(override?: {
    protocol?: 'openai' | 'anthropic' | 'gemini'
    baseUrl?: string
    apiKey?: string
    model?: string
    profileId?: string
  }) {
    const base = this.getModelConfig()
    const resolvedKey =
      override?.apiKey !== undefined
        ? override.apiKey
        : override?.profileId
          ? this.settingsService.getApiKey(override.profileId)
          : base.apiKey
    return this.client.testConnection({
      protocol: override?.protocol ?? base.protocol,
      baseUrl: override?.baseUrl ?? base.baseUrl,
      apiKey: resolvedKey,
      model: override?.model ?? base.model
    })
  }

  public async listModels(override?: {
    protocol?: 'openai' | 'anthropic' | 'gemini'
    baseUrl?: string
    apiKey?: string
    profileId?: string
  }) {
    const base = this.getModelConfig()
    if (!this.client.listModels) {
      return { ok: false, models: [], message: '当前客户端不支持拉取模型列表' }
    }
    const resolvedKey =
      override?.apiKey !== undefined
        ? override.apiKey
        : override?.profileId
          ? this.settingsService.getApiKey(override.profileId)
          : base.apiKey
    return this.client.listModels({
      protocol: override?.protocol ?? base.protocol,
      baseUrl: override?.baseUrl ?? base.baseUrl,
      apiKey: resolvedKey
    })
  }

  public listConversations(): Conversation[] {
    return this.database.db
      .prepare('SELECT * FROM conversations WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 100')
      .all() as unknown as Conversation[]
  }

  public deleteConversation(id: string): void {
    this.stopStream(id)
    const now = Date.now()
    this.database.transaction(() => {
      this.database.db
        .prepare('UPDATE conversations SET deleted_at = ?, updated_at = ? WHERE id = ?')
        .run(now, now, id)
      this.database.db
        .prepare('UPDATE messages SET deleted_at = ?, updated_at = ? WHERE conversation_id = ?')
        .run(now, now, id)
    })
    this.onChanged?.('conversations')
  }

  public getMessages(conversationId: string): ChatMessage[] {
    const rows = this.database.db
      .prepare(
        "SELECT * FROM messages WHERE conversation_id = ? AND deleted_at IS NULL AND role != 'tool' ORDER BY created_at ASC"
      )
      .all(conversationId) as Array<Record<string, unknown>>

    return rows.map((r) => ({
      id: r.id as string,
      conversation_id: r.conversation_id as string,
      role: r.role as ChatMessage['role'],
      content: r.content as string,
      tool_calls: r.tool_calls ? JSON.parse(r.tool_calls as string) : null,
      tool_call_id: (r.tool_call_id as string | null) ?? null,
      sources: r.sources ? JSON.parse(r.sources as string) : null,
      undo_actions: r.undo_actions ? JSON.parse(r.undo_actions as string) : null,
      pending_confirmations: r.pending_confirmations
        ? JSON.parse(r.pending_confirmations as string)
        : null,
      created_at: r.created_at as number,
      updated_at: r.updated_at as number,
      deleted_at: (r.deleted_at as number | null) ?? null
    }))
  }

  private resolveConversationId(requestedId?: string, firstUserText?: string): string {
    const now = Date.now()
    if (requestedId) {
      const existing = this.database.db
        .prepare('SELECT * FROM conversations WHERE id = ? AND deleted_at IS NULL')
        .get(requestedId) as unknown as Conversation | undefined
      if (existing) {
        return existing.id
      }
    }
    const id = crypto.randomUUID()
    const title = (firstUserText || '新对话').trim().slice(0, 24) || '新对话'
    this.database.db
      .prepare(
        'INSERT INTO conversations (id, title, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, NULL)'
      )
      .run(id, title, now, now)
    this.onChanged?.('conversations')
    return id
  }

  private insertMessage(msg: {
    id?: string
    conversation_id: string
    role: 'user' | 'assistant' | 'tool'
    content: string
    tool_calls?: unknown
    tool_call_id?: string | null
    sources?: DataSourceSummary | null
    undo_actions?: UndoAction[] | null
    pending_confirmations?: PendingConfirmation[] | null
  }): ChatMessage {
    const now = Date.now()
    const id = msg.id ?? crypto.randomUUID()
    this.database.db
      .prepare(
        `INSERT INTO messages
          (id, conversation_id, role, content, tool_calls, tool_call_id, sources, undo_actions, pending_confirmations, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
      )
      .run(
        id,
        msg.conversation_id,
        msg.role,
        msg.content,
        msg.tool_calls ? JSON.stringify(msg.tool_calls) : null,
        msg.tool_call_id ?? null,
        msg.sources ? JSON.stringify(msg.sources) : null,
        msg.undo_actions && msg.undo_actions.length > 0 ? JSON.stringify(msg.undo_actions) : null,
        msg.pending_confirmations && msg.pending_confirmations.length > 0
          ? JSON.stringify(msg.pending_confirmations)
          : null,
        now,
        now
      )
    this.database.db
      .prepare('UPDATE conversations SET updated_at = ? WHERE id = ?')
      .run(now, msg.conversation_id)
    return {
      id,
      conversation_id: msg.conversation_id,
      role: msg.role,
      content: msg.content,
      tool_calls: (msg.tool_calls as ChatMessage['tool_calls']) ?? null,
      tool_call_id: msg.tool_call_id ?? null,
      sources: msg.sources ?? null,
      undo_actions: msg.undo_actions ?? null,
      pending_confirmations: msg.pending_confirmations ?? null,
      created_at: now,
      updated_at: now,
      deleted_at: null
    }
  }

  public stopStream(conversationId: string): void {
    const ctrl = this.activeStreams.get(conversationId)
    if (ctrl) {
      ctrl.abort()
      this.activeStreams.delete(conversationId)
    }
  }

  public stopAllStreams(): void {
    for (const ctrl of this.activeStreams.values()) {
      ctrl.abort()
    }
    this.activeStreams.clear()
  }

  public async sendChat(input: {
    conversationId?: string
    message: string
  }): Promise<{ conversationId: string; messageId: string }> {
    const conversationId = this.resolveConversationId(input.conversationId, input.message)
    this.insertMessage({
      conversation_id: conversationId,
      role: 'user',
      content: input.message
    })

    const assistantMessageId = crypto.randomUUID()
    // Abort any prior in-flight stream on the same conversation before starting a new one
    const prevController = this.activeStreams.get(conversationId)
    if (prevController) {
      prevController.abort()
    }
    const abortController = new AbortController()
    this.activeStreams.set(conversationId, abortController)

    // Emit initial event with resolved conversationId so renderer can bind Stop immediately on new chats
    this.onStreamEvent?.({
      conversationId,
      messageId: assistantMessageId
    })

    const settings = this.settingsService.get()
    const systemPrompt = assembleSystemPrompt({
      scene: 'free_chat',
      settings,
      promptsService: this.promptsService,
      journalService: this.journalService,
      todosService: this.todosService,
      browserContext: this.browserBridge?.getConnectedSummaryForPrompt(),
      petCustomActions: this.getPetCustomActions?.(),
      memoryProfile: this.memoriesService?.getProfile().content
    })

    const recentHistory = this.getMessages(conversationId).slice(-20)
    // Ensure history never starts with an orphan assistant message (required by Anthropic)
    while (recentHistory.length > 0 && recentHistory[0].role !== 'user') {
      recentHistory.shift()
    }
    const apiMessages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
      { role: 'system', content: systemPrompt },
      ...recentHistory.map((m) => {
        let content = m.content
        if (m.role === 'assistant') {
          const notes: string[] = []
          if (m.undo_actions && m.undo_actions.length > 0) {
            const summary = m.undo_actions
              .map((a) => `${a.label}（${a.undone ? '已被用户撤销' : '已生效'}）`)
              .join('；')
            notes.push(`本轮已实际执行的工具操作：${summary}`)
          }
          if (m.pending_confirmations && m.pending_confirmations.length > 0) {
            const summary = m.pending_confirmations
              .map((c) => {
                const st =
                  c.status === 'confirmed'
                    ? '用户已确认执行'
                    : c.status === 'rejected'
                      ? '用户已取消'
                      : '等待用户确认'
                return `${c.title}（${st}）`
              })
              .join('；')
            notes.push(`本轮确认卡片状态：${summary}`)
          }
          if (notes.length > 0) {
            content = `${content}\n\n[系统记录：${notes.join(' | ')}]`
          }
        }
        return {
          role: m.role as 'user' | 'assistant',
          content
        }
      })
    ]

    const ctx: ToolExecContext = {
      messageId: assistantMessageId,
      sources: { entries: 0, notes: 0, todos: 0, skippedPrivate: 0, details: [] },
      undoActions: [],
      pendingConfirmations: []
    }

    let accumulatedText = ''
    let finalText = ''
    let completedToolLoop = false
    try {
      for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
        const res = await this.client.streamCompletion({
          config: this.getModelConfig(),
          messages: apiMessages,
          tools: ALL_AI_TOOLS,
          signal: abortController.signal,
          onDelta: (delta) => {
            accumulatedText += delta
            this.onStreamEvent?.({
              conversationId,
              messageId: assistantMessageId,
              delta
            })
          }
        })

        if (res.toolCalls.length === 0) {
          finalText = accumulatedText || res.content
          completedToolLoop = true
          break
        }

        apiMessages.push({
          role: 'assistant',
          content: res.content || null,
          tool_calls: res.toolCalls.map((tc) => ({
            id: tc.id,
            type: 'function' as const,
            function: { name: tc.name, arguments: tc.arguments }
          }))
        })

        for (const tc of res.toolCalls) {
          if (abortController.signal.aborted) break
          this.onStreamEvent?.({
            conversationId,
            messageId: assistantMessageId,
            toolStatus: `正在执行 ${tc.name}...`
          })
          const toolResult = await this.toolExecutor.execute(tc.name, tc.arguments, ctx)
          if (abortController.signal.aborted) break
          apiMessages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: toolResult
          })
        }
        if (abortController.signal.aborted) {
          throw new Error('请求已取消')
        }
      }

      if (!completedToolLoop && !abortController.signal.aborted) {
        const summaryRes = await this.client.streamCompletion({
          config: this.getModelConfig(),
          messages: apiMessages,
          tools: undefined,
          signal: abortController.signal,
          onDelta: (delta) => {
            accumulatedText += delta
            this.onStreamEvent?.({
              conversationId,
              messageId: assistantMessageId,
              delta
            })
          }
        })
        finalText = accumulatedText || summaryRes.content
      }

      if (abortController.signal.aborted) {
        throw new Error('请求已取消')
      }

      const convStillExists = Boolean(
        this.database.db
          .prepare('SELECT id FROM conversations WHERE id = ? AND deleted_at IS NULL')
          .get(conversationId)
      )
      if (!convStillExists) {
        return { conversationId, messageId: assistantMessageId }
      }

      const hasSources =
        ctx.sources.entries > 0 ||
        ctx.sources.notes > 0 ||
        ctx.sources.todos > 0 ||
        ctx.sources.skippedPrivate > 0

      // Extract optional [[action:动作名]] tag for pet emotion/action linkage
      const actionMatch = finalText.match(/\[\[action:([^\]\r\n]+)\]\]/)
      if (actionMatch?.[1]) {
        const actionName = actionMatch[1].trim()
        finalText = finalText.replace(/\[\[action:[^\]\r\n]+\]\]/g, '').trim()
        if (actionName) {
          this.onPetPlayAction?.(actionName)
        }
      }

      const saved = this.insertMessage({
        id: assistantMessageId,
        conversation_id: conversationId,
        role: 'assistant',
        content: finalText || '已完成操作。',
        sources: hasSources ? ctx.sources : null,
        undo_actions: ctx.undoActions,
        pending_confirmations: ctx.pendingConfirmations
      })

      this.onStreamEvent?.({
        conversationId,
        messageId: assistantMessageId,
        done: true,
        finalMessage: saved
      })
      this.onChanged?.('conversations')

      // Silently extract durable personal memories in the background (delayed to avoid API concurrency limits)
      if (
        this.memoriesService &&
        settings.auto_memory_enabled &&
        input.message.trim().length >= 8 &&
        !ctx.undoActions.some((a) => a.entity === 'memory')
      ) {
        const userMsg = input.message.trim()
        const assistantMsg = (finalText || '').trim()
        setTimeout(() => {
          void this.extractMemoriesFromTurn(userMsg, assistantMsg)
        }, 1600)
      }

      return { conversationId, messageId: assistantMessageId }
    } catch (err) {
      const isAborted = abortController.signal.aborted
      const errorMsg = err instanceof Error ? err.message : String(err)
      const hasPartialWork =
        Boolean(accumulatedText.trim()) ||
        ctx.undoActions.length > 0 ||
        ctx.pendingConfirmations.length > 0

      let savedPartial: ChatMessage | undefined
      if (abortController.signal.aborted) {
        throw new Error('请求已取消')
      }

      const convStillExists = Boolean(
        this.database.db
          .prepare('SELECT id FROM conversations WHERE id = ? AND deleted_at IS NULL')
          .get(conversationId)
      )
      const isCurrentStream = this.activeStreams.get(conversationId) === abortController
      if (hasPartialWork && convStillExists && isCurrentStream) {
        const hasSources =
          ctx.sources.entries > 0 ||
          ctx.sources.notes > 0 ||
          ctx.sources.todos > 0 ||
          ctx.sources.skippedPrivate > 0
        savedPartial = this.insertMessage({
          id: assistantMessageId,
          conversation_id: conversationId,
          role: 'assistant',
          content: accumulatedText.trim() || (isAborted ? '（已停止生成）' : '（已执行部分操作，后续回复中断）'),
          sources: hasSources ? ctx.sources : null,
          undo_actions: ctx.undoActions,
          pending_confirmations: ctx.pendingConfirmations
        })
        this.onChanged?.('conversations')
      }

      if (isCurrentStream) {
        this.onStreamEvent?.({
          conversationId,
          messageId: assistantMessageId,
          done: true,
          finalMessage: savedPartial,
          error: isAborted ? undefined : errorMsg
        })
      }
      if (isAborted) {
        return { conversationId, messageId: assistantMessageId }
      }
      throw err
    } finally {
      if (this.activeStreams.get(conversationId) === abortController) {
        this.activeStreams.delete(conversationId)
      }
    }
  }

  public async runScene(input: {
    scene: 'draft_journal' | 'range_summary' | 'organize_notes' | 'extract_todos' | 'breakdown_todo'
    params: Record<string, unknown>
  }): Promise<{
    text: string
    createdIds?: string[]
    entry?: JournalEntry
    note?: Note
    todos?: Todo[]
  }> {
    const settings = this.settingsService.get()
    const systemPrompt = assembleSystemPrompt({
      scene: input.scene,
      settings,
      promptsService: this.promptsService,
      journalService: this.journalService,
      todosService: this.todosService
    })

    if (input.scene === 'draft_journal') {
      const date = String(input.params.date ?? formatLocalDate(new Date()))
      const typeId = String(input.params.typeId ?? 'type-daily')
      const type =
        this.journalService.getTypeById(typeId) ??
        this.journalService.listTypes(false)[0] ??
        this.journalService.listTypes(true)[0]
      if (!type) {
        throw new Error('当前没有任何可用的记录分类，请先在设置中新建一个分类')
      }
      const materials = this.journalService.getDayMaterials(date, { excludePrivate: true })
      const userPrompt = [
        `日期：${date}`,
        `分类：${type.name}`,
        type.template ? `模板：\n${type.template}` : '模板：无（自由排版）',
        `当日随手记（${materials.notes.length} 条）：\n${
          materials.notes.map((n) => `- ${stripAssetUrlsForAi(n.content)}`).join('\n') || '无'
        }`,
        `当日完成待办（${materials.completedTodos.length} 条）：\n${
          materials.completedTodos.map((t) => `- ${t.title}`).join('\n') || '无'
        }`,
        `当日到期未完成待办（${materials.duePendingTodos.length} 条）：\n${
          materials.duePendingTodos.map((t) => `- ${t.title}`).join('\n') || '无'
        }`
      ].join('\n\n')

      const res = await this.client.streamCompletion({
        config: this.getModelConfig(),
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ]
      })
      const created = this.journalService.saveEntry({
        type_id: type.id,
        date,
        title: `${type.name}草稿`,
        content: res.content.trim(),
        is_private: type.default_private
      })
      return { text: res.content.trim(), entry: created.entry, createdIds: [created.entry.id] }
    }

    if (input.scene === 'range_summary') {
      const startDate = String(input.params.startDate ?? formatLocalDate(new Date()))
      const endDate = String(input.params.endDate ?? formatLocalDate(new Date()))
      const typeId = typeof input.params.typeId === 'string' ? input.params.typeId : undefined
      const types = new Map(this.journalService.listTypes(true).map((t) => [t.id, t.name]))
      const list = this.journalService.listEntriesByRange({
        startDate,
        endDate,
        typeId,
        excludePrivate: true,
        limit: 500
      })

      const body = list.entries
        .reverse()
        .map(
          (e) =>
            `### ${e.date} · ${types.get(e.type_id) ?? '记录'}${e.title ? ` · ${e.title}` : ''}\n${stripAssetUrlsForAi(e.content)}`
        )
        .join('\n\n')

      if (body.length > MAX_SUMMARY_CHARS) {
        throw new Error(`所选范围内容共 ${body.length} 字，超过 ${MAX_SUMMARY_CHARS} 字上限，请缩小日期范围。`)
      }
      if (!body.trim()) {
        throw new Error('所选日期范围内没有可供总结的非私密记录。')
      }

      const res = await this.client.streamCompletion({
        config: this.getModelConfig(),
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: `请总结 ${startDate} 至 ${endDate} 的记录：\n\n${body}` }
        ]
      })
      return { text: res.content.trim() }
    }

    if (input.scene === 'organize_notes') {
      const noteIds = Array.isArray(input.params.noteIds) ? (input.params.noteIds as string[]) : []
      let notes: Note[] = []
      if (noteIds.length > 0) {
        notes = noteIds
          .map((id) => this.notesService.getById(id, { excludePrivate: true }))
          .filter((n): n is Note => Boolean(n))
      } else {
        notes = this.notesService.list({
          startDate: typeof input.params.startDate === 'string' ? input.params.startDate : undefined,
          endDate: typeof input.params.endDate === 'string' ? input.params.endDate : undefined,
          excludePrivate: true,
          limit: 100
        }).notes
      }
      if (notes.length === 0) throw new Error('没有可整理的非私密随手记。')
      const content = notes.map((n) => `- ${stripAssetUrlsForAi(n.content)}`).join('\n')
      const res = await this.client.streamCompletion({
        config: this.getModelConfig(),
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: `请整理以下 ${notes.length} 条随手记：\n\n${content}` }
        ]
      })
      return { text: res.content.trim() }
    }

    if (input.scene === 'extract_todos' || input.scene === 'breakdown_todo') {
      const createTodoTool = ALL_AI_TOOLS.filter((t) => t.type === 'function' && t.function.name === 'create_todo')
      const parentId =
        input.scene === 'breakdown_todo' ? String(input.params.todoId ?? '') : undefined
      let userText = ''
      if (input.scene === 'extract_todos') {
        userText = `请从以下文本中提取待办并调用 create_todo 创建：\n\n${String(input.params.text ?? '')}`
      } else {
        const parent = parentId ? this.todosService.getById(parentId, { excludePrivate: true }) : null
        if (!parent) throw new Error('未找到待拆解的待办')
        userText = `请将以下待办拆解为子任务并调用 create_todo 创建：\n标题：${parent.title}\n备注：${parent.detail || '无'}`
      }

      const ctx: ToolExecContext = {
        messageId: crypto.randomUUID(),
        sources: { entries: 0, notes: 0, todos: 0, skippedPrivate: 0, details: [] },
        undoActions: [],
        pendingConfirmations: [],
        forcedParentTodoId: parentId
      }

      const res = await this.client.streamCompletion({
        config: this.getModelConfig(),
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userText }
        ],
        tools: createTodoTool
      })

      for (const tc of res.toolCalls) {
        await this.toolExecutor.execute(tc.name, tc.arguments, ctx)
      }

      const createdTodos = ctx.undoActions
        .filter((a) => a.entity === 'todo')
        .map((a) => this.todosService.getById(a.entity_id))
        .filter((t): t is Todo => Boolean(t))

      return {
        text: res.content || `已创建 ${createdTodos.length} 条待办。`,
        todos: createdTodos,
        createdIds: createdTodos.map((t) => t.id)
      }
    }

    throw new Error(`未知场景：${input.scene}`)
  }

  private async extractMemoriesFromTurn(userMsg: string, assistantMsg: string): Promise<void> {
    if (!this.memoriesService) return
    const config = this.getModelConfig()
    if (!config.apiKey && !isLocalUrl(config.baseUrl)) return
    try {
      const currentProfile = this.memoriesService.getProfile().content
      const res = await this.client.streamCompletion({
        config,
        messages: [
          {
            role: 'system',
            content: [
              '你负责维护用户的精简核心档案（MEMORY.md 风格），总字数严格控制在 240 字以内。',
              '档案最多包含 3 个小节（无内容的小节直接省略）：',
              '## 背景与方向',
              '## 当前重点',
              '## 偏好与习惯',
              '',
              '严格过滤规则：',
              '1. 绝大多数普通对话不需要更新档案，必须直接返回 {"changed": false}。',
              '2. 仅当本轮明确出现了长期有效的身份/专业方向、重要阶段性项目，或用户明确表达的稳定偏好时，才返回 {"changed": true, "profile": "融合更新后的完整 Markdown 档案"}。',
              '3. 严禁从单次临时日程（如“明天开会”）、测试性消息、偶然重复发言、寒暄或一次性琐事中臆测习惯。',
              '4. 必须将同类主题合并为凝练的一句话，绝不堆砌碎片条目。只返回严格 JSON。'
            ].join('\n')
          },
          {
            role: 'user',
            content: `当前档案：\n${currentProfile || '（空白）'}\n\n本轮用户说：${userMsg.slice(0, 600)}\n本轮助手回复：${assistantMsg.slice(0, 400)}`
          }
        ]
      })
      const match = res.content.trim().match(/\{[\s\S]*\}/)
      if (!match) return
      const parsed = JSON.parse(match[0]) as { changed?: boolean; profile?: string }
      if (parsed.changed && typeof parsed.profile === 'string' && parsed.profile.trim().length >= 6) {
        this.memoriesService.saveProfile(parsed.profile.trim().slice(0, 800))
      }
    } catch {
      // Silent background failure
    }
  }

  public async refreshMemoriesFromHistory(): Promise<{ content: string; updated_at: number }> {
    if (!this.memoriesService) {
      throw new Error('长期记忆服务不可用')
    }
    const config = this.getModelConfig()
    if (!config.apiKey && !isLocalUrl(config.baseUrl)) {
      throw new Error('请先配置可用的 AI 模型')
    }
    const currentProfile = this.memoriesService.getProfile().content
    const recentEntries = this.journalService
      .listEntriesByRange({ excludePrivate: true, limit: 15 })
      .entries
      .map((e) => `[${e.date}] ${e.title ? `${e.title}：` : ''}${stripAssetUrlsForAi(e.content).slice(0, 160)}`)
    const recentUserMsgs = (
      this.database.db
        .prepare(
          `SELECT content FROM messages
           WHERE role = 'user' AND deleted_at IS NULL
           ORDER BY created_at DESC LIMIT 25`
        )
        .all() as Array<{ content: string }>
    )
      .map((r) => r.content.trim().slice(0, 140))
      .filter(Boolean)

    if (recentEntries.length === 0 && recentUserMsgs.length === 0 && !currentProfile) {
      return { content: '', updated_at: 0 }
    }

    const res = await this.client.streamCompletion({
      config,
      messages: [
        {
          role: 'system',
          content: [
            '你负责将用户的近期记录与对话凝练为一份高密度的个人核心档案（MEMORY.md 风格），总字数严格控制在 240 字以内。',
            '固定使用最多 3 个二级标题（没有可靠依据的小节直接省略，绝不硬凑）：',
            '## 背景与方向',
            '## 当前重点',
            '## 偏好与习惯',
            '',
            '严格要求：',
            '1. 同类学习/工作主题必须合并成凝练的一句话，不要拆成多条零碎标签。',
            '2. 严禁记录临时日程（如“明天九点开会”）、测试消息（如重复问“你在干啥”）、一次性问答或臆测用户的打字/提问习惯。',
            '3. 用简洁客观的陈述句，不用“用户常…”这种生硬前缀。',
            '4. 只返回严格 JSON：{"profile": "整理后的 Markdown 文本"}。'
          ].join('\n')
        },
        {
          role: 'user',
          content: [
            `当前档案：\n${currentProfile || '（无）'}`,
            `近期记录：\n${recentEntries.length > 0 ? recentEntries.join('\n') : '（无）'}`,
            `近期对话：\n${recentUserMsgs.length > 0 ? recentUserMsgs.map((m) => `- ${m}`).join('\n') : '（无）'}`
          ].join('\n\n')
        }
      ]
    })

    const match = res.content.trim().match(/\{[\s\S]*\}/)
    if (!match) {
      throw new Error('AI 未返回有效档案格式，请稍后重试')
    }
    const parsed = JSON.parse(match[0]) as { profile?: string }
    const nextContent = typeof parsed.profile === 'string' ? parsed.profile.trim().slice(0, 800) : ''
    return this.memoriesService.saveProfile(nextContent)
  }

  public async evaluateWatchCondition(input: {
    name: string
    title: string
    url: string
    text: string
    condition: string
  }): Promise<{ shouldNotify: boolean; summary: string }> {
    const config = this.getModelConfig()
    if (!config.apiKey && !isLocalUrl(config.baseUrl)) {
      throw new Error('尚未配置 AI 模型，无法执行 AI 条件判断')
    }
    const res = await this.client.streamCompletion({
      config,
      messages: [
        {
          role: 'system',
          content:
            '你是一个精准的网页监控判断助手。根据用户的监控条件和抓取到的网页文本，判断是否需要提醒用户。请只返回严格 JSON：{"should_notify": true或false, "summary": "简明扼要的中文结论（不超过80字）"}，不要输出多余内容。'
        },
        {
          role: 'user',
          content: [
            `监控任务：${input.name}`,
            `监控条件/指令：${input.condition}`,
            `网页标题：${input.title}`,
            `网页地址：${input.url}`,
            `网页正文节选：\n${input.text.slice(0, 4000)}`
          ].join('\n')
        }
      ]
    })
    const raw = res.content.trim()
    const match = raw.match(/\{[\s\S]*\}/)
    if (match) {
      try {
        const parsed = JSON.parse(match[0]) as { should_notify?: boolean; summary?: string }
        return {
          shouldNotify: Boolean(parsed.should_notify),
          summary: String(parsed.summary || '').trim() || (parsed.should_notify ? '满足监控条件' : '暂未满足条件')
        }
      } catch {
        // fallback below
      }
    }
    return {
      shouldNotify: false,
      summary: raw.slice(0, 80) || 'AI 未返回有效判断结果'
    }
  }

  public async generateChitchat(contextHint: string): Promise<string | null> {
    const config = this.getModelConfig()
    if (!config.apiKey && !isLocalUrl(config.baseUrl)) return null
    try {
      const settings = this.settingsService.get()
      const systemPrompt = assembleSystemPrompt({
        scene: 'chitchat',
        settings,
        promptsService: this.promptsService,
        journalService: this.journalService,
        todosService: this.todosService,
        memoryProfile: this.memoriesService?.getProfile().content
      })
      const res = await this.client.streamCompletion({
        config: this.getModelConfig(),
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: contextHint }
        ]
      })
      return res.content.trim() || null
    } catch {
      return null
    }
  }

  public async testRunPrompt(scene: string, customContent?: string): Promise<string> {
    const settings = this.settingsService.get()
    const systemPrompt = assembleSystemPrompt({
      scene,
      customSceneContent: customContent,
      settings,
      promptsService: this.promptsService,
      journalService: this.journalService,
      todosService: this.todosService
    })
    const res = await this.client.streamCompletion({
      config: this.getModelConfig(),
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: '请基于当前上下文，简短演示一次按上述要求输出的结果。' }
      ]
    })
    return res.content.trim()
  }

  public undoAction(entity: 'note' | 'todo' | 'entry' | 'reminder' | 'memory', entityId: string): void {
    if (entity === 'note') this.notesService.delete(entityId)
    else if (entity === 'todo') this.todosService.delete(entityId)
    else if (entity === 'entry') this.journalService.deleteEntry(entityId)
    else if (entity === 'reminder') this.remindersService?.delete(entityId)
    else if (entity === 'memory') this.memoriesService?.delete(entityId)

    const rows = this.database.db
      .prepare('SELECT id, undo_actions FROM messages WHERE undo_actions IS NOT NULL AND deleted_at IS NULL')
      .all() as Array<{ id: string; undo_actions: string }>
    const now = Date.now()
    for (const row of rows) {
      try {
        const list = JSON.parse(row.undo_actions) as UndoAction[]
        let changed = false
        for (const act of list) {
          if (act.entity === entity && act.entity_id === entityId && !act.undone) {
            act.undone = true
            changed = true
          }
        }
        if (changed) {
          this.database.db
            .prepare('UPDATE messages SET undo_actions = ?, updated_at = ? WHERE id = ?')
            .run(JSON.stringify(list), now, row.id)
        }
      } catch {
        // Ignore malformed JSON
      }
    }
    this.onChanged?.('conversations')
  }

  public async resolveConfirmation(confirmationId: string, approved: boolean): Promise<PendingConfirmation> {
    if (this.resolvingConfirmations.has(confirmationId)) {
      throw new Error('该确认操作正在执行中，请勿重复点击')
    }
    this.resolvingConfirmations.add(confirmationId)
    try {
      const rows = this.database.db
        .prepare('SELECT id, pending_confirmations FROM messages WHERE pending_confirmations IS NOT NULL AND deleted_at IS NULL')
        .all() as Array<{ id: string; pending_confirmations: string }>

      for (const row of rows) {
        let list: PendingConfirmation[]
        try {
          list = JSON.parse(row.pending_confirmations) as PendingConfirmation[]
          if (!Array.isArray(list)) continue
        } catch {
          continue
        }
        const target = list.find((c) => c.id === confirmationId)
        if (!target) continue

        if (target.status !== 'pending') return target
        if (approved) {
          const p = target.payload
          if (target.tool === 'update_todo') {
            const existing = this.todosService.getById(String(p.id), { excludePrivate: true })
            if (!existing) throw new Error('目标待办已不存在或已设为私密')
            const nextStatus = p.status === 'pending' || p.status === 'completed' ? p.status : undefined
            this.todosService.update({
              id: existing.id,
              title: typeof p.title === 'string' ? p.title : undefined,
              due_date: p.due_date !== undefined ? (p.due_date as string | null) : undefined,
              due_time: p.due_time !== undefined ? (p.due_time as string | null) : undefined
            })
            if (nextStatus === 'completed' && existing.status !== 'completed') {
              this.todosService.complete(existing.id, true)
            } else if (nextStatus === 'pending' && existing.status === 'completed') {
              this.todosService.complete(existing.id, false)
            }
          } else if (target.tool === 'update_note') {
            const existing = this.notesService.getById(String(p.id), { excludePrivate: true })
            if (!existing) throw new Error('目标随手记已不存在或已设为私密')
            this.notesService.update({
              id: existing.id,
              content: String(p.content ?? '')
            })
          } else if (target.tool === 'update_entry') {
            const existing = this.journalService.getEntryById(String(p.id), { excludePrivate: true })
            if (!existing) throw new Error('目标记录已不存在或已设为私密')
            this.journalService.saveEntry({
              id: existing.id,
              type_id: existing.type_id,
              date: existing.date,
              title: typeof p.title === 'string' ? p.title : existing.title,
              content: String(p.content ?? ''),
              is_private: existing.is_private
            })
          } else if (target.tool === 'update_reminder') {
            if (!this.remindersService) throw new Error('定时任务服务不可用')
            const existing = this.remindersService.list().find((r) => r.id === String(p.id))
            if (!existing) throw new Error('目标定时任务已不存在')
            const nextType =
              p.schedule_type === 'daily' || p.schedule_type === 'weekly' || p.schedule_type === 'interval'
                ? p.schedule_type
                : existing.schedule_type
            this.remindersService.save({
              ...existing,
              name: typeof p.name === 'string' && p.name.trim() ? p.name.trim() : existing.name,
              enabled: typeof p.enabled === 'boolean' ? p.enabled : existing.enabled,
              schedule_type: nextType,
              day_of_week:
                nextType === 'weekly'
                  ? typeof p.day_of_week === 'number'
                    ? p.day_of_week
                    : existing.day_of_week ?? 5
                  : null,
              time_of_day:
                nextType === 'daily' || nextType === 'weekly'
                  ? typeof p.time_of_day === 'string'
                    ? p.time_of_day
                    : existing.time_of_day ?? '09:00'
                  : null,
              interval_minutes:
                nextType === 'interval'
                  ? Math.max(5, Math.min(720, Math.round(Number(p.interval_minutes) || existing.interval_minutes || 60)))
                  : null,
              mode: p.mode === 'ai' || p.mode === 'static' ? p.mode : existing.mode,
              message_template:
                typeof p.message_template === 'string' ? p.message_template : existing.message_template
            })
          } else if (target.tool === 'delete_todo') {
            const existing = this.todosService.getById(String(p.id), { excludePrivate: true })
            if (!existing) throw new Error('目标待办已不存在或已设为私密')
            this.todosService.delete(existing.id)
          } else if (target.tool === 'delete_note') {
            const existing = this.notesService.getById(String(p.id), { excludePrivate: true })
            if (!existing) throw new Error('目标随手记已不存在或已设为私密')
            this.notesService.delete(existing.id)
          } else if (target.tool === 'delete_entry') {
            const existing = this.journalService.getEntryById(String(p.id), { excludePrivate: true })
            if (!existing) throw new Error('目标记录已不存在或已设为私密')
            this.journalService.deleteEntry(existing.id)
          } else if (target.tool === 'delete_reminder') {
            this.remindersService?.delete(String(p.id))
          } else if (target.tool === 'delete_memory') {
            this.memoriesService?.delete(String(p.id))
          } else if (target.tool === 'browser_delete_watch') {
            this.browserBridge?.deleteWatch(String(p.id))
          } else if (
            target.tool === 'browser_open_url' ||
            target.tool === 'browser_click' ||
            target.tool === 'browser_type' ||
            target.tool === 'browser_close_tab'
          ) {
            if (!this.browserBridge) throw new Error('浏览器桥接服务不可用')
            const curSettings = this.settingsService.get()
            if (!curSettings.browser_bridge_enabled) {
              throw new Error('本地浏览器桥接已关闭，请在「设置 → 浏览器控制」中开启')
            }
            if (!curSettings.browser_allow_actions) {
              throw new Error('「允许 AI 主动操作浏览器」已关闭，无法执行此操作')
            }
            const browser = p.browser === 'chrome' || p.browser === 'edge' ? p.browser : undefined
            if (target.tool === 'browser_open_url') {
              await this.browserBridge.sendCommand(
                'open_url',
                { url: String(p.url ?? ''), currentTab: Boolean(p.currentTab) },
                browser
              )
            } else if (target.tool === 'browser_click') {
              await this.browserBridge.sendCommand(
                'click_element',
                { index: Number(p.index), tabId: typeof p.tabId === 'number' ? p.tabId : undefined },
                browser
              )
            } else if (target.tool === 'browser_type') {
              await this.browserBridge.sendCommand(
                'type_text',
                {
                  index: Number(p.index),
                  text: String(p.text ?? ''),
                  pressEnter: Boolean(p.pressEnter),
                  tabId: typeof p.tabId === 'number' ? p.tabId : undefined
                },
                browser
              )
            } else if (target.tool === 'browser_close_tab') {
              await this.browserBridge.sendCommand('close_tab', { tabId: Number(p.tabId) }, browser)
            }
          }
          target.status = 'confirmed'
        } else {
          target.status = 'rejected'
        }

        this.database.db
          .prepare('UPDATE messages SET pending_confirmations = ?, updated_at = ? WHERE id = ?')
          .run(JSON.stringify(list), Date.now(), row.id)
        this.onChanged?.('conversations')
        return target
      }

      throw new Error('未找到对应的确认记录')
    } finally {
      this.resolvingConfirmations.delete(confirmationId)
    }
  }
}
