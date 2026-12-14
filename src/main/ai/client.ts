import OpenAI from 'openai'
import type { ChatToolDef } from './tools'
import type { ModelProtocol, ToolCallRecord } from '@shared/types'

export interface ModelConfig {
  protocol: ModelProtocol
  baseUrl: string
  apiKey: string
  model: string
}

export interface StreamCompletionResult {
  content: string
  toolCalls: ToolCallRecord[]
}

export interface LlmClient {
  streamCompletion: (params: {
    config: ModelConfig
    messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[]
    tools?: ChatToolDef[]
    signal?: AbortSignal
    onDelta?: (delta: string) => void
  }) => Promise<StreamCompletionResult>

  testConnection: (config: ModelConfig) => Promise<{
    ok: boolean
    supportsTools: boolean
    message: string
  }>

  listModels?: (config: Omit<ModelConfig, 'model'>) => Promise<{
    ok: boolean
    models: string[]
    message?: string
  }>
}

export function isLocalUrl(url: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?/i.test(url.trim())
}

function isRetryableRateOrConcurrencyError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase()
  const status = (err as { status?: number })?.status
  if (status === 429 || status === 503) return true
  return (
    msg.includes('concurrency') ||
    msg.includes('rate limit') ||
    msg.includes('too many requests') ||
    msg.includes('429') ||
    msg.includes('overloaded') ||
    msg.includes('please retry later')
  )
}

function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('请求已取消'))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new Error('请求已取消'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export class OpenAiCompatibleClient implements LlmClient {
  private requestQueue: Promise<void> = Promise.resolve()

  /**
   * Serialize all outgoing LLM requests so DeskPet never triggers
   * provider-side concurrency limits (e.g. concurrency=1 on free/coding APIs).
   */
  private enqueue<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const run = async (): Promise<T> => {
      if (signal?.aborted) throw new Error('请求已取消')
      return task()
    }
    const result = this.requestQueue.then(run, run)
    this.requestQueue = result.then(
      () => undefined,
      () => undefined
    )
    return result
  }

  private async withRetry<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const delays = [1500, 3000, 5000]
    let lastErr: unknown
    for (let attempt = 0; attempt <= delays.length; attempt++) {
      if (signal?.aborted) throw new Error('请求已取消')
      try {
        return await task()
      } catch (err) {
        lastErr = err
        if (signal?.aborted || !isRetryableRateOrConcurrencyError(err) || attempt === delays.length) {
          if (isRetryableRateOrConcurrencyError(err)) {
            throw new Error(
              '当前 AI 接口并发或调用频率已达上限（可能其他窗口也在使用同一个 API Key），请稍等几秒后重试。'
            )
          }
          throw err
        }
        await sleepWithSignal(delays[attempt], signal)
      }
    }
    throw lastErr
  }

  private createOpenAiClient(config: ModelConfig): OpenAI {
    const baseUrl = config.baseUrl.trim() || 'https://api.openai.com/v1'
    if (!config.apiKey && !isLocalUrl(baseUrl)) {
      throw new Error('尚未配置 API Key，请先在「设置 → AI 模型」中填写。')
    }
    return new OpenAI({
      baseURL: baseUrl,
      apiKey: config.apiKey || 'ollama',
      maxRetries: 0
    })
  }

  private async streamAnthropic(params: {
    config: ModelConfig
    messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[]
    tools?: ChatToolDef[]
    signal?: AbortSignal
    onDelta?: (delta: string) => void
  }): Promise<StreamCompletionResult> {
    if (!params.config.apiKey) {
      throw new Error('尚未配置 Anthropic API Key。')
    }
    const base = (params.config.baseUrl || 'https://api.anthropic.com').replace(/\/+$/, '')
    const endpoint = base.endsWith('/v1') ? `${base}/messages` : `${base}/v1/messages`

    let systemPrompt = ''
    const anthMessages: Array<{
      role: 'user' | 'assistant'
      content: Array<Record<string, unknown>>
    }> = []

    const pushUserBlock = (block: Record<string, unknown>) => {
      const last = anthMessages[anthMessages.length - 1]
      if (last && last.role === 'user') {
        last.content.push(block)
      } else {
        anthMessages.push({ role: 'user', content: [block] })
      }
    }

    for (const m of params.messages) {
      if (m.role === 'system') {
        systemPrompt += (systemPrompt ? '\n\n' : '') + String(m.content ?? '')
      } else if (m.role === 'user') {
        pushUserBlock({ type: 'text', text: String(m.content ?? '') })
      } else if (m.role === 'assistant') {
        const blocks: Array<Record<string, unknown>> = []
        if (m.content) blocks.push({ type: 'text', text: String(m.content) })
        if ('tool_calls' in m && Array.isArray(m.tool_calls)) {
          for (const tc of m.tool_calls) {
            if (tc.type === 'function') {
              let parsedInput: Record<string, unknown> = {}
              try {
                parsedInput = JSON.parse(tc.function.arguments || '{}')
              } catch {
                parsedInput = {}
              }
              blocks.push({
                type: 'tool_use',
                id: tc.id,
                name: tc.function.name,
                input: parsedInput
              })
            }
          }
        }
        const normalizedBlocks = blocks.length > 0 ? blocks : [{ type: 'text', text: '' }]
        const last = anthMessages[anthMessages.length - 1]
        if (last && last.role === 'assistant') {
          last.content.push(...normalizedBlocks)
        } else {
          anthMessages.push({
            role: 'assistant',
            content: normalizedBlocks
          })
        }
      } else if (m.role === 'tool') {
        pushUserBlock({
          type: 'tool_result',
          tool_use_id: m.tool_call_id,
          content: String(m.content ?? '')
        })
      }
    }

    // Anthropic requires the first message to be role 'user'
    while (anthMessages.length > 0 && anthMessages[0].role !== 'user') {
      anthMessages.shift()
    }

    const anthTools =
      params.tools
        ?.filter((t): t is Extract<ChatToolDef, { type: 'function' }> => t.type === 'function')
        .map((t) => ({
          name: t.function.name,
          description: t.function.description || '',
          input_schema: t.function.parameters || { type: 'object', properties: {} }
        })) ?? []

    const resp = await fetch(endpoint, {
      method: 'POST',
      signal: params.signal,
      headers: {
        'content-type': 'application/json',
        'x-api-key': params.config.apiKey,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: params.config.model,
        max_tokens: 4096,
        system: systemPrompt || undefined,
        messages: anthMessages,
        tools: anthTools.length > 0 ? anthTools : undefined
      })
    })

    if (!resp.ok) {
      const errText = await resp.text()
      const err = new Error(`Anthropic 请求失败 (${resp.status}): ${errText.slice(0, 200)}`) as Error & {
        status?: number
      }
      err.status = resp.status
      throw err
    }

    const json = (await resp.json()) as {
      content?: Array<{ type: string; text?: string; id?: string; name?: string; input?: unknown }>
    }
    let content = ''
    const toolCalls: ToolCallRecord[] = []
    for (const block of json.content ?? []) {
      if (block.type === 'text' && block.text) {
        content += block.text
        params.onDelta?.(block.text)
      } else if (block.type === 'tool_use' && block.name) {
        toolCalls.push({
          id: block.id || `call_${toolCalls.length}`,
          name: block.name,
          arguments: JSON.stringify(block.input ?? {})
        })
      }
    }
    return { content, toolCalls }
  }

  public async streamCompletion(params: {
    config: ModelConfig
    messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[]
    tools?: ChatToolDef[]
    signal?: AbortSignal
    onDelta?: (delta: string) => void
  }): Promise<StreamCompletionResult> {
    let emittedAnyDelta = false
    const trackedOnDelta = params.onDelta
      ? (delta: string) => {
          emittedAnyDelta = true
          params.onDelta?.(delta)
        }
      : undefined
    return this.enqueue(
      () =>
        this.withRetry(async () => {
          if (emittedAnyDelta) {
            throw new Error('流式响应中断，请重试。')
          }
          return this.executeStreamCompletion({ ...params, onDelta: trackedOnDelta })
        }, params.signal),
      params.signal
    )
  }

  private async executeStreamCompletion(params: {
    config: ModelConfig
    messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[]
    tools?: ChatToolDef[]
    signal?: AbortSignal
    onDelta?: (delta: string) => void
  }): Promise<StreamCompletionResult> {
    if (params.config.protocol === 'anthropic') {
      return this.streamAnthropic(params)
    }

    // OpenAI compatible & Gemini OpenAI-compatible endpoint
    let effectiveBase = params.config.baseUrl.trim()
    if (params.config.protocol === 'gemini') {
      if (!effectiveBase) {
        effectiveBase = 'https://generativelanguage.googleapis.com/v1beta/openai'
      } else if (!effectiveBase.includes('/openai')) {
        effectiveBase = `${effectiveBase.replace(/\/+$/, '')}/openai`
      }
    }

    const client = this.createOpenAiClient({ ...params.config, baseUrl: effectiveBase })
    const stream = await client.chat.completions.create(
      {
        model: params.config.model,
        messages: params.messages,
        tools: params.tools && params.tools.length > 0 ? params.tools : undefined,
        stream: true
      },
      { signal: params.signal }
    )

    let content = ''
    const toolMap = new Map<number, ToolCallRecord>()

    for await (const chunk of stream) {
      const choice = chunk.choices?.[0]
      if (!choice) continue
      const delta = choice.delta
      if (delta?.content) {
        content += delta.content
        params.onDelta?.(delta.content)
      }
      if (delta?.tool_calls) {
        for (const tc of delta.tool_calls) {
          const idx = tc.index
          const existing = toolMap.get(idx) ?? { id: tc.id || `call_${idx}`, name: '', arguments: '' }
          if (tc.id) existing.id = tc.id
          if (tc.function?.name) existing.name += tc.function.name
          if (tc.function?.arguments) existing.arguments += tc.function.arguments
          toolMap.set(idx, existing)
        }
      }
    }

    return {
      content,
      toolCalls: Array.from(toolMap.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([, v]) => v)
    }
  }

  public async listModels(config: Omit<ModelConfig, 'model'>): Promise<{
    ok: boolean
    models: string[]
    message?: string
  }> {
    try {
      const base = config.baseUrl.trim().replace(/\/+$/, '')
      if (!config.apiKey && !isLocalUrl(base)) {
        return { ok: false, models: [], message: '请先填写 API Key' }
      }

      if (config.protocol === 'anthropic') {
        const root = base || 'https://api.anthropic.com'
        const url = root.endsWith('/v1') ? `${root}/models` : `${root}/v1/models`
        const res = await fetch(url, {
          headers: {
            'x-api-key': config.apiKey,
            'anthropic-version': '2023-06-01'
          }
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = (await res.json()) as { data?: Array<{ id: string }> }
        const models = (data.data ?? []).map((m) => m.id).sort()
        return { ok: true, models }
      }

      if (config.protocol === 'gemini') {
        const root = (base || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/openai$/, '')
        const url = `${root}/models?key=${encodeURIComponent(config.apiKey)}`
        const res = await fetch(url)
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = (await res.json()) as { models?: Array<{ name: string }> }
        const models = (data.models ?? [])
          .map((m) => m.name.replace(/^models\//, ''))
          .sort()
        return { ok: true, models }
      }

      // OpenAI compatible (/models)
      const root = base || 'https://api.openai.com/v1'
      const url = `${root}/models`
      const headers: Record<string, string> = {}
      if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`
      const res = await fetch(url, { headers })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = (await res.json()) as { data?: Array<{ id: string }> }
      const models = (data.data ?? []).map((m) => m.id).sort()
      return { ok: true, models }
    } catch (err) {
      return {
        ok: false,
        models: [],
        message: err instanceof Error ? err.message : String(err)
      }
    }
  }

  public async testConnection(config: ModelConfig): Promise<{
    ok: boolean
    supportsTools: boolean
    message: string
  }> {
    try {
      const res = await this.streamCompletion({
        config,
        messages: [{ role: 'user', content: '请调用 ping 工具回复。' }],
        tools: [
          {
            type: 'function',
            function: {
              name: 'ping',
              description: '连通性测试工具',
              parameters: { type: 'object', properties: {} }
            }
          }
        ]
      })
      const hasToolCall = res.toolCalls.length > 0
      return {
        ok: true,
        supportsTools: hasToolCall,
        message: hasToolCall
          ? '连接成功，模型已正常响应工具调用。'
          : '连接成功（接口可接受工具定义，本次返回了文本回复）。'
      }
    } catch (err) {
      return {
        ok: false,
        supportsTools: false,
        message: err instanceof Error ? err.message : String(err)
      }
    }
  }
}
